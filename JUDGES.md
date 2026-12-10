# Validated Agents

**Codegeist 2026 · Apps for Specialized Industries**

When an agent triages a deviation or CAPA, Quality Assurance needs two kinds of evidence. Did the current configuration pass review? Do the Jira changes match what the agent reported doing? Validated Agents brings both checks into Jira and exports review evidence to Confluence.

## Reproduce the results

Run `npm ci` and `npm run demo` with Node.js 22. `npm test` checks the same evidence and also exercises the approval gate with mocked Forge storage.

| Demo check | Expected result |
| --- | --- |
| Historical suite | 40 synthetic resolved records, 20 deviations and 20 CAPAs |
| v1 replay | **38/40** cases pass (**95%**) |
| v2 replay | **29/40** cases pass (**72.5%**) |
| Drift | **9** regressions, **0** fixes, **−22.5 percentage points** |
| Claimed Jira changes | **4** matched, **1** mismatch, **1** missing |
| QA gate | v2 remains unvalidated until a QA signature is recorded |

Both versions have the same two priority errors. The sole configuration change is a prompt edit that makes `patientImpact` conditional. Nine otherwise passing v2 outputs omit it, and the trace matrix identifies the missing field against the resolved record.

## Walkthrough for a hosted installation

1. Open **Validated Agents** in a Jira project and click **Load GxP sample**. Compare the two scores. Point out the nine regressions and the unvalidated candidate.
2. Open **Review sign-off**. Inspect a regressed case and compare the expected patient impact with the missing output.
3. Inspect the six sample claims. Claim 5 says priority changed to **High** while the changelog shows **Medium**. Claim 6 has no corresponding change within the verification window. On a live Jira issue, **Agent change claims** shows evidence from that issue's changelog.
4. As the reviewer, enter a rationale and sign the run. The signature binds the signer, meaning, reason, and time to the hash of the exact evidence. With Confluence connected, choose a space and publish the IQ/OQ/PQ report with the field-level trace matrix.
5. Ask the Validation Officer to explain the score change using `gxp-triage` and the current project key. The agent retrieves the stored evidence. The grading code and the QA reviewer control the result.

The Phase 1 demo uses deterministic model outputs and synthetic Jira evidence. The live adapters accept supplied replay outputs and read Jira changelogs. Verification for this submission took place locally.
