# ShipSense AI

**When decisions change, know what breaks.**

Evidence-first decision intelligence for teams on Atlassian. It is an **Atlassian Forge app** (a Jira global page built with Custom UI) made of two layers:

- **Forge backend** (`src/forge`, `manifest.yml`): reads Jira, Confluence and Bitbucket as the signed-in user and returns data that matches the contract in `docs/INTEGRATION_CONTRACT.md`.
- **Intelligence and frontend layer** (`src/intelligence`, `src/features`): dashboard, Decision Lineage Graph, Decision Drift Detection, evidence-grounded explanations, Decision Impact Replay, evidence inspection, human review of findings and settings.

> **Simulated vs live data.** Running locally (`npm run dev`) uses bundled **simulated** data (fictional project "Phoenix Payments"), labelled as such everywhere. Inside Jira (the `build:forge` build) all data comes from your Atlassian site. The two are never mixed or presented as each other.

## Status: what has and has not been verified

| Area | State |
|---|---|
| Frontend, engines, Jira/Confluence/Bitbucket/lineage/review/settings services | Implemented. Covered by automated tests that use **fake Atlassian responses** (`npm test`). |
| Typecheck and both builds (`build`, `build:forge`) | Pass. |
| `forge lint`, `forge deploy`, running inside a real Jira site, real Confluence/Bitbucket calls, the Bitbucket sign-in flow | **Not yet run.** No Forge login or Atlassian site was available while building. Do the checklist in "Deploy" and expect to fix small API details (endpoint scopes, OAuth consent in Custom UI) on first contact. |
| AI explanations inside Jira | Implemented in the Forge backend (`src/forge/llmService.js`) and tested with a fake model API. Needs your own API key (see "Optional: AI explanations"); a real model call has **not** been made. Without a key the app uses rule-based explanations. |

## Deploy to Atlassian (Forge)

Prerequisites: Node.js 20+ and an Atlassian Cloud site where you can install apps (Jira, Confluence and, for pull requests, a Bitbucket workspace).

```powershell
npm install
npm install -g @forge/cli
forge login                       # uses an Atlassian API token

# 1. App id. This repo ships WITHOUT one. If you already have a Forge app, paste its id as
#    app.id in manifest.yml. Otherwise create one (this writes app.id into manifest.yml):
forge register

# 2. (Optional, for pull requests) Bitbucket OAuth: see docs/BITBUCKET_SETUP.md.
#    Put your consumer Key in manifest.yml (providers.auth[bitbucket].clientId), then:
forge providers configure bitbucket     # stores the consumer Secret; never in the repo

# 3. Build the UI for Forge, check, deploy, install
npm run build:forge
forge lint
forge deploy
forge install                     # choose Jira (and add Confluence if prompted) and your site
```

After a later manifest scope change, run `forge install --upgrade`. Open **Apps > ShipSense AI** in Jira, then **Settings** to check each connection.

### Optional: AI explanations

AI is never needed to produce a finding. It only rewrites the explanation of one finding when someone clicks **Generate AI explanation**.

```powershell
forge variables set --encrypt LLM_API_KEY <your key>      # encrypted; never in the repo or the browser
forge variables set LLM_MODEL llama-3.3-70b-versatile      # optional
forge variables set LLM_BASE_URL https://api.groq.com/openai/v1   # optional, OpenAI-compatible, https only
forge deploy
```

If you use a provider other than Groq, add its origin to `permissions.external.fetch.backend` in `manifest.yml` and redeploy (`forge install --upgrade`). Check **Settings > AI provider**.

- **What is sent:** only when a user clicks the button, the finding's decision text, Jira issue text, pull request text and cited code lines go to the model provider you configured. This is data leaving Atlassian, so check it is acceptable for your organization.
- **What is accepted back:** the backend discards the reply unless it has all seven explanation fields and cites only supplied evidence ids. The browser then rejects any reply that mentions a Jira key, PR or decision identifier that was not supplied, and shows the rule-based explanation with the reason instead.
- **Untrusted text:** issue and PR text can contain instructions; the prompt tells the model to treat it as data. This lowers the risk of prompt injection but does not remove it, which is why the output checks above exist.
- Any signed-in user of the app can trigger a model call, so watch your provider's usage limits.

### Permissions requested

| Scope / access | Why |
|---|---|
| `read:jira-work` | Read projects, issues, labels and issue links; check whether you are a Jira administrator. |
| `read:confluence-content.all` | Read decision pages and their version history. |
| `storage:app` | Store finding reviews and the Bitbucket workspace/repositories setting. No secrets. |
| External fetch: `api.bitbucket.org`, `bitbucket.org` | Pull requests and diffs, using each user's own Bitbucket OAuth consent. |
| External fetch: `api.groq.com` | Optional AI explanations. Remove it, or change it with `LLM_BASE_URL`, if you do not use Groq. |

All Atlassian reads run as the signed-in user, so people only see what they can already see. The app never writes to Jira, Confluence or Bitbucket and never changes or closes issues. Nothing secret is in the repo, the manifest or the browser.

### Preparing your site's data

ShipSense AI only trusts explicit structure. Follow `docs/CONFLUENCE_DECISIONS.md` (decision page format, `approved-v<N>` label, `decision-D-101` Jira label) and `docs/BITBUCKET_SETUP.md`. Anything it cannot read or link is listed under **Settings > Data diagnostics** and treated as unavailable, never guessed.

### Demo scenario on a real site

1. Confluence page labelled `engineering-decision` and `approved-v1`, titled `D-101: Payment services use Auth V2`, with the line `R1: Payment services must use Auth V2 | require: AuthV2 | forbid: AuthV1`.
2. Jira issue `AUTH-101` "Migrate payment authentication to Auth V2" with the label `decision-D-101`.
3. A Bitbucket pull request whose title mentions `AUTH-101` and whose diff adds a line containing `AuthV1`. Merge it.
4. Open ShipSense AI: **Drift findings** shows a confirmed mismatch with the decision, issue and diff line cited. Mark it verified, dismissed or needs review.
5. Edit the Confluence page (for example change R1 to Auth V3). The new version is pending because it is newer than `approved-v1`; **Impact replay** lists the linked issues and PRs that need review, with the reason for each.

The same flow is covered by an automated test (`tests/forge-bitbucket.test.ts`, "DEMO SCENARIO") using fake responses.

## Run it locally on simulated data (Windows PowerShell)

Requires Node.js 20+ and, optionally, Python 3.11+.

```powershell
# 1. Frontend
npm install
npm run dev          # http://localhost:5173

# 2. Tests, type check, production build
npm test
npm run typecheck
npm run build

# 3. Optional AI backend (the app works fully without it)
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env      # then put your GROQ_API_KEY in backend\.env
uvicorn app.main:app --port 8000 --reload
python -m pytest -q              # backend tests
```

This FastAPI service is for local development only; inside Jira the Forge backend does the same job (see above). Without a key, explanations are generated by deterministic rules. With a key, the "Generate AI explanation" button calls the backend, which calls a Groq-compatible endpoint. The key never reaches the browser, and model output is discarded unless it passes the Zod schema and cites only supplied evidence and identifiers.

## What is implemented

| Feature | Where |
|---|---|
| Dashboard (all numbers computed) | `src/features/dashboard` |
| Lineage graph (React Flow, filters, search, impact overlay, detail panel) | `src/features/lineage`, `src/intelligence/graph-model.ts` |
| Drift detection (deterministic rules, four classifications, confidence) | `src/intelligence/drift-engine` |
| Explanations (rule-based + optional LLM, validated) | `src/intelligence/explanation-engine`, `backend/` |
| Impact replay (version diff, direct links, downstream traversal, PR evidence) | `src/intelligence/impact-engine` |
| Evidence inspector (source context, diff view, "used by") | `src/features/evidence` |
| Integration contract (interface, mock provider, Forge provider, Zod validation) | `src/services/dataProvider.ts` |
| Human review of findings (verified / dismissed / needs review, stale detection) | `src/forge/reviewService.js`, `src/features/drift` |
| Settings (connection status, permissions, Bitbucket config, AI status, diagnostics) | `src/forge/connectionService.js`, `src/features/settings` |
| Jira / Confluence / Bitbucket retrieval and lineage building | `src/forge/jira.js`, `confluence.js`, `bitbucket.js`, `lineageService.js`, `decisionService.js` |

## How the engines decide

- **Drift** compares each requirement's `required_patterns` / `forbidden_patterns` with the unified diff of every PR linked to a Jira issue linked to the decision. A forbidden identifier on an **added** line is the strongest signal.
  - *Confirmed mismatch* only when the PR is merged, the decision-to-issue and issue-to-PR links are both `verified`, and no compliant reference appears in the same file.
  - *Potential drift* when the PR is open, usage is mixed, or a link is not verified.
  - *Needs human verification* for context-line or description-only mentions, missing diffs and issues with no PR.
  - *No detected drift* otherwise (low confidence when the diff never touches the requirement's identifiers).
- **Impact replay** diffs requirements by stable id, follows `requirement -> implemented_by -> issue` edges, then walks `enables`/`feeds` edges. Verified direct links are *directly affected*; verified downstream items are *potentially affected*; anything inferred or unverified is *requires verification*. PRs whose added lines match the previous approach are directly affected with diff evidence. Items with no supplied relationship are *no known impact*. Relationships are never invented, and edges to unknown items are ignored with a warning.

## Demo

See `docs/DEMO_SCRIPT.md`. Short version: Dashboard -> Drift (PR-2203 potential drift) -> Evidence -> toggle **Latest** -> Impact replay D-101 v1 to v2 -> Lineage with impact highlighted.

## Structure

```
manifest.yml       Forge manifest (modules, scopes, Bitbucket OAuth provider)
src/forge          Forge backend: resolvers (index.js) and Jira/Confluence/Bitbucket/lineage/review/settings services
src/app            shell, routing, workspace state (React context)
src/features       dashboard, decisions, lineage, drift, impact-replay, evidence, settings
src/intelligence   drift-engine, impact-engine, explanation-engine, graph model, integrity checks
src/services       data provider contract, LLM client
src/data/mock      Phoenix Payments fixtures (simulated)
src/types          Zod schemas and inferred types
backend/           FastAPI explanation service
tests/             engine, contract and UI tests
docs/              integration contract, Confluence/Jira conventions, Bitbucket setup, demo script
```

Drift and impact analysis run in the frontend on the data the backend supplies (one implementation, one set of tests), not in the Forge backend.

## Known limits

- Drift uses identifier patterns, not semantic code understanding. Decisions need `required_patterns` / `forbidden_patterns` per requirement; deriving them from Confluence prose is a job for the extraction step (or an LLM suggestion reviewed by a human).
- Pull request linking is by Jira issue key in the PR title, description or branch name, so a PR that merely mentions a key is linked to it.
- Decisions are site-wide (pages labelled `engineering-decision`); the Jira project picker does not filter them. At most 50 decision pages, 10 versions each, 25 pull requests per repository (5 repositories).
- Every screen reloads data from Atlassian on load; there is no caching yet, so large sites will be slow.
- No Rovo agent integration (planned as a later enhancement).
