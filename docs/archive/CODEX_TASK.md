> Historical planning notes. For the shipped app and current judging steps, see the [README](../../README.md) and [judge walkthrough](../../JUDGES.md).

Build the Forge app described in SPEC.md in this directory (Atlassian Forge, Node 22 runtime, UI Kit, @forge/api, @forge/kvs or @forge/storage, @forge/resolver). Forge CLI 16 is at /workspace/tools/npm-global/bin/forge (not logged in; do not deploy). Use the official docs at developer.atlassian.com/platform/forge (web search allowed) for exact manifest syntax: rovo:agent, action, rovo:mcp (tools = action keys; also add app.rovo metadata), jira:projectPage, jira:issuePanel, scheduledTrigger, trigger (avi:jira:updated:issue).

Phase 1 (this run):
1. manifest.yml + src/ skeleton that passes `forge lint` if lint works offline (if lint needs login, validate YAML structure yourself against docs).
2. Pure-TS/JS core in src/core/ with NO Forge imports, fully unit-tested with vitest:
   - agentVersion hash + diff (instructions, knowledge page versions, actions, model)
   - suite builder: resolved tickets -> cases with deterministic expected fields (classification, priority, patientImpact, linkedCapa required)
   - graders: compare agent output JSON to expected; per-field pass/fail + evidence
   - run comparison / drift (v_prev vs v_new): regressions, fixes, score
   - claim verifier: claimed field changes vs Jira changelog entries (matched / mismatch / missing / unclaimed-change), time window tolerance
   - signature record (Part 11 style: who, meaning, reason, timestamp, hash of the run)
   - Confluence report renderer (storage-format XHTML: IQ/OQ/PQ sections, trace matrix)
3. Sample data generator src/core/sample.ts: 40 resolved GxP deviations/CAPAs, agent v1 outputs (38/40 correct) and v2 outputs (prompt tweak drops patientImpact; 29/40), 6 claims of which 2 are false. Tests assert those exact numbers.
4. Thin Forge adapters in src/ (resolvers, actions for MCP: record_claim, verify_claims, get_agent_status, run_validation, get_validation_report) calling core; Jira/Confluence REST via @forge/api requestJira/requestConfluence.
5. README.md and JUDGES.md drafts (English).
Commit locally in small commits. Do not push anywhere. Print a summary of what passes.
