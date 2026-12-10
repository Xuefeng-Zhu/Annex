# Validated Agents

Validated Agents is a Jira validation desk for teams working with GxP deviations and corrective and preventive actions (CAPAs). It captures agent configuration versions, scores replay evidence against resolved work items, compares runs, and reconciles agent claims with Jira's changelog. The Validation Officer Rovo agent explains the stored evidence. Deterministic code grades each case, and a named reviewer records the approval.

## Run it locally

Use Node.js 22 from the repository root.

```sh
npm ci
npm test
npm run typecheck
npm run demo
```

The demo replays 40 synthetic resolved issues. It prints **38/40** for v1, **29/40** for v2, **9 regressions**, and **2 flagged claims out of 6**. It needs no Atlassian credentials. The sample lives in [src/core/sample.ts](src/core/sample.ts).

Forge CLI 16.1 requires login for `forge lint`. The checked-in manifest uses a placeholder app ID. Offline validation used the CLI package's local manifest validators and checked the documented `app.rovo` fields, which the CLI 16.1 bundled schema predates. The project has only been tested locally. [Forge manifest reference](https://developer.atlassian.com/platform/forge/manifest-reference/), [Rovo MCP reference](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/)

## Jira and Confluence

On a registered installation, a Jira project administrator can open **Validated Agents** from the project sidebar. **Load GxP sample** adds two replay runs and six synthetic claims to the app's view for the current Jira project. Forge storage records that the sample was enabled, and the app generates the `DEV-*` fixtures on demand.

The **Agent change claims** issue panel reads the open issue's live changelog. The Jira issue-update trigger and five-minute scheduled trigger also reconcile recorded claims in the background. User-initiated calls use the caller's Jira access. Automated checks use the Forge app's Jira access. [Jira issue panel](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-issue-panel/), [Scheduled trigger](https://developer.atlassian.com/platform/forge/manifest-reference/modules/scheduled-trigger/)

The project page shows failing fields and their evidence before QA sign-off. Approval records the reviewer's Atlassian account ID, meaning, reason, UTC timestamp, and SHA-256 hash of the run. Project administration is the Phase 1 permission for running validation, reviewing evidence, signing, and publishing. Confluence publishing requires an approved run, the optional Confluence connection on the same installation, and permission to create pages in the destination space. Enter the numeric Confluence space ID in the project page. The app stores the resulting page ID. [Forge app compatibility](https://developer.atlassian.com/platform/forge/app-compatibility/), [Confluence create-page API](https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-page/#api-pages-post)

## Rovo MCP tools

| Tool | Inputs and behavior |
| --- | --- |
| `record_claim` | `agentId`, `issueKey`, `requestId`, `at`, `changesJson`. Supply a stable request ID for retries, an ISO 8601 timestamp with timezone, and a JSON map from Jira field IDs to display values or `null` for clears. The claim is attributed to the authenticated Jira account. |
| `verify_claims` | `issueKey`. Returns field-level evidence. Matches require the same Jira issue, changelog author and field within ±2 minutes. A claim without evidence is reported missing once that window closes. Extra edits are reported within an attributed claim window. |
| `get_agent_status` | `projectKey`, `agentId`. Returns the current run and its QA state. The sample agent ID is `gxp-triage`. |
| `run_validation` | `projectKey`, `agentId`, `configJson`, `outputsJson`. Loads resolved Jira issues, hashes the submitted agent configuration, and grades the supplied replay outputs. Outputs are keyed by issue key. The agent ID `gxp-triage` is reserved for the sample. |
| `get_validation_report` | `projectKey`, `agentId`, `runId`. Returns Confluence storage-format XHTML with IQ, OQ, PQ, and a trace matrix, including the QA signature when present. |

For live replay, set Forge environment variables `JIRA_CLASSIFICATION_FIELD` and `JIRA_PATIENT_IMPACT_FIELD` to the project's `customfield_…` IDs. The Jira adapter selects resolved issues of type **Deviation** or **CAPA**. The Jira priority, both configured fields, and a link to another issue of type **CAPA** supply the expected values. If multiple CAPAs are linked, the first key in lexicographic order is used. A suite is rejected when a qualifying resolved issue lacks a required outcome. Case pass requires exact matches on all four fields. A failure on patient impact or the CAPA link raises the run's risk to high. Drift uses the latest signed run on the same suite hash.

Example contents of `configJson` and `outputsJson`, respectively:

```json
{"instructions":"Classify each deviation","knowledge":{"100001":3},"actions":["classify_deviation"],"model":"triage-v1"}
```

```json
{"DEV-1":{"classification":"Stability","priority":"High","patientImpact":"Potential","linkedCapa":"DEV-2"}}
```

## Phase 1 boundaries

Live replay uses caller-supplied configuration snapshots and model outputs. Future phases cover automatic configuration discovery, provider replay, Jira change-control and deviation creation, external suspension, and bulk-edit revert. The approval gate governs app status and report publication. The signature record is Part 11-style evidence for the prototype.
