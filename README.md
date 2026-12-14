# Annex

Annex is a Jira Forge app for reviewing changes to a triage agent. Run two instructions on the same synthetic deviations, find newly failing fields, test a repair and record a QA decision. The [judge walkthrough](JUDGES.md) starts with six cases and needs no Jira issue creation.

## Choose an evidence source

| Path | What executes | Where the results go |
| --- | --- | --- |
| **Live Validation Playground** · `annex-live` | Forge runs a trained Naive Bayes classifier and a constrained instruction interpreter on synthetic inputs. | Forge stores the prompts, grades and comparison history. A reviewer can run v3 on the same cases. |
| **GxP sample** · `gxp-triage` | Annex grades preset v1 and v2 outputs and checks six claims against simulated change history. | Loading the sample creates up to 40 Jira work items in the current project. |
| **External replay** · `run_validation` | The caller supplies outputs from its own runner. Annex grades them against resolved Jira cases. | Forge stores the run. A configuration change for an existing agent can create a Jira Change Control. |
| **Local Qwen trial** | A separate command runs Qwen2.5-1.5B-Instruct locally with a fresh model context for each synthetic case. | A local JSON file contains prompts, raw generations, grades, timing and provenance. The command has no Jira or approval access. |

The playground and local Qwen trial share the synthetic cohorts and scoring rules. Use the local trial to grade a generative language model. Rovo can interpret stored results separately. The playground works without Rovo, external model calls or an API key.

## Run locally

Use Node.js 22 in the repository root.

```sh
npm ci
npm run typecheck
npm test
npm run demo
```

`npm run demo` grades the 40-case fixture. Expect 38/40 for v1, 29/40 for v2, nine regressions and two flagged claims. The tests exercise the classifier, Forge resolvers, release checks, UI components and report delivery with simulated platform services. They do not install the app in Jira.

For a generative model trial, follow the [local Qwen setup and audit guide](scripts/local-llm/README.md). It pins the native runtime and model checksum. Download the dependencies and weights separately. The inference run then works offline. Use synthetic prompts because the transcript retains the instructions.

## Set up a Jira test project

The [manifest](manifest.yml) identifies the registered Forge app. [Jira is required and Confluence is optional](https://developer.atlassian.com/platform/forge/app-compatibility/). A site administrator can install the shared build on a test site through the supplied Forge installation link. Open **Annex** from the [Jira project sidebar](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-project-page/). The active project scopes the dashboard and Jira writes. The install link contains access information and stays out of this repository.

Project or Jira administrators and members with browse, create and edit permissions can use the validation desk. Jira separately enforces creation, transition, deletion and attachment permissions. For sample and reporting workflows, expose description and labels on the create screen. Annex chooses a matching GxP issue type when available, then Task, then another creatable non-subtask type. See the [Jira issue API](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/).

**GxP sample → Load GxP sample** creates 20 synthetic deviations and 20 corrective and preventive actions (CAPAs) with the `va-sample` label. Reloading fills gaps and retries available Done transitions. Fixture scores use the same preset outcomes even if a transition is unavailable. **Reset sample** attempts to delete every accessible issue carrying that label in the current project. Inspect the matching issues before confirming. Saved reports and their Change Control issues remain available.

## How live execution works

[The runner](src/live.ts) freezes the key, kind, summary and description for each case. Each version receives the same input projection. The grader keeps the expected outcomes separate. [The model](src/core/triage.ts) learns categories and exposure states from a separate training corpus, extracts the CAPA reference and applies the requested field policy. A tie or missing vocabulary can leave a prediction blank.

Start each prompt with `Return` and list any of `classification`, `priority`, `linkedCapa` and `patientImpact`. To try a conditional assessment, append `only when exposure is reported` after `patientImpact`. To force a priority, add a separate sentence such as `Set priority to Medium.` Unsupported instructions produce an error. The prompt limit is 400 characters.

[Scoring](src/core/validation.ts) requires exact matches on all four fields. A patient impact or CAPA link failure raises risk to high. A case regression is a previously passing case that now fails. Field regressions also capture newly broken fields in already failing cases. A retest recovers the original v1/v2 pair by run ID and checks the suite hash and model identity before executing v3. The report compares v3 with both earlier versions.

## Evidence and release

**Sign evidence** records the reviewer's Atlassian account ID, reason, UTC time and SHA-256 hash of the run. Release is a separate decision. The [shared decision function](src/core/decision.ts) supplies the status shown by Jira, Rovo tools, MCP and reports.

| Status | Meaning |
| --- | --- |
| Pending Review | No recorded blocker. Approval is still required, even if the evidence is signed. |
| Changes Required | At least one check blocks release, such as a failing case, a new field regression, unresolved claims or incomplete evidence. |
| Rejected | An administrator recorded a rejection after evidence review. |
| Approved | An administrator other than the run owner approved signed evidence with no blockers. |

Only a Jira or project administrator can record a release decision. A run owner with that role can reject their own run. An independent administrator can sign the evidence and approve in separate steps. A final decision is recorded once per run. Run a new validation after a repair. Only approved runs on the same suite can serve as approved baselines. The first prompt in a playground pair remains a comparison reference until approved. Status records a decision within Annex and does not control deployment of an external agent.

**Reports → Save to Jira** stores reviewed evidence, including a withheld release, and attaches an IQ/OQ/PQ report with field-level traceability to a Change Control. **Attach current report** retries delivery or attaches an updated decision as a new revision. On a connected Confluence installation, enter a numeric space ID to publish a page. See [Jira attachments](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issue-attachments/#api-rest-api-3-issue-issueidorkey-attachments-post) and [Confluence pages](https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-page/#api-pages-post).

## Investigations and Rovo MCP

**Investigate run** groups evidence, identifies deviations, proposes a prompt and drafts a CAPA for a human to review. It creates no Jira issue. **Ask Validation Officer** opens optional Rovo chat and may use credits. For a chat retest, inspect the proposed project, candidate run ID and exact instruction, then reply `RUN RETEST` in a separate message. The action saves a new synthetic run. The confirmation string expresses intent and confers no release authority.

| [MCP tool](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/) | Inputs and behavior |
| --- | --- |
| `record_claim` | `agentId`, `issueKey`, `requestId`, `at`, `changesJson`. Reuse the same request ID on retry. Supply an ISO 8601 time with timezone and a JSON map of field IDs to display values or `null` for clears. The authenticated account is the author. |
| `verify_claims` | `issueKey`. Match the issue, author, field and value within ±2 minutes. Missing evidence is reported after the window closes. Additional edits can also be flagged. |
| `get_agent_status` | `projectKey`, `agentId`. Returns the latest run and its decision separately from the approved run ID and version for that suite. |
| `run_validation` | `projectKey`, `agentId`, `configJson`, `outputsJson`. Grade caller-supplied outputs keyed by Jira issue. Both built-in agent IDs are reserved. |
| `get_validation_report` | `projectKey`, `agentId`, `runId`. Read the report XHTML, decision and evidence signature if present. |
| `investigate_run` | `projectKey`, `agentId`, optional `runId`. Inspect the selected run or the latest one. Returns findings, a proposed prompt, CAPA text and retest eligibility. |
| `request_retest` | `projectKey`, `runId`, `prompt`, `confirmation`. Requires a live v2 candidate and exact `RUN RETEST` confirmation. Returns v3 scores, comparisons and remaining failures. |

The **Claims** issue lookup and the [issue panel](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-issue-panel/) use the caller's access to check recorded claims against Jira history. An issue update trigger and a [five-minute scheduled scan](https://developer.atlassian.com/platform/forge/manifest-reference/modules/scheduled-trigger/) reconcile claims in the background. External replay checks relevant claims at grading and rechecks them before approval. Resolve exceptions and validate again if a new hold is recorded.

### External replay example

Use authorized test issues with `gxp-deviation` or `gxp-capa` labels. A Done status can substitute for a resolution timestamp on labeled issues. Keep answer fields out of any input sent to the external runner. Put canonical outcomes on separate Jira description lines for the grader.

```text
GxP classification: Stability
GxP priority: High
GxP patientImpact: Potential
GxP linkedCapa: SUP-2
```

Legacy Deviation/CAPA issue types, Jira priority, CAPA links and the optional `JIRA_CLASSIFICATION_FIELD` and `JIRA_PATIENT_IMPACT_FIELD` custom field IDs are supported. The following examples show the contents of the two JSON strings for a one-case suite.

**configJson**

```json
{"instructions":"Classify each deviation","knowledge":{},"actions":["classify_deviation"],"model":"triage-v1"}
```

**outputsJson**

```json
{"SUP-1":{"classification":"Stability","priority":"High","patientImpact":"Potential","linkedCapa":"SUP-2"}}
```

The synthetic cases demonstrate the review workflow. They cannot establish real-world accuracy, clinical performance or regulatory compliance.
