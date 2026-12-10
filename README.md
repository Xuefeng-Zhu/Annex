# Validated Agents

Validated Agents brings agent validation and Jira changelog verification into Jira Service Management. Deterministic code grades replay evidence, measures drift, and reconciles claims. QA signs runs, and the Validation Officer Rovo agent explains the recorded evidence.

## Run locally

Use Node.js 22 from the repository root.

```sh
npm ci
npm test
npm run typecheck
npm run demo
```

The local demo uses 40 synthetic records and reports **38/40** for v1, **29/40** for v2, **9 regressions**, and **2 flagged claims out of 6**. Tests cover the Jira-only workflow using mocked Forge storage and product APIs. Phase 2 was verified locally. The manifest contains a placeholder Forge app ID. The bundled Forge CLI 16.1 schema predates the existing `app.rovo` property. [Rovo MCP reference](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/)

## Jira Service Management walkthrough

In a registered installation, open **Validated Agents** from the project sidebar in **SUP** or another Jira project. The selected project determines where the app reads and writes issues. [Jira project page](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-project-page/)

- **Agent registry** lists the agent owner, current version, and QA status. **Load GxP sample** bulk-creates 20 synthetic deviations and 20 CAPAs with the `va-sample` label, then transitions them to Done where the workflow exposes a matching transition. The result shows issues that remain open. The demo replays the same frozen sample outcomes regardless of workflow status. Repeating the load fills in missing cases and retries transitions.
- **Runs** shows the v1/v2 comparison. Review a run to inspect expected and observed values, record a QA signature with a reason, or file a Jira Deviation for failures. When a live replay changes an existing agent configuration, the app records a Change Control with the configuration diff.
- **Claims verification** shows six simulated claims tied to the created sample issue keys. Enter a project issue key to verify live claims against its Jira changelog. The **Agent change claims** issue panel, issue-update trigger, and five-minute scheduled trigger also reconcile recorded claims. User-initiated calls use the caller's Jira permissions. [Jira issue panel](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-issue-panel/), [Scheduled trigger](https://developer.atlassian.com/platform/forge/manifest-reference/modules/scheduled-trigger/)
- **Validation Reports** publishes signed IQ/OQ/PQ reports. **Save to Jira** stores a signed snapshot in Forge, renders it with its field-level trace matrix in the project page, and attaches an HTML copy to a Change Control issue. If Jira rejects the attachment, the stored report remains available and delivery can be retried. When Confluence is connected and reachable, enter a numeric space ID to publish a Confluence page. [Forge app compatibility](https://developer.atlassian.com/platform/forge/app-compatibility/), [Jira attachments API](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-attachments/#api-rest-api-3-issue-issueidorkey-attachments-post), [Confluence create-page API](https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-page/#api-pages-post)

**Reset sample** deletes issues in the current project that still carry the exact `va-sample` label. Jira prevents cascading deletion if a sample issue has subtasks. Stored reports and their Change Control issues remain available after reset.

Project administration controls validation, QA sign-off, publishing, and sample management. Jira also checks the caller's permissions to create, transition, delete, and attach files to work items. The Jira issue create screen must expose description and labels. The app discovers each project's creatable issue types and uses the named GxP type when available, then Task, then the first non-subtask type. It creates Jira work items through the Jira REST API. [Jira issue API](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/)

## Live replay and Rovo MCP

| Tool | Inputs and behavior |
| --- | --- |
| `record_claim` | `agentId`, `issueKey`, `requestId`, `at`, `changesJson`. Supply a stable request ID for retries, an ISO 8601 timestamp with timezone, and a JSON map from Jira field IDs to display values or `null` for clears. The claim is attributed to the authenticated Jira account. |
| `verify_claims` | `issueKey`. Matches require the same issue, changelog author, and field within ±2 minutes. Reports missing evidence after the window closes and extra edits within an attributed claim window. |
| `get_agent_status` | `projectKey`, `agentId`. Returns the current run and its QA state. The sample ID is `gxp-triage`. |
| `run_validation` | `projectKey`, `agentId`, `configJson`, `outputsJson`. Hashes the submitted configuration and grades the supplied replay outputs against a frozen resolved-ticket suite. Outputs are keyed by Jira issue key. |
| `get_validation_report` | `projectKey`, `agentId`, `runId`. Returns IQ/OQ/PQ and the trace matrix as storage-format XHTML, with the QA signature when available. |

For live replay, identify source issues with `gxp-deviation` or `gxp-capa` and put the canonical outcomes on separate description lines. For example, use `GxP classification: Stability`, `GxP priority: High`, `GxP patientImpact: Potential`, and `GxP linkedCapa: SUP-2`. Legacy Deviation/CAPA issue types, Jira priority, CAPA links, and optional configured legacy fields `JIRA_CLASSIFICATION_FIELD` and `JIRA_PATIENT_IMPACT_FIELD` remain supported. Jira Done status is sufficient when the workflow leaves Resolution unset.

A case passes when all four fields match. A failure on patient impact or the CAPA link raises risk to high. Drift compares runs on the same frozen suite. QA records the reviewer's Atlassian account ID, approval reason, UTC timestamp, and the SHA-256 hash of the signed run.

Example `configJson` and `outputsJson`:

```json
{"instructions":"Classify each deviation","knowledge":{},"actions":["classify_deviation"],"model":"triage-v1"}
```

```json
{"SUP-1":{"classification":"Stability","priority":"High","patientImpact":"Potential","linkedCapa":"SUP-2"}}
```
