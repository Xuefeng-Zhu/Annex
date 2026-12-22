import React from 'react';
import { act, create } from 'react-test-renderer';
import { beforeEach, expect, test, vi } from 'vitest';
import { defaultPrompts } from '../src/live-contract';
import { compileTriage } from '../src/core/triage';
import { liveSuite } from '../src/live-suite';
import { compareRuns, runValidation } from '../src/core/validation';
import { releaseDecision } from '../src/core/decision';
import { signRun } from '../src/core/signature';
import { LivePlayground } from '../src/ui/live-playground';
import { RunReview } from '../src/ui/run-review';

const state = vi.hoisted(() => ({ viewer: 'reviewer', invoke: vi.fn(), rovo: vi.fn(), page: null }));
vi.mock('@forge/bridge', () => ({ makeInvoke: () => state.invoke, rovo: { open: state.rovo } }));
// Render UI Kit host elements without the Jira iframe or a network connection.
vi.mock('@forge/react', () => ({
  default: { render: (element) => { state.page = element; } },
  ...Object.fromEntries(('Modal ModalHeader ModalBody ModalTitle ModalTransition Badge Spinner Tab TabList TabPanel Tabs Textfield Box Button Code Heading Inline Label Link LoadingButton Lozenge ProgressBar ' +
    'SectionMessage Stack Text TextArea User').split(' ').map(name => [name, name])),
  xcss: value => value,
  DynamicTable: ({ rows }) => React.Children.toArray(rows.flatMap(row => row.cells.map(cell => cell.content))),
  useProductContext: () => ({ accountId: state.viewer, extension: { project: { key: 'TEST' } } }),
}));

beforeEach(() => { state.viewer = 'reviewer'; state.invoke.mockReset(); state.rovo.mockReset(); });
const text = (node) => typeof node === 'string' ? node : node.children.map(text).join('');
const button = (root, label) => root.find((n) => ['LoadingButton', 'Button'].includes(n.type) && text(n) === label);
const suite = liveSuite('mixed');
const at = '2026-12-10T12:00:00.000Z';

function infer(prompt) {
  const agent = compileTriage(prompt);
  return runValidation(suite, prompt, Object.fromEntries(suite.cases.map(({ id, input }) => [id, agent(input)])), at);
}

const [passing, failing] = defaultPrompts.map(infer);
const comparison = compareRuns(passing, failing);

function review(run, signed, owner = 'runner') {
  const signature = signed && signRun(run, { reason: 'Review only', accountId: 'user', meaning: 'Reviewed' }, at);
  const decision = releaseDecision({ owner, run, signature, unresolvedClaims: 0, comparison: run === failing ? comparison : undefined });
  return { agentId: 'annex-live', runId: run.id, score: run.score, risk: run.risk, createdAt: at,
    owner, signature, decision, delta: null, failures: run.cases.filter((c) => !c.passed) };
}

test('playground displays the live field grades, navigates to v2, invalidates stale results and submits edits only', () => {
  const compare = vi.fn((_, done) => done({ model: 'local', suiteHash: suite.hash, inputs: suite.cases.map(c => c.input),
    trials: [{ run: passing }, { run: failing, comparison }] }));
  const onReview = vi.fn();
  const dashboard = { runs: [review(failing, true), review(passing, false)] };
  const { root } = create(<LivePlayground dashboard={dashboard} onReview={onReview} compare={compare} />);
  act(() => button(root, 'Run both prompts').props.onClick());
  expect(compare.mock.calls[0][0]).toEqual({ dataset: 'mixed', prompts: defaultPrompts });
  expect(text(root)).toContain('3 regressions');
  expect(text(root)).toContain('Changes Required');
  expect(text(root)).toContain('missing-field');
  expect(text(root)).toContain('3/6 (50%)');
  act(() => button(root, 'Inspect inputs and outputs').props.onClick());
  expect(text(root)).toContain(suite.cases[0].input.description);
  act(() => button(root, 'Review v2').props.onClick());
  expect(onReview).toHaveBeenCalledWith({ agentId: 'annex-live', runId: failing.id });
  act(() => root.findByProps({ id: 'prompt-1' }).props.onChange({ target: { value: defaultPrompts[0] } }));
  expect(text(root)).not.toContain('3 regressions');
  act(() => button(root, 'Contained before dispatch · 3 synthetic cases').props.onClick());
  act(() => button(root, 'Run both prompts').props.onClick());
  expect(compare.mock.calls[1][0]).toEqual({ dataset: 'contained', prompts: [defaultPrompts[0], defaultPrompts[0]] });
});

test('signed failures stay blocked, with no fictitious Jira links or implicit release', async () => {
  const onAction = vi.fn().mockResolvedValue(true);
  const { root } = create(<RunReview run={review(failing, true)} onAction={onAction} />);
  expect(root.findAllByType('Link')).toHaveLength(0);
  expect(text(root)).toContain('Changes Required');
  expect(button(root, 'Approve release').props.isDisabled).toBe(true);
  act(() => button(root, 'Reject release').props.onClick());
  expect(button(root, 'Confirm rejection').props.isDisabled).toBe(true);
  act(() => root.findByProps({ id: 'decision-reason' }).props.onChange({ target: { value: '  Missing impact  ' } }));
  await act(async () => button(root, 'Confirm rejection').props.onClick());
  expect(onAction).toHaveBeenCalledWith('Rejected', 'Missing impact');
});

test('approval requires signed passing evidence and an independent user', () => {
  const page = create(<RunReview run={review(passing, false)} />);
  expect(text(page.root)).toContain('Sign evidence');
  expect(text(page.root)).not.toContain('Approve release');
  page.update(<RunReview run={review(passing, true, 'reviewer')} />);
  expect(button(page.root, 'Approve release').props.isDisabled).toBe(true);
  page.update(<RunReview run={review(passing, true)} busy={false} />);
  expect(button(page.root, 'Approve release').props.isDisabled).toBe(false);
  expect(text(page.root)).toContain('Pending Review');
});

const pair = { ...review(failing, true), comparisonBasis: 'Playground reference', referenceRunId: passing.id };
const findings = {
  status: pair.decision.status, source: 'Live execution on synthetic cases',
  patterns: ['Three records omitted impact.'], suggestedPrompt: defaultPrompts[0],
  capaDraft: 'Assign a reviewer.', canRetest: true,
  regressions: [{ caseId: 'LAB-101', kind: 'Deviation', evidence: 'patientImpact missing' }], otherFailures: [],
};

test('reviewer can inspect evidence without Rovo or Jira writes, then explicitly ask Rovo with run identifiers', async () => {
  const run = { ...pair, agentId: 'gxp-triage', comparisonBasis: 'Fixture reference' };
  state.invoke.mockResolvedValue({ ...findings, canRetest: false,
    regressions: [{ ...findings.regressions[0], caseId: 'TEST-42', jiraKey: 'TEST-42' }] });
  const { root } = create(<RunReview run={run} />);
  await act(async () => button(root, 'Investigate run').props.onClick());
  expect(state.invoke.mock.calls).toEqual([['investigate', { agentId: 'gxp-triage', runId: run.runId }]]);
  expect(root.findByProps({ id: 'capa-draft' }).props.value).toBe(findings.capaDraft);
  expect(root.findAllByType('Link').some(l => l.props.href === '/browse/TEST-42')).toBe(true);
  expect(text(root)).toContain('New regression');
  expect(text(root)).not.toContain('Run v3 on frozen cases');
  expect(text(root)).toContain('may use credits');
  expect(state.rovo).not.toHaveBeenCalled();
  await act(async () => button(root, 'Ask Validation Officer').props.onClick());
  expect(state.rovo).toHaveBeenCalledWith(expect.objectContaining({ agentKey: 'validation-officer', type: 'forge' }));
  expect(state.rovo.mock.calls[0][0].prompt).toContain('Why did v2 fail, and which deviations require investigation?');
  expect(state.rovo.mock.calls[0][0].prompt).toContain(`projectKey TEST, agentId gxp-triage, runId ${run.runId}`);
});

test('v3 uses the edited instruction, shows both prior comparisons and remaining failures, then opens QA review', async () => {
  const changed = defaultPrompts[0] + ' Set priority to Medium.';
  const third = infer(changed);
  const result = { trials: [{ run: passing }, { run: failing }, { run: third, comparisonBasis: 'Playground reference' }],
    vsReference: compareRuns(passing, third), vsCandidate: compareRuns(failing, third) };
  const onRetest = vi.fn((request, done) => done(result));
  const onReview = vi.fn();
  state.invoke.mockResolvedValue(findings);
  const dashboard = { runs: [review(passing, true), pair, review(third, false)] };
  const { root } = create(<RunReview run={pair} dashboard={dashboard} onRetest={onRetest} onReview={onReview} />);
  await act(async () => button(root, 'Investigate run').props.onClick());
  const input = root.findByProps({ id: 'retest-prompt' });
  expect(input.props.value).toBe(defaultPrompts[0]);
  act(() => input.props.onChange({ target: { value: changed } }));
  act(() => button(root, 'Run v3 on frozen cases').props.onClick());
  expect(onRetest.mock.calls[0][0]).toEqual({ runId: failing.id, prompt: changed });
  expect(text(root)).toContain('v3 · 3/6 (50%)');
  expect(text(root)).toContain('3 fixes vs v2 · 3 regressions vs v1');
  expect(text(root)).toContain('No approved baseline at execution');
  expect(text(root)).toContain('LAB-101, LAB-103, LAB-106');
  expect(text(root)).toContain('Remaining failing cases · LAB-102, LAB-104, LAB-105');
  act(() => button(root, 'Review v3').props.onClick());
  expect(onReview).toHaveBeenCalledWith({ agentId: 'annex-live', runId: third.id });
  expect(state.invoke).toHaveBeenCalledTimes(1);
  act(() => input.props.onChange({ target: { value: defaultPrompts[0] } }));
  expect(text(root)).not.toContain('Review v3');
});

test('stale investigations and permission failures keep the retest closed', async () => {
  state.invoke.mockRejectedValueOnce(new Error('Access denied')).mockResolvedValueOnce({ ...findings, status: 'Rejected' });
  const { root } = create(<RunReview run={pair} />);
  await act(async () => button(root, 'Investigate run').props.onClick());
  expect(text(root)).toContain('Access denied');
  await act(async () => button(root, 'Investigate run').props.onClick());
  expect(text(root)).toContain('Refresh runs');
  expect(text(root)).not.toContain('Run v3 on frozen cases');
});

test('a passing v2 keeps an executable instruction and an approved reference for a voluntary retest', async () => {
  const candidate = { ...pair, ...review(passing, false), instructions: defaultPrompts[0] };
  const reference = review(passing, true);
  reference.decision.status = 'Approved';
  state.invoke.mockResolvedValue({ ...findings, status: 'Pending Review', suggestedPrompt: 'No change suggested.',
    patterns: [], regressions: [], capaDraft: 'No corrective action proposed.' });
  const { root } = create(<RunReview run={candidate} dashboard={{ runs: [reference] }} />);
  await act(async () => button(root, 'Investigate run').props.onClick());
  expect(root.findByProps({ id: 'retest-prompt' }).props.value).toBe(defaultPrompts[0]);
  expect(text(root)).toContain('v1 referenceApproved');
  expect(text(root)).toContain('v2 candidatePending Review');
});

test.each([true, false])('failed approval keeps the original error and refreshes a late hold when possible (refresh %s)', async (available) => {
  await import('../src/ui/project');
  const initial = { ...review(passing, true), agentId: 'external', versionHash: passing.versionHash };
  const held = { ...initial, decision: { ...initial.decision, status: 'Changes Required',
    blockers: ['One unresolved claim.'], unresolvedClaims: 1 } };
  state.invoke.mockResolvedValueOnce({ runs: [initial] }).mockResolvedValueOnce(initial)
    .mockRejectedValueOnce(new Error('Approval refused.'));
  if (available) state.invoke.mockResolvedValueOnce({ runs: [held] });
  else state.invoke.mockRejectedValueOnce(new Error('Refresh failed.'));
  let page;
  await act(async () => { page = create(state.page); });
  const { root } = page;
  await act(async () => button(root, 'Review run').props.onClick());
  act(() => button(root, 'Approve release').props.onClick());
  act(() => root.findByProps({ id: 'decision-reason' }).props.onChange({ target: { value: 'Reviewed' } }));
  await act(async () => button(root, 'Confirm approval').props.onClick());
  expect(state.invoke.mock.calls.map(([name]) => name)).toEqual(['dashboard', 'review', 'decideRelease', 'dashboard']);
  expect(text(root)).toContain('Approval refused.');
  expect(text(root)).not.toContain('Refresh failed.');
  if (available) {
    expect(text(root)).not.toContain('Pending Review');
    expect(text(root)).toContain('One unresolved claim.');
    expect(button(root, 'Confirm approval').props.isDisabled).toBe(true);
  }
  page.unmount();
});

test('review v3 starts in a separate dialog and distinguishes candidate fixes from the reference', async () => {
  await import('../src/ui/project');
  const clean = { ...review(passing, false), delta: 0, comparisonBasis: 'Playground reference',
    regressions: 0, fixes: 0, retestOf: failing.id, versionHash: passing.versionHash,
    retest: { referenceRunId: passing.id, candidateRunId: failing.id,
      vsReference: compareRuns(passing, passing), vsCandidate: compareRuns(failing, passing) } };
  state.invoke.mockResolvedValueOnce({ runs: [clean] }).mockResolvedValueOnce(clean);
  let page;
  await act(async () => { page = create(state.page); });
  const { root } = page;
  await act(async () => button(root, 'Review run').props.onClick());
  const modal = root.findByType('Modal');
  expect(modal.props.shouldScrollInViewport).toBe(false);
  expect(text(modal)).toContain('Review v3 · Pending Review');
  expect(text(modal)).toContain('3 fixes vs v2 · 0 regressions vs v1');
  expect(text(modal)).not.toContain('0 regressions · 0 fixes');
  const close = button(modal.findByType('ModalHeader'), 'Close review');
  expect(modal.findAllByType('Button')[0]).toBe(close);
  act(() => close.props.onClick());
  expect(root.findAllByType('Modal')).toHaveLength(0);
  page.unmount();
});

test('Rovo receives the live candidate ID and only dismisses review after opening successfully', async () => {
  const onChatOpened = vi.fn();
  state.rovo.mockRejectedValueOnce(new Error('Unavailable')).mockResolvedValueOnce(undefined);
  const { root } = create(<RunReview run={pair} onChatOpened={onChatOpened} />);
  await act(async () => button(root, 'Ask Validation Officer').props.onClick());
  expect(onChatOpened).not.toHaveBeenCalled();
  expect(text(root)).toContain('The stored investigation remains available');
  await act(async () => button(root, 'Ask Validation Officer').props.onClick());
  expect(onChatOpened).toHaveBeenCalledTimes(1);
  expect(state.rovo.mock.calls[1][0].prompt).toContain(`agentId annex-live, runId ${pair.runId}`);
  expect(state.invoke).not.toHaveBeenCalled();
});
