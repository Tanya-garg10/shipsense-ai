import type { EngineeringDecision, GraphRelationship, JiraIssue, ProjectSnapshot, PullRequest } from '../src/types/schemas';
import { phoenixProject } from '../src/data/mock/phoenix';

export const diffOf = (file: string, added: string[], ctx: string[] = []) =>
  ['diff --git a/' + file + ' b/' + file, '--- a/' + file, '+++ b/' + file, '@@ -1,2 +1,4 @@', ...ctx.map((c) => ' ' + c), ...added.map((a) => '+' + a)].join('\n');

export const decision = (over: Partial<EngineeringDecision> = {}): EngineeringDecision => ({
  decision_id: 'D-1',
  version_id: 'D-1@v1',
  title: 'Use Auth V2',
  statement: 'Use AuthV2',
  status: 'approved',
  version: 1,
  source_page_id: '1',
  source_url: 'https://x.example/1',
  updated_at: '2026-01-01T00:00:00Z',
  previous_version_id: null,
  requirements: [{ requirement_id: 'R-1', text: 'Use AuthV2', required_patterns: ['AuthV2'], forbidden_patterns: ['LegacyAuth'] }],
  ...over,
});

export const issue = (key: string, over: Partial<JiraIssue> = {}): JiraIssue => ({
  jira_issue_key: key,
  summary: `Issue ${key}`,
  description: 'd',
  status: 'In Progress',
  decision_ids: ['D-1'],
  dependencies: [],
  source_url: `https://x.example/${key}`,
  ...over,
});

export const pr = (id: string, keys: string[], diff: string, over: Partial<PullRequest> = {}): PullRequest => ({
  pr_id: id,
  repository: 'org/repo',
  title: `PR ${id}`,
  description: 'desc',
  url: `https://x.example/pr/${id}`,
  jira_issue_keys: keys,
  diff_reference: 'ref',
  diff_content: diff,
  status: 'merged',
  ...over,
});

export const rel = (
  from_id: string,
  to_id: string,
  relation_type: GraphRelationship['relation_type'],
  verification_status: GraphRelationship['verification_status'] = 'verified',
  confidence = 0.95,
): GraphRelationship => ({ from_id, to_id, relation_type, provenance: 'test', confidence, verification_status });

export const snapshot = (over: Partial<ProjectSnapshot> = {}): ProjectSnapshot => ({
  project: phoenixProject,
  decisions: [decision()],
  issues: [issue('T-1')],
  pull_requests: [],
  dependencies: [],
  evidence: [],
  relationships: [],
  ...over,
});

/** Standard verified chain D-1 -> R-1 -> T-1 -> PR-1 */
export const chain = (prInput: PullRequest, extra: Partial<ProjectSnapshot> = {}): ProjectSnapshot =>
  snapshot({
    pull_requests: [prInput],
    relationships: [rel('R-1', 'T-1', 'implemented_by'), rel('T-1', prInput.pr_id, 'implemented_in')],
    ...extra,
  });
