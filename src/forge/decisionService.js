// Orchestrates the integration services into the project-level data the frontend contract expects.
import { decisionEvidence } from './confluence';
import { buildLineage } from './lineageService';
import { BitbucketError, pullRequestEvidence } from './bitbucket';

/**
 * @param {{jira: any, confluence: any, bitbucket?: any}} services
 * Loads decisions, Jira issues and pull requests once and returns reconciled, mutually consistent project data.
 * A Bitbucket problem (not connected, not configured, denied) never fails the project: pull requests are
 * reported as unavailable with a warning, so the UI can say so instead of implying there are none.
 */
export function createDecisionService({ jira, confluence, bitbucket }) {
  async function loadPullRequests() {
    if (!bitbucket) return { pullRequests: [], warnings: ['Bitbucket integration is not available; pull request evidence is unavailable.'] };
    try {
      return await bitbucket.getPullRequests();
    } catch (e) {
      if (e instanceof BitbucketError) return { pullRequests: [], warnings: [`Pull request evidence unavailable: ${e.message}`] };
      throw e;
    }
  }

  async function loadProject(projectKey) {
    const [{ decisions, warnings: decisionWarnings }, issueRecords, pr] = await Promise.all([
      confluence.load(),
      jira.getIssueRecords(projectKey),
      loadPullRequests(),
    ]);
    const lineage = buildLineage({ decisions, issueRecords, pullRequests: pr.pullRequests });
    return {
      decisions,
      issues: lineage.issues,
      pullRequests: lineage.pullRequests,
      relationships: lineage.relationships,
      dependencies: lineage.dependencies,
      evidence: [...decisionEvidence(decisions), ...lineage.evidence, ...pullRequestEvidence(lineage.pullRequests)],
      warnings: [...decisionWarnings, ...pr.warnings, ...lineage.warnings],
    };
  }

  return {
    loadProject,
    getJiraIssues: async (projectKey) => (await loadProject(projectKey)).issues,
    getPullRequests: async (projectKey) => (await loadProject(projectKey)).pullRequests,
    getRelationships: async (projectKey) => (await loadProject(projectKey)).relationships,
    getDependencies: async (projectKey) => (await loadProject(projectKey)).dependencies,
    getEvidence: async (projectKey) => (await loadProject(projectKey)).evidence,
    getWarnings: async (projectKey) => (await loadProject(projectKey)).warnings,
  };
}
