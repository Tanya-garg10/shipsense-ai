# Integration contract for the Forge layer

The frontend never calls Jira, Confluence or Bitbucket. It consumes one interface, `AtlassianDataProvider` (`src/services/dataProvider.ts`). All responses are validated with the Zod schemas in `src/types/schemas.ts`; invalid data produces a visible error, never silent wrong analysis.

## Wiring (Forge Custom UI)

```ts
import { invoke } from '@forge/bridge';
import { createForgeProvider, registerProvider } from './services/dataProvider';
registerProvider(createForgeProvider(invoke));   // before rendering <WorkspaceProvider>
```
Set `VITE_DATA_SOURCE=forge`. The app uses `HashRouter` and a relative Vite `base`, so the build can be served from a Custom UI resource folder. Set `data_source: "forge"` in the project context so the "Simulated data" badge disappears and source URLs become real links.

## Resolver functions to implement

| Resolver key | Payload | Returns |
|---|---|---|
| `shipsense.listProjects` | none | `ProjectContext[]` |
| `shipsense.getProjectContext` | `{projectId}` | `ProjectContext` |
| `shipsense.getDecisions` | `{projectId}` | `EngineeringDecision[]` (every version of every decision) |
| `shipsense.getDecisionVersions` | `{projectId, decisionId}` | `EngineeringDecision[]` |
| `shipsense.getJiraIssues` | `{projectId}` | `JiraIssue[]` |
| `shipsense.getPullRequests` | `{projectId}` | `PullRequest[]` (with `diff_content` as unified diff) |
| `shipsense.getDependencies` | `{projectId}` | `DependencyNode[]` |
| `shipsense.getEvidence` | `{projectId}` | `Evidence[]` |
| `shipsense.getRelationships` | `{projectId}` | `GraphRelationship[]` |

## Data rules the engines rely on

1. **Decisions.** `decision_id` is the stable key ("D-101"); `version_id` is `"<decision_id>@v<version>"`; `previous_version_id` links versions. `status`: `approved` is the baseline; a newer `proposed`/`draft` version is a pending change that triggers impact replay.
2. **Requirements** live inside each decision with **stable `requirement_id`s across versions** (this is how changes are detected). Each has `required_patterns` and `forbidden_patterns` (case-insensitive regex sources) describing what compliant and non-compliant code looks like. If extraction cannot produce patterns, leave arrays empty: the engine then reports "no detected drift" at low confidence rather than guessing.
3. **Jira.** `decision_ids` lists linked decision keys. `dependencies` lists upstream issue keys. Statuses are `To Do | In Progress | In Review | Done`.
4. **Pull requests.** `jira_issue_keys` links to issues. `diff_content` must be a unified diff (`diff --git`, `@@` hunks). Empty string means unavailable and yields "needs human verification".
5. **Relationships are the source of truth for traversal.** Required edges:

   | `relation_type` | from -> to | Mirrors |
   |---|---|---|
   | `contains` | decision -> requirement | decision requirements |
   | `implemented_by` | requirement -> Jira issue | issue `decision_ids` |
   | `implemented_in` | Jira issue -> PR | PR `jira_issue_keys` |
   | `enables` | upstream issue -> dependent issue | issue `dependencies` |
   | `feeds` | Jira issue -> dependency node | non-Jira downstream work |

   Set `verification_status` to `verified` only for explicit links (Jira issue links, PR-issue keys, Confluence page properties). Use `inferred` for text mentions or heuristics, with a lower `confidence` and a human-readable `provenance`. Only `verified` links can lead to "confirmed mismatch" or "directly affected".
6. **Evidence.** One entry per source passage the UI should be able to cite: decision statement (`EV-DEC-<version_id>`), Jira description (`EV-JIRA-<key>`), PR text (`EV-PR-<pr_id>`), and any passage backing an inferred relationship (list its id in the relationship's `evidence_ids`). Line-level diff evidence is derived by the engine from `diff_content`; do not duplicate it.
7. **Integrity.** `validateSnapshotIntegrity()` (`src/intelligence/integrity.ts`) lists dangling ids and missing mirror edges; the top bar shows a "data issues" badge when it finds any. Run it in your resolver tests.
8. **IDs and URLs.** Every `source_url` should deep-link to the exact Confluence version, Jira issue or PR. Never send secrets or tokens in any field.

## Permissions

The frontend only needs read access to the data above. Confluence page content and Bitbucket diffs are shown to the signed-in user, so resolvers should apply the user's own permissions (`asUser()`), not app-level access.

## Additional resolvers (implemented in `src/forge/index.js`)

| Resolver key | Payload | Returns |
|---|---|---|
| `shipsense.getReviews` | `{projectId}` | `FindingReview[]` (human verdicts on drift findings) |
| `shipsense.saveReview` | `{projectId, findingId, status, note, fingerprint}` | `FindingReview`. Reviewer and time are set server-side. |
| `shipsense.getConnectionStatus` | none | `ConnectionStatus`: one real request each to Jira, Confluence, Bitbucket, plus admin check |
| `shipsense.getSettings` / `shipsense.saveSettings` | `{bitbucket:{workspace, repositories}}` | `IntegrationSettings`. Saving requires a Jira administrator. |
| `shipsense.connectBitbucket` | none | Starts the Bitbucket OAuth consent for the signed-in user |
| `shipsense.getProjectWarnings` | `{projectId}` | `string[]`: links or pages that were skipped or unreadable |
| `shipsense.getDecisionWarnings` | none | `string[]`: decision pages that were skipped or only partly understood |
| `shipsense.getLlmStatus` | none | `LlmStatus` `{available, provider, model}`. Never includes the key. |
| `shipsense.explainFinding` | `{payload: ExplanationPayload}` | A validated explanation (all fields present, evidence ids a subset of those supplied). Raw model text is never returned. |
| `shipsense.ping` | none | Connectivity check, no Atlassian data |

`shipsense.getPullRequests` returns pull requests with `pr_id` of the form `PR-<repo>-<number>`. Bitbucket problems (not connected, not configured, denied) never fail the project load: pull requests are reported as unavailable with a warning.
