# Validated Agents

**Codegeist 2026 · Apps for Specialized Industries**

Quality Assurance can inspect the evidence behind an agent version, sign a run, and verify that claimed Jira edits match the changelog. The workflow runs in Jira Service Management, including on sites without Confluence.

## Reproduce the results locally

Use Node.js 22. Run `npm ci`, `npm test`, `npm run typecheck`, and `npm run demo`.

| Demo check | Expected result |
| --- | --- |
| Replay suite | 40 synthetic records, 20 deviations and 20 CAPAs |
| v1 replay | **38/40** cases pass (**95%**) |
| v2 replay | **29/40** cases pass (**72.5%**) |
| Drift | **9** regressions, **0** fixes, **−22.5 percentage points** |
| Claimed changes | **4** matched, **1** mismatch, **1** missing |
| QA gate | v2 remains unvalidated until QA signs |

Both versions make the same two priority errors. The sole configuration change makes patient impact conditional, and nine otherwise passing v2 outputs omit it.

## Walkthrough on a registered Jira installation

1. In **SUP**, open **Validated Agents → Agent registry** and click **Load GxP sample**. Find the created issues with `project = SUP AND labels = va-sample`. The app uses the project's creatable issue types and reports any issues that could not reach Done.
2. Open **Runs** and compare v1 with v2. Open v2's **Review** to see the expected and missing patient impact values. **File deviation** creates a Jira work item with the failed cases.
3. Open **Claims verification**. Sample claim 5 says priority changed to High, while the simulated changelog shows Medium. Sample claim 6 has no corresponding change. Enter a project issue key to check recorded claims against live Jira evidence.
4. Return to the v2 run, enter a QA rationale, and sign. In **Validation Reports**, choose **Save to Jira**. Open the stored report and the HTML attachment on the Change Control issue. On a connected Confluence installation, **Publish to Confluence** publishes the same signed evidence to the selected space.
5. Ask the Validation Officer to explain the score change for `gxp-triage` in `SUP`. The agent reads the evidence. Grading and verification use deterministic rules, and QA decides whether to approve.
6. To remove the demo work items, select **Reset sample** in the registry. The action deletes Jira issues with `va-sample` in the current project. The signed report and its Change Control remain available.

Phase 2 verification ran locally, including mocked Jira and Forge storage workflows.
