# Validation Officer in Rovo

[Install Annex for Jira](../README.md#annex) · [Run the six cases](../JUDGES.md#run-and-inspect-two-versions) · [1:25 Watch the Rovo investigation](https://www.youtube.com/watch?v=u8eOAxrRUPE&t=85s)

On December 22, 2026 we opened **Ask Validation Officer** from a failed v2 review on Jira staging. The screenshots below show the live Rovo conversation and the resulting Jira review. All six records were synthetic.

[Full demo (3:50)](https://www.youtube.com/watch?v=u8eOAxrRUPE) · [1:50 Proposed repair](https://www.youtube.com/watch?v=u8eOAxrRUPE&t=110s) · [2:10 Human confirmation](https://www.youtube.com/watch?v=u8eOAxrRUPE&t=130s) · [2:20 Retest result](https://www.youtube.com/watch?v=u8eOAxrRUPE&t=140s) · [2:30 Matching Jira run](https://www.youtube.com/watch?v=u8eOAxrRUPE&t=150s)

## 1. Investigate the exact run

> Why did v2 fail, and which deviations require investigation?

Annex supplied the project, agent `annex-live` and v2 run ID beginning `484c77a49a95`. The score was **3/6**. Three shipments had been contained before dispatch. The instruction required an assessment only when exposure was reported, so v2 skipped the field on all three.

![Rovo cites LAB-101, LAB-103 and LAB-106 with the expected value None identified](evidence/rovo-investigation.jpg)

## 2. Review the proposal

Validation Officer proposed a change to the instruction and drafted a corrective and preventive action for a reviewer. It created no Jira issue.

![Suggested prompt repair and CAPA draft marked for human review](evidence/rovo-repair.jpg)

## 3. Authorize a synthetic retest

We checked the project, candidate ID and proposed instruction, sent `RUN RETEST` in a separate message and selected **Confirm selected** on the Rovo action card. This saves another synthetic run. It grants no release approval.

![Rovo asks for a separate confirmation and receives RUN RETEST](evidence/rovo-confirmation.jpg)

## 4. Match the answer to Jira

The [retest action](../src/actions.ts) called the [Forge runner](../src/retest.ts) on the frozen inputs. The grader compared all four fields. Rovo returned run `231257eac14c…` with **6/6** and **Pending Review**.

![Rovo reports a 50 percentage point gain and a pending QA decision](evidence/rovo-result.jpg)

Back in Jira we selected **Refresh runs → Runs → Review run**. The run ID matched the response. The comparison table shows three fixes against v2 and zero regressions against v1. The reference in this example had no independent approval. A different Jira or project administrator must approve a passing run after evidence review.

![Jira shows the saved v3 run and compares it with both prior runs](evidence/jira-review.jpg)

Your run IDs will differ. For a counterexample, append `Set priority to Medium.` to the repair in the Jira playground. The prompt fixes the same three omissions but introduces three priority errors. Comparing affected records reveals what the unchanged 3/6 score hides.
