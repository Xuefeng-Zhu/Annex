> Historical planning notes. For the shipped app and current judging steps, see the [README](../../README.md) and [judge walkthrough](../../JUDGES.md).

Phase 2 (local only, no deploy/push). Target site has ONLY Jira Service Management (project SUP, service_desk) and NO Confluence. Adapt:
1. Make Confluence publishing optional (feature-detect; if unavailable, store the IQ/OQ/PQ validation report in Forge storage and render it in a jira:projectPage "Validation Reports" tab + attach it as an HTML/PDF-ish attachment or comment on the Change Control issue). Keep the Confluence path working if present.
2. Use JSM request types/issue types generically: create Change Control / Deviation issues with whatever issue types exist in the target project (look up via /rest/api/3/issue/createmeta or project issue types; fall back to "Task"/the first non-subtask type). Put GxP fields in labels + description (ADF) instead of custom fields.
3. Add a "Load GxP sample" resolver that creates the 40 resolved sample tickets in the chosen project (batch create via /rest/api/3/issue/bulk, label va-sample, transition to Done when a Done transition exists) and a "Reset sample" that deletes only va-sample issues.
4. Add jira:projectPage UI Kit screens: Agent registry, Runs (v1 vs v2 drift table), Claims verification, Reports. Keep rules deterministic; Rovo agent only explains.
5. Update manifest scopes accordingly, tests (vitest) for new pure logic, README/JUDGES. Commit locally in small commits. Print a summary.
