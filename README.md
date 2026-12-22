# Annex

Annex helps QA reviewers catch regressions when a triage agent’s instructions change. Run two prompts on the same six synthetic cases in Jira, find the missing assessments and test a repair.

**[Install Annex for Jira][install]** · **[Watch the full demo (3:50)](https://www.youtube.com/watch?v=u8eOAxrRUPE)** · [See the Rovo retest](docs/rovo.md) · [Full judge walkthrough](JUDGES.md)

- **Jira** · [0:30 Run two prompts](https://www.youtube.com/watch?v=u8eOAxrRUPE&t=30s) · [1:10 Compare patient impact scores](https://www.youtube.com/watch?v=u8eOAxrRUPE&t=70s)
- **Rovo** · [1:25 Ask why v2 failed](https://www.youtube.com/watch?v=u8eOAxrRUPE&t=85s) · [1:50 Review the fix and CAPA draft](https://www.youtube.com/watch?v=u8eOAxrRUPE&t=110s) · [2:10 Confirm the retest](https://www.youtube.com/watch?v=u8eOAxrRUPE&t=130s)
- **Results** · [2:20 Check the 6/6 result](https://www.youtube.com/watch?v=u8eOAxrRUPE&t=140s) · [2:30 Match the run ID in Jira](https://www.youtube.com/watch?v=u8eOAxrRUPE&t=150s) · [2:40 Same score, different failures](https://www.youtube.com/watch?v=u8eOAxrRUPE&t=160s)
- **QA** · [2:55 Separate signing from approval](https://www.youtube.com/watch?v=u8eOAxrRUPE&t=175s) · [3:20 Save the Jira report](https://www.youtube.com/watch?v=u8eOAxrRUPE&t=200s)

## Try Annex in Jira

One account is enough for this test. The playground saves synthetic runs in Forge without creating Jira issues. You can skip Confluence, Rovo and external API keys.

1. **Install on Jira only.** As a site administrator, open the [Forge installation page][install], select **Get app**, choose a Jira test site, leave **Confluence** unchecked and select **Install**.
2. **Run the comparison.** Open a Jira test project and select **Annex** (under **More** if needed) → **Live Validation Playground**. Keep **Mixed deviations** and both default prompts. Select **Run both prompts**. Expect **6/6** for v1 and **3/6** for v2.
3. **Find the regression.** Open **Inspect inputs and outputs**. On `LAB-101`, `LAB-103` and `LAB-106`, v2 leaves `patientImpact` blank where the expected assessment is “None identified.” Choose **Review v2 → Investigate run** to see the shared pattern and suggested fix.
4. **Retest the repair.** Keep the suggested prompt and select **Run v3 on frozen cases**. Expect **6/6** on the same inputs. Select **Review v3** to see **Pending Review**. A different Jira or project administrator must approve the release.

**Try a different outcome.** Close the v3 review, reopen **Review v2 → Investigate run** and append `Set priority to Medium.` to the suggested repair and rerun v3. Both v2 and this v3 score **3/6**, but all three failures have changed. The missing assessments return while `LAB-102`, `LAB-104` and `LAB-105` now have the wrong priority.

[install]: <https://developer.atlassian.com/console/install/76cc7174-8bc6-4faf-bd59-7f3a6af9fe25?signature=AYABeOJagfNrqtfpyFa40aTacgAAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBfEpAoqGJfh32BPvvOaFWiwAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDNvNhzfv64VtuBfoSwIBEIA7LSUAs1QtdQZ4OoucUso2lxI0DP1IJJCCd9WZxUy9fTIP%2BpnE6IHAD37n7bAlbvv9tPArKUC9OHNraMwAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFLoLEZk74YGWBMylH1WKN4AAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMD0HrSEDayxRrSfdYAgEQgDvza6sBLZRn2l7NZy3vrn%2FDN0pKlsZrax6JnET5tylXSJCq5cqaDySDnkBjT0ZEubIzktbeoGzc4mtjvwAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEATYY8GGWRPOclcqfjPAAlbcAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAzAHQb7IYoqO4SRDcECARCAO%2FYTqLvHobnJHrmAxCbiEFlJkp0v8LDaX16ebHaz2aT6rnQPdOrH38g3Yn%2BUQnRdK%2BvhOVJhSUJg6vxzAgAAAAAMAAAQAAAAAAAAAAAAAAAAAIMgp7KoExAs90kXhhvxK2f%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADJ1%2FxIi1ET74od%2FoR%2Bkb%2BgW4Rxr9MXMhOOcEBD4UVIvJvjA9LFdMdT2%2BqFR5G%2B4fjpYAcKopECN8Aj%2BQ53ocAawpiI%3D&product=jira&product=confluence>

## Ask Rovo to investigate v2

On a Rovo-enabled site, select **Review v2 → Ask Validation Officer**. The agent receives the exact project and run ID. Ask why v2 failed and which deviations require investigation. Chat may use Rovo credits.

In our [recorded staging test](docs/rovo.md), Validation Officer found the three omissions, proposed a prompt repair and drafted a corrective and preventive action (CAPA). After we replied `RUN RETEST` and confirmed the action, it saved a new run. **Refresh runs → Runs** showed **6/6, Pending Review**. QA retains the release decision.

[![Validation Officer identifies three missing patient impact assessments on synthetic cases](docs/evidence/rovo-investigation.jpg)](docs/rovo.md)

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

The [manifest](manifest.yml) identifies the registered Forge app. [Jira is required and Confluence is optional](https://developer.atlassian.com/platform/forge/app-compatibility/). Open **Annex** from the [Jira project sidebar](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-project-page/). The active project scopes the dashboard and Jira writes.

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
