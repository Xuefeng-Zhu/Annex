import { describe, expect, test } from 'vitest';
import { adf, descriptionText, doneTransition, readGxpOutcome, sampleIssueEvidence,
  selectIssueType } from '../src/core/jira-evidence';
import { generateSample } from '../src/core/sample';

describe('portable Jira evidence', () => {
  test('selects a usable named type, Task, or the first non-subtask', () => {
    const subtask = { id: '1', name: 'Deviation', subtask: true };
    const incident = { id: '2', name: 'Incident', subtask: false };
    const task = { id: '3', name: 'Task', subtask: false };
    const change = { id: '4', name: 'change control', subtask: false };
    expect(selectIssueType([subtask, incident, task, change], 'Change Control')).toBe(change);
    expect(selectIssueType([subtask, incident, task], 'Deviation')).toBe(task);
    expect(selectIssueType([subtask, incident], 'Deviation')).toBe(incident);
    expect(() => selectIssueType([subtask], 'Deviation')).toThrow('non-subtask');
  });

  test('round-trips exact GxP values while producing searchable Jira labels', () => {
    const ticket = generateSample().tickets.at(-1)!;
    const { labels, lines } = sampleIssueEvidence(ticket);
    expect(labels).toContain('va-sample');
    expect(labels).toContain('va-case-dev-40');
    expect(labels).toContain('gxp-patientimpact-none-identified');
    expect(readGxpOutcome(descriptionText(adf(lines)))).toEqual(ticket.outcome);
  });

  test('prefers a literal Done destination and accepts another Done-category destination', () => {
    const resolved = { id: '1', name: 'Resolve', to: { name: 'Resolved', statusCategory: { key: 'done' } } };
    const done = { id: '2', name: 'Complete', to: { name: 'Done' } };
    const reopen = { id: '3', name: 'Done', to: { name: 'Open', statusCategory: { key: 'new' } } };
    expect(doneTransition([reopen, resolved, done])).toBe(done);
    expect(doneTransition([reopen, resolved])).toBe(resolved);
    expect(doneTransition([reopen])).toBeUndefined();
  });
});
