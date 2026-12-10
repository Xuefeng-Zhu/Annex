import { describe, expect, it, vi } from 'vitest';

vi.mock('@forge/api', () => ({ default: {}, route: () => '' }));

import { hasProjectAccess } from '../src/jira';

const yes = { havePermission: true };
const no = { havePermission: false };

describe('hasProjectAccess', () => {
  it('accepts project admins', () => {
    expect(hasProjectAccess({ ADMINISTER_PROJECTS: yes })).toBe(true);
  });
  it('accepts Jira admins', () => {
    expect(hasProjectAccess({ ADMINISTER_PROJECTS: no, ADMINISTER: yes })).toBe(true);
  });
  it('accepts team-managed members who can browse, create and edit', () => {
    expect(hasProjectAccess({ ADMINISTER_PROJECTS: no, BROWSE_PROJECTS: yes, CREATE_ISSUES: yes, EDIT_ISSUES: yes })).toBe(true);
  });
  it('rejects read-only users', () => {
    expect(hasProjectAccess({ ADMINISTER_PROJECTS: no, BROWSE_PROJECTS: yes, CREATE_ISSUES: no, EDIT_ISSUES: no })).toBe(false);
  });
});
