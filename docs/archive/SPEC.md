> Historical planning notes. For the shipped app and current judging steps, see the [README](../../README.md) and [judge walkthrough](../../JUDGES.md).

# Annex — GxP validation desk for AI agents on Jira (Codegeist 2026)

Category: Apps for Specialized Industries (pharma / medical device / GxP). Bonus: Rovo agent, Rovo MCP, Marketplace (submit for listing).

## Problem
In GxP-regulated teams (pharma QA, med-device), any computerized system that touches quality records must be validated (21 CFR Part 11, EU GMP Annex 11, FDA CSA guidance, draft EU Annex 22 on AI). AI agents (Rovo agents, Claude/Codex via MCP) now edit Jira deviations, CAPAs and change controls. Nobody can show an auditor (1) that the agent's current configuration was validated, and (2) that what the agent *said* it did matches what it *actually* did.

## Merge of top field ideas (originality: our own code)
- Golden Set → validation suite built from historical resolved Jira tickets (OQ/PQ).
- Said and Done → claim-vs-changelog verification of every agent action.
- Flightdeck → preview + revert of agent bulk edits.
- Frank's AgentBoard / Successor Drift eval methodology → regression scoring, drift between agent versions.

## Core objects (Forge storage / custom entities)
- AgentProfile: id, name, kind (rovo|mcp-external), owner, validatedVersion, status (validated|unvalidated|suspended).
- AgentVersion: hash of {instructions, knowledge page versions, actions list, model}; createdAt; diff vs previous.
- ValidationSuite: cases generated from resolved tickets in a project (input fields → expected outcome: classification, priority, required fields, linked CAPA). Deterministic expected values.
- ValidationRun: version, per-case pass/fail with evidence, score, risk class, QA e-signature (Jira user + reason + timestamp, Part 11-style), Confluence report page id.
- ActionClaim: agent, issueKey, claimed changes (field→value), time; Verification: matched / mismatch / missing, from Jira changelog.

## Flows
1. Change control: agent config changes → app detects new AgentVersion (hash) → status becomes unvalidated → Jira "Change Control" issue auto-created with diff.
2. Run validation: replay suite against the new version (Forge LLM or external provider via egress for the agent's prompt; deterministic graders) → compare with last validated version → drift report.
3. QA sign-off: Jira issue panel shows results; approver re-enters reason; signature recorded; Confluence validation report published (IQ/OQ/PQ sections, trace matrix).
4. Runtime guard: every agent action is logged as a claim (MCP tool `record_claim` or Rovo action). Scheduled trigger + issue-updated event verifies claims against changelog; mismatches open a Deviation issue and can suspend the agent. Revert preview for agent bulk edits.

## Modules
- rovo:agent "Validation Officer" (explains runs, drafts reports; never decides pass/fail).
- action + rovo:mcp "validated-agents": record_claim, verify_claims, get_agent_status, run_validation, get_validation_report.
- jira:issuePanel (claims + verification on deviation/CAPA issues), jira:projectPage (agent registry + runs dashboard), confluence publishing via REST, scheduledTrigger, trigger avi:jira:updated:issue.
- app.rovo metadata (required for rovo:mcp from Jan 5 2027).

## Demo / judges
- One-click "Load GxP sample": creates DEV project with 40 resolved deviations/CAPAs, 2 agent versions (v1 good, v2 with a prompt tweak that silently drops "patient impact" classification), and 6 agent claims (2 false).
- Expected numbers in JUDGES.md: v1 38/40, v2 29/40, 2 false claims flagged, v2 blocked until QA sign-off.
- Rules decide; Rovo only explains.
