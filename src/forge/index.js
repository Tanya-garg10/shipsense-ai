// Forge backend entry point (bundled by Forge, not by Vite). Resolver keys follow docs/INTEGRATION_CONTRACT.md.
// Implemented: ping, Jira, Confluence decisions, Bitbucket pull requests, lineage relationships, evidence, settings.
import Resolver from '@forge/resolver';
import api, { route, fetch } from '@forge/api';
import { kvs, WhereConditions } from '@forge/kvs';
import { createJiraService } from './jira';
import { createConfluenceService } from './confluence';
import { createBitbucketService } from './bitbucket';
import { createDecisionService } from './decisionService';
import { createSettingsService, currentUserIsJiraAdmin } from './settingsService';
import { createReviewService } from './reviewService';
import { createConnectionService } from './connectionService';
import { createLlmService } from './llmService';

const resolver = new Resolver();

const jira = (context) => createJiraService({ requestJira: api.asUser().requestJira, route, siteUrl: context?.siteUrl });
const confluence = (context) => createConfluenceService({ requestConfluence: api.asUser().requestConfluence, route, siteUrl: context?.siteUrl });
const settings = () =>
  createSettingsService({ kvs, isAdmin: () => currentUserIsJiraAdmin({ requestJira: api.asUser().requestJira, route }) });
const bitbucket = () =>
  createBitbucketService({ provider: api.asUser().withProvider('bitbucket', 'bitbucket-api'), getSettings: () => settings().get() });
const reviews = (context) =>
  createReviewService({ kvs, beginsWith: WhereConditions.beginsWith, getAccountId: () => context?.accountId });
// Reviews are only readable/writable for projects the signed-in user can see in Jira.
const withProjectAccess = async (context, projectId, fn) => {
  await jira(context).getProjectContext(projectId);
  return fn(reviews(context));
};
const project = (context) => createDecisionService({ jira: jira(context), confluence: confluence(context), bitbucket: bitbucket() });

resolver.define('shipsense.ping', ({ context }) => ({
  ok: true,
  site: context?.siteUrl ?? null,
  moduleKey: context?.moduleKey ?? null,
  timestamp: new Date().toISOString(),
}));

resolver.define('shipsense.listProjects', ({ context }) => jira(context).listProjects());
resolver.define('shipsense.getProjectContext', ({ payload, context }) => jira(context).getProjectContext(payload?.projectId));

// Decisions are site-wide (pages labelled `engineering-decision`); `projectId` does not filter them.
resolver.define('shipsense.getDecisions', ({ context }) => confluence(context).getDecisions());
resolver.define('shipsense.getDecisionVersions', ({ payload, context }) => confluence(context).getDecisionVersions(payload?.decisionId));
resolver.define('shipsense.getDecisionWarnings', ({ context }) => confluence(context).getDecisionWarnings());

// Project-level data is reconciled across Jira, Confluence and Bitbucket so ids never dangle.
resolver.define('shipsense.getJiraIssues', ({ payload, context }) => project(context).getJiraIssues(payload?.projectId));
resolver.define('shipsense.getPullRequests', ({ payload, context }) => project(context).getPullRequests(payload?.projectId));
resolver.define('shipsense.getRelationships', ({ payload, context }) => project(context).getRelationships(payload?.projectId));
resolver.define('shipsense.getDependencies', ({ payload, context }) => project(context).getDependencies(payload?.projectId));
resolver.define('shipsense.getEvidence', ({ payload, context }) => project(context).getEvidence(payload?.projectId));
resolver.define('shipsense.getProjectWarnings', ({ payload, context }) => project(context).getWarnings(payload?.projectId));

// Settings and Bitbucket connection (admin-only writes are enforced in settingsService).
resolver.define('shipsense.getSettings', () => settings().get());
resolver.define('shipsense.saveSettings', ({ payload }) => settings().save(payload));
resolver.define('shipsense.getBitbucketStatus', () => bitbucket().status());
resolver.define('shipsense.getConnectionStatus', () =>
  createConnectionService({
    requestJira: api.asUser().requestJira,
    requestConfluence: api.asUser().requestConfluence,
    route,
    bitbucket: bitbucket(),
    isAdmin: () => currentUserIsJiraAdmin({ requestJira: api.asUser().requestJira, route }),
  }).getStatus(),
);
resolver.define('shipsense.connectBitbucket', () => bitbucket().connect());

// Optional AI explanations. The key is an encrypted Forge variable and never leaves the backend.
const llm = () => createLlmService({ fetch, env: process.env });
resolver.define('shipsense.getLlmStatus', () => llm().status());
resolver.define('shipsense.explainFinding', ({ payload }) => llm().explain(payload?.payload));

// Human review of findings.
resolver.define('shipsense.getReviews', ({ payload, context }) => withProjectAccess(context, payload?.projectId, (r) => r.list(payload.projectId)));
resolver.define('shipsense.saveReview', ({ payload, context }) => withProjectAccess(context, payload?.projectId, (r) => r.save(payload.projectId, payload)));

export const handler = resolver.getDefinitions();
