# Annex judge walkthrough

**Codegeist 2026 · Apps for Specialized Industries**

A triage instruction changes from “assess every case” to “only when exposure is reported.” Does silence mean the reviewer found no patient impact, or did the agent skip the assessment? Reproduce that difference in Jira, trace it to individual records and test a repair.

## Start in a test project

Use the [installation link in the README](README.md#annex) or the judging form. As a site admin, choose **Get app**, select a Jira test site, leave Confluence unchecked and select **Install**. If Jira shows “Installation already exists”, check the project’s **More** menu for Annex. For a clean installation use another authorized test site. Open a project where you can browse, create and edit issues, or where you are a Jira or project administrator. Select **Annex → Live Validation Playground**. Confluence, Rovo and sample issue creation are optional. The playground stores synthetic runs in Forge. Keep real patient and business details out of prompts.

## Run and inspect two versions

1. Leave **Mixed deviations · 6 synthetic cases** and the two default prompts selected. Choose **Run both prompts**.
2. Open **Inspect inputs and outputs**. Both versions receive the same frozen inputs. The model sees the case text and identifiers. The grader holds the answer key separately.
3. Compare the four field pass rates. In the default run, v1 passes **6/6** and v2 passes **3/6**. Only `patientImpact` regresses. `LAB-101`, `LAB-103` and `LAB-106` were contained before dispatch. Each requires “None identified” instead of a blank field. These are synthetic case IDs.
4. Open **Review v2**. Check the prompt, blockers and failed fields. **Investigate run** groups the failures, proposes a fix and produces a CAPA draft for human review. It uses stored evidence and leaves Jira unchanged.

The Forge runner uses a trained Naive Bayes model with a constrained field policy. To test a different input distribution, choose **Exposure reported** and rerun both defaults. Both should pass **3/3**. Return to the mixed set for the repair workflow. Each comparison saves a new pair.

## Record a decision and retest

**With one account**, open **Review v2** or select its **Review run** button in **Runs**. Enter a reason such as “Synthetic test. Three missing assessments. Withhold release.” and choose **Sign evidence**. The status stays **Changes Required**. If your account is a Jira or project administrator, you can choose **Reject release**, give a reason and confirm. An owner cannot approve their own run. You can still investigate and retest without a second account.

**With two accounts**, have the first person run the mixed comparison. A different Jira or project administrator can open **Runs → Review run** for that v1, check the passing result, sign its evidence, then select **Approve release**, enter a reason and confirm. Use **Refresh runs** after changing accounts or recording decisions. Check that v1 is **Approved**. Review and reject v2 as above. A signed or rejected v2 cannot replace an approved baseline.

1. On the original v2, select **Investigate run**. Review the proposed CAPA and edit the v3 instruction if desired. Choose **Run v3 on frozen cases**. Annex checks the original model and input set and saves a new run.
2. Compare v3 with both v1 and v2. The suggested repair requires an assessment on every case. The default mixed example should recover the three missing assessments. The summary compares fixes with v2 and regressions with v1. Release checks may use a different approved baseline, shown separately. Choose **Close review** to return to the previous tab.
3. For a counterexample, append `Set priority to Medium.` to the repaired instruction and retest from v2. The three missing assessments recover, but `LAB-102`, `LAB-104` and `LAB-105` now have incorrect priorities. A total of **3/6** hides three fixes and three new regressions.
4. Select **Review v3** to inspect the actual result. A clean run starts at **Pending Review**. A failing one remains blocked. Sign the evidence, then have an independent administrator decide whether a passing run merits approval. With one account, leave a passing run pending.
5. To test report delivery, use **Reports → Save to Jira** on the signed run. This creates or reuses a Change Control issue and attaches an HTML report. Check the decision, reviewer, v3 comparisons and trace matrix. A signed report can document rejection. **File deviation in Jira** is a separate optional write for a failed run.

## Ask the Validation Officer

Open the failed v2 in **Runs → Review run → Ask Validation Officer**. On a Rovo-enabled site, Annex opens a chat with the project, agent and exact run ID. Chat may consume Rovo credits. Without Rovo, use **Investigate run** and compare with the [actual staging conversation and Jira result](docs/rovo.md).

> Why did v2 fail, and which deviations require investigation?

Check the cited fields, patterns and suggested action against **Investigate run**. The CAPA is a draft. Only a person should create a Jira issue after reviewing it. The assistant cannot sign or approve.

For an optional chat retest of an eligible `annex-live` v2, ask to repeat the frozen cases. Check the project, full run ID and exact proposed prompt. Reply **`RUN RETEST`** in a separate message only if you want to save that new synthetic run. If Rovo shows an action card, verify **Retest a synthetic candidate** and its inputs, then choose **Confirm selected** once. Close chat, click **Refresh runs** and open **Runs**. Match the new run ID to the reply. **Review run** shows the frozen v1/v2 comparisons and a separate release status.

## Check the separate 40-case sample

**GxP sample → Load GxP sample** creates up to 40 Jira work items in this project. Use a disposable test project. The sample agent `gxp-triage` uses preset outputs and simulated change history. Its results illustrate a larger review and do not measure live model performance.

| Check | Expected sample result |
| --- | --- |
| v1 reference | 38/40 pass, with two priority errors |
| v2 candidate | 29/40 pass, nine additional missing assessments |
| Drift | Nine regressions, zero fixes, −22.5 percentage points |
| **Claims** | Four matched, one contradicted and one missing |
| After **Sign evidence** | Release remains blocked. An administrator can reject it. |

Use **Review v2 → Investigate run** to distinguish deviations from CAPAs and follow visible Jira links. Under **Claims**, claim 5 says High but the simulated history shows Medium. Claim 6 has no matching change. The issue lookup checks actual recorded claims against Jira history separately.

**Reset sample** deletes accessible issues labeled `va-sample` in the current project. Review the label search before confirming. The report and its Change Control remain.

## Optional local reproduction

With repository access and Node.js 22, follow [Run locally](README.md#run-locally). `npm run demo` reproduces the preset sample. For a separate generative model experiment, the [Qwen guide](scripts/local-llm/README.md) runs Qwen2.5-1.5B-Instruct locally and saves the unedited generations. Its scores can differ from the Jira classifier. Neither demonstration establishes regulatory compliance or clinical performance.
