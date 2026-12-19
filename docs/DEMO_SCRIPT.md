# Hackathon demo (about 4 minutes)

All data is the simulated Phoenix Payments project; say so up front.

1. **Dashboard.** Point out that every number is computed: decisions, items needing attention, drift findings, potentially impacted tasks, health score with its formula in the caption. Note the "Simulated data" badge.
2. **Drift findings.** Open the *Potential drift* finding for `PAY-103 / PR-2203`. Show the decision (D-101 v1: use Authentication Service V2), the exact added line `import { LegacyAuthClient } from '../legacy/auth';` at `src/retry/worker.ts:2`, the confidence, and why it is *potential*, not confirmed: the PR is still open and a V2 reference exists in another file. Mention PR-2204 is *needs human verification* because the legacy reference appears only in unchanged context lines.
3. **Evidence.** Click "Inspect source" on the code line: highlighted diff, the Jira issue, who cites it.
4. **Explanation.** Show the rule-based explanation (seven required sections). If a Groq key is configured, click "Generate AI explanation": output is accepted only if it validates and cites supplied evidence only.
5. **Decision changes.** Decisions page: D-101 now has v2 (proposed): "...must use Authentication Service V3." Requirement diff: R-101-1 modified, R-101-3 added, R-101-2 unchanged.
6. **Impact replay.** Open D-101 v1 to v2. Walk the report:
   - Directly affected, completed: PAY-101, PAY-102 (revalidate). Active: PAY-103 (update before merge).
   - PAY-104 *requires verification*: its link to D-101 is only a text mention, so it is not asserted as broken.
   - PAY-105 *potentially affected* through PAY-103 (path shown). DEP-201 and DEP-202 need verification (inferred links).
   - PR-2206 has no Jira link but mentions V2: surfaced as a text match only.
   - PAY-106 has no known impact. Not everything connected is broken.
7. **Lineage graph.** Tick "Highlight impact of pending decision change"; select PAY-103 to show relationship provenance and confidence. Switch the top bar to **Latest** to show merged V2 code becoming *confirmed mismatch* against V3.
8. **Export** the impact report as Markdown/JSON for the revalidation ticket.
