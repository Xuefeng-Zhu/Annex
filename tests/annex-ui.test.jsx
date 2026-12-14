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

const state = vi.hoisted(() => ({ viewer: 'reviewer' }));
// Render UI Kit host elements without the Jira iframe or a network connection.
vi.mock('@forge/react', () => ({
  ...Object.fromEntries(('Box Button Code Heading Inline Label Link LoadingButton Lozenge ProgressBar ' +
    'SectionMessage Stack Text TextArea User').split(' ').map(name => [name, name])),
  xcss: value => value,
  DynamicTable: ({ rows }) => React.Children.toArray(rows.flatMap(row => row.cells.map(cell => cell.content))),
  useProductContext: () => ({ accountId: state.viewer }),
}));

beforeEach(() => { state.viewer = 'reviewer'; });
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
