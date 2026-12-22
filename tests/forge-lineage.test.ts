import { describe, expect, it } from 'vitest';
import { createDecisionService } from '../src/forge/decisionService';
import { buildLineage } from '../src/forge/lineageService';
import { decisionEvidence } from '../src/forge/confluence';
import { validateSnapshotIntegrity } from '../src/intelligence/integrity';
import { ProjectSnapshotSchema } from '../src/types/schemas';

const decision = (version: number, status: string, reqs: string[]) => ({
  decision_id: 'D-101',
  version_id: `D-101@v${version}`,
  title: 'Payment auth',
  statement: `Use Auth V${version + 1}.`,
  status,
  version,
  source_page_id: '9001',
  source_url: `https://acme.atlassian.net/wiki/pages/viewpage.action?pageId=9001&pageVersion=${version}`,
  updated_at: '2026-01-01T00:00:00Z',
  previous_version_id: version > 1 ? `D-101@v${version - 1}` : null,
  requirements: reqs.map((id) => ({ requirement_id: id, text: id, required_patterns: [], forbidden_patterns: [] })),
});
const decisions = [decision(1, 'approved', ['R-101-1']), decision(2, 'proposed', ['R-101-1', 'R-101-2'])];

const issue = (key: string, over: Record<string, unknown> = {}) => ({
  jira_issue_key: key, summary: `Summary ${key}`, description: `Desc ${key}`, status: 'Done', decision_ids: ['D-101'], dependencies: [], source_url: `https://acme.atlassian.net/browse/${key}`, ...over,
});
const record = (i: any, explicit: string[] = [], updatedAt = '2026-03-01T00:00:00Z') => ({ issue: i, explicitDecisionIds: explicit, updatedAt });

describe('lineage builder', () => {
  const records = [
    record(issue('AUTH-1'), ['D-101']), // explicit label
    record(issue('AUTH-2', { dependencies: ['AUTH-1', 'OTHER-9'] })), // text mention only + one outside upstream
    record(issue('AUTH-3', { decision_ids: ['D-999'] })), // unknown decision
  ];
  const prs = [{ pr_id: 'PR-42', repository: 'pay', title: 't', description: '', url: 'u', jira_issue_keys: ['AUTH-1', 'GONE-1'], diff_reference: '', diff_content: '', status: 'merged' }];
  const out = buildLineage({ decisions: decisions as any, issueRecords: records as any, pullRequests: prs as any });
  const rel = (from: string, to: string, type: string) => out.relationships.find((r: any) => r.from_id === from && r.to_id === to && r.relation_type === type);

  it('links decisions to the union of requirements across versions', () => {
    expect(rel('D-101', 'R-101-1', 'contains')?.verification_status).toBe('verified');
    expect(rel('D-101', 'R-101-2', 'contains')).toBeTruthy();
    expect(out.relationships.filter((r: any) => r.relation_type === 'contains')).toHaveLength(2);
  });

  it('marks label links verified and text-only mentions inferred with lower confidence', () => {
    expect(rel('R-101-1', 'AUTH-1', 'implemented_by')).toMatchObject({ verification_status: 'verified', confidence: 1, evidence_ids: ['EV-JIRA-AUTH-1'] });
    const inferred = rel('R-101-1', 'AUTH-2', 'implemented_by')!;
    expect(inferred).toMatchObject({ verification_status: 'inferred', confidence: 0.7 });
    expect(inferred.provenance).toMatch(/no formal link/);
  });

  it('drops links to things it cannot see and says so, instead of leaving dangling ids', () => {
    expect(out.issues.find((i: any) => i.jira_issue_key === 'AUTH-3').decision_ids).toEqual([]);
    expect(out.issues.find((i: any) => i.jira_issue_key === 'AUTH-2').dependencies).toEqual(['AUTH-1']);
    expect(out.warnings.join('\n')).toMatch(/D-999/);
    expect(out.warnings.join('\n')).toMatch(/OTHER-9/);
    expect(out.warnings.join('\n')).toMatch(/GONE-1/);
    expect(rel('AUTH-1', 'AUTH-2', 'enables')?.verification_status).toBe('verified');
    expect(rel('AUTH-1', 'PR-42', 'implemented_in')).toBeTruthy();
    expect(out.pullRequests[0].jira_issue_keys).toEqual(['AUTH-1']);
  });

  it('falls back to decision-level links when a decision has no parsed requirements', () => {
    const bare = buildLineage({ decisions: [decision(1, 'approved', [])] as any, issueRecords: [record(issue('AUTH-1'), ['D-101'])] as any });
    expect(bare.relationships.map((r: any) => `${r.from_id}>${r.to_id}`)).toEqual(['D-101>AUTH-1']);
  });

  it('produces a snapshot that passes the schema and the integrity checks', () => {
    const snapshot = {
      project: { project_id: 'AUTH', key: 'AUTH', name: 'Auth', description: '', data_source: 'forge' },
      decisions,
      issues: out.issues,
      pull_requests: out.pullRequests,
      dependencies: out.dependencies,
      evidence: [
        ...decisionEvidence(decisions as any),
        ...out.evidence,
        { evidence_id: 'EV-PR-PR-42', source_type: 'bitbucket', source_id: 'PR-42', source_url: 'u', snippet: 's', line_reference: null, timestamp: '', confidence: 1 },
      ],
      relationships: out.relationships,
    };
    const parsed = ProjectSnapshotSchema.parse(snapshot);
    expect(validateSnapshotIntegrity(parsed)).toEqual([]);
  });
});

describe('decision service', () => {
  it('combines decisions, issues, evidence and warnings from both sources', async () => {
    const svc = createDecisionService({
      confluence: { load: async () => ({ decisions, warnings: ['page warning'] }) },
      jira: { getIssueRecords: async (k: string) => (k === 'AUTH' ? [record(issue('AUTH-1'), ['D-101'])] : []) },
    });
    const all = await svc.loadProject('AUTH');
    // No Bitbucket service was supplied, so the missing pull request evidence must be called out.
    expect(all.warnings).toEqual(['page warning', 'Bitbucket integration is not available; pull request evidence is unavailable.']);
    expect(all.evidence.map((e: any) => e.evidence_id)).toEqual(['EV-DEC-D-101@v1', 'EV-DEC-D-101@v2', 'EV-JIRA-AUTH-1']);
    expect((await svc.getRelationships('AUTH')).length).toBeGreaterThan(0);
    expect(await svc.getJiraIssues('NONE')).toEqual([]);
  });
});
