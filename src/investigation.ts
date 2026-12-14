import { kindLabels, sampleLabel } from './core/jira-evidence';
import { sampleAgentId } from './core/sample';
import { validationFields, type FieldGrade, type ValidationField } from './core/validation';
import { agentId, projectKey, runId } from './input';
import { jiraLabels, requireProjectAdmin, searchIssues } from './jira';
import { getRun, getStatus, liveAgentId, reviewRun, type StoredRun } from './validation-store';

interface Finding {
  caseId: string;
  fields: string[];
  evidence: string;
  jiraKey?: string;
  kind: 'Deviation' | 'CAPA' | 'Case';
}

// Resolve only visible source keys. A synthetic LAB identifier must never turn into a Jira link.
async function jiraCases(project: string, keys: string[], fixture: boolean) {
  const kinds = new Map<string, Finding['kind']>();
  const candidates = keys.filter(key => /^[A-Z][A-Z0-9_]*-\d+$/.test(key) && key.startsWith(project + '-'));
  for (let i = 0; i < candidates.length; i += 50) {
    const batch = candidates.slice(i, i + 50);
    const issues = await searchIssues(
      `project = "${project}" AND key IN (${batch.map(key => JSON.stringify(key)).join(',')})`,
      ['labels', 'issuetype'],
    );
    for (const { key, fields } of issues) {
      const labels = jiraLabels(fields);
      if (fixture && !labels.includes(sampleLabel)) continue;
      const type = (fields.issuetype as { name?: string } | undefined)?.name;
      kinds.set(key, labels.includes(kindLabels.Deviation) || type === 'Deviation' ? 'Deviation'
        : labels.includes(kindLabels.CAPA) || type === 'CAPA' ? 'CAPA' : 'Case');
    }
  }
  return kinds;
}

// Never pass free-form agent outputs, issue descriptions, account IDs or review text to the assistant.
function evidenceFor(grade: FieldGrade) {
  const reason = grade.evidence === 'missing-field' ? 'missing required field'
    : grade.evidence === 'invalid-output' ? 'invalid output' : 'value differs from expected outcome';
  return `${grade.field} — ${reason}`;
}

function explain(stored: StoredRun, regressed: FieldGrade[], allFailed: FieldGrade[]) {
  const focus = regressed.length ? regressed : allFailed;
  const groups = new Map<string, number>();
  for (const grade of focus) {
    const key = evidenceFor(grade);
    groups.set(key, (groups.get(key) ?? 0) + 1);
  }
  const patterns = [...groups].sort((a, b) => b[1] - a[1]).map(([name, count]) =>
    `${name} in ${count} ${regressed.length ? 'newly failing' : 'failing'} ${count === 1 ? 'case' : 'cases'}.`);
  const missingImpact = focus.filter(f => f.field === 'patientImpact' && f.evidence === 'missing-field');
  const instructions = stored.version.config.instructions;
  if (missingImpact.length) {
    const negative = missingImpact.filter(f => f.expected === 'None identified').length;
    if (negative) patterns.push(`${negative} of ${missingImpact.length} omitted assessments needed an explicit “None identified” value.`);
    if (/patientImpact\s+(?:only )?when (?:obvious|exposure is reported)/i.test(instructions)) {
      patterns.push('The instruction makes patientImpact conditional. Require it in every record, including contained incidents.');
    } else {
      patterns.push('Require patientImpact on every record and investigate why the agent omitted it.');
    }
  }
  if (focus.some(f => f.field === 'priority' && f.evidence === 'wrong-value')
    && /set priority to (high|medium)/i.test(instructions)) {
    patterns.push('A fixed priority overrides the case assessment. Remove the override and reassess each case.');
  }
  if (stored.agentId === sampleAgentId && regressed.length) {
    patterns.push('The fixture illustrates the prompt change with preset outputs. It cannot establish causation.');
  }
  return patterns;
}

function proposedInstruction(grades: FieldGrade[], live: boolean) {
  const priorities: ValidationField[] = ['patientImpact', 'linkedCapa', 'priority', 'classification'];
  const affected = priorities.filter(field => grades.some(g => g.field === field));
  if (!affected.length) return 'No change suggested for this result. Keep the current instruction.';
  if (live) {
    const first = affected[0];
    const [a, b, c] = validationFields.filter(f => f !== first);
    return `Return ${first} for every case, ${a}, ${b} and ${c}.`;
  }
  const fixes: Record<ValidationField, string> = {
    patientImpact: 'Record patientImpact on every case. State “None identified” only when supported. Escalate uncertainty to QA.',
    linkedCapa: 'Verify linkedCapa against the referenced corrective action. Escalate absent or ambiguous links.',
    priority: 'Derive priority from the documented impact criteria for each case. Avoid a fixed default.',
    classification: 'Map classification to the approved category list, using the case evidence.',
  };
  return ['Return a JSON object with classification, priority, patientImpact and linkedCapa for each case.',
    ...affected.map(field => fixes[field])].join(' ');
}

export async function investigate(project: string, agent: string, id?: string) {
  project = projectKey(project);
  agent = agentId(agent);
  await requireProjectAdmin(project);
  const selected = id === undefined ? (await getStatus(project, agent)).latest?.runId : runId(id);
  if (!selected) throw new Error('No validation run found. Run a comparison or load the sample first.');
  const stored = await getRun(project, agent, selected);
  const { decision } = await reviewRun(project, agent, selected);
  const { run, comparison } = stored;
  const live = agent === liveAgentId && stored.synthetic === true;
  const fixture = agent === sampleAgentId;
  const failed = run.cases.filter(c => !c.passed);
  const failedCaseIds = failed.map(c => c.caseId);
  const jira = live ? new Map<string, Finding['kind']>() : await jiraCases(project, failedCaseIds, fixture);
  const newFailures = new Map(comparison?.regressions.map(c => [c.caseId, c.fields]));
  const changedFields = new Map(comparison?.fieldRegressions.map(c => [c.caseId, c.fields]));
  const regressed: FieldGrade[] = [];
  const fieldRegressions: Finding[] = [];
  const regressions: Finding[] = [];
  const otherFailures: Finding[] = [];
  for (const { caseId, fields } of failed) {
    const changed = newFailures.get(caseId);
    const details = (grades: FieldGrade[]): Finding => ({
      caseId, fields: grades.map(f => f.field),
      evidence: grades.map(f => {
        const reason = evidenceFor(f);
        if ((live || fixture) && f.field === 'patientImpact' && f.evidence === 'missing-field') {
          if (f.expected === 'None identified') return reason + ', expected “None identified”';
          if (f.expected === 'Potential') return reason + ', expected “Potential”';
        }
        return reason;
      }).join('. '),
      kind: live ? 'Deviation' : jira.get(caseId) ?? 'Case',
      ...(jira.has(caseId) && { jiraKey: caseId }),
    });
    const failedFields = fields.filter(f => !f.passed);
    const degraded = failedFields.filter(f => changedFields.get(caseId)?.includes(f.field));
    if (changed) {
      regressed.push(...degraded);
      regressions.push(details(degraded));
    } else {
      otherFailures.push(details(failedFields));
      if (degraded.length) fieldRegressions.push(details(degraded));
    }
  }
  const allFailed = failed.flatMap(c => c.fields.filter(f => !f.passed));
  const patterns = explain(stored, regressed, allFailed);
  if (decision.unresolvedClaims) {
    patterns.push(`Reconcile ${decision.unresolvedClaims} unresolved ${fixture ? 'simulated ' : ''}claim or change exceptions before release.`);
  }
  // A clean playground candidate already has a grammar-checked prompt suitable for replay.
  const suggestedPrompt = live && !allFailed.length ? stored.version.config.instructions
    : proposedInstruction(allFailed, live);
  const failedFields = [...new Set(allFailed.map(f => f.field))];
  const activity = failed.length
    ? `Investigate ${failedCaseIds.join(', ')}. Check ${failedFields.join(', ')} against the frozen evidence.` : '';
  const capaDraft = failed.length || decision.blockers.length ? [
    'CAPA draft for human confirmation. No Jira issue has been created.',
    `Hold release for ${agent} and assess the affected cases in run ${run.id}.`,
    activity,
    ...patterns,
    failed.length ? `Trial instruction — ${suggestedPrompt}` : '',
    'Assign an owner and due date. Repeat the frozen suite, verify each failed field, resolve all claim exceptions and obtain independent QA approval.',
  ].filter(Boolean).join(' ') : 'No corrective action proposed from these results. QA retains release authority.';
  return {
    agentId: agent, runId: run.id, status: decision.status, blockers: decision.blockers,
    source: live ? 'Live execution on synthetic cases'
      : fixture ? 'Synthetic fixture with preset outputs and simulated history' : 'Externally supplied outputs on Jira evidence',
    score: run.score, suiteHash: run.suiteHash, comparisonBasis: stored.comparisonBasis ?? null,
    regressions, fieldRegressions, otherFailures, failedCaseIds, patterns, suggestedPrompt, capaDraft,
    canRetest: live && !!stored.referenceRunId && !stored.retest && stored.comparisonBasis === 'Playground reference',
  };
}
