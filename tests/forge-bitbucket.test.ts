import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { BitbucketError, createBitbucketService, extractIssueKeys, mapPullRequest, pullRequestEvidence } from '../src/forge/bitbucket';
import { createDecisionService } from '../src/forge/decisionService';
import { createSettingsService, defaultSettings, validateSettings } from '../src/forge/settingsService';
import { parseDecisionContent } from '../src/forge/confluence';
import { runDriftDetection } from '../src/intelligence/drift-engine';
import { validateSnapshotIntegrity } from '../src/intelligence/integrity';
import { EvidenceSchema, ProjectSnapshotSchema, PullRequestSchema } from '../src/types/schemas';

const DIFF = `diff --git a/pay/auth.ts b/pay/auth.ts
--- a/pay/auth.ts
+++ b/pay/auth.ts
@@ -1,3 +1,4 @@
 import { call } from './http';
+const client = new AuthV1Client();
 export const x = 1;
`;
const rawPr = (id: number, over: Record<string, unknown> = {}) => ({
  id, title: `AUTH-101 Payment service authentication update`, description: 'Touches payments', state: 'MERGED',
  source: { branch: { name: 'feature/auth-101' } }, links: { html: { href: `https://bitbucket.org/acme/pay/pull-requests/${id}` } }, ...over,
});
const res = (status: number, body: unknown = {}, text = '') => ({ ok: status < 300, status, json: async () => body, text: async () => text });

function provider(opts: { connected?: boolean; routes?: Record<string, any> } = {}) {
  const calls: string[] = [];
  return {
    calls,
    hasCredentials: async () => opts.connected ?? true,
    requestCredentials: async () => true,
    getAccount: async () => ({ displayName: 'dev@acme.com' }),
    fetch: async (path: string) => {
      calls.push(path);
      const hit = Object.entries(opts.routes ?? {}).find(([k]) => path.includes(k));
      return hit ? hit[1] : res(404);
    },
  };
}
const settingsWith = (workspace = 'acme', repositories = ['pay']) => async () => ({ bitbucket: { workspace, repositories } });

describe('bitbucket mapping', () => {
  it('extracts upper-cased, de-duplicated issue keys from PR text and branch', () => {
    expect(extractIssueKeys('auth-101 fix', 'also AUTH-101 and PAY-7', 'feature/auth-101')).toEqual(['AUTH-101', 'PAY-7']);
    expect(extractIssueKeys('no keys here', null)).toEqual([]);
  });
  it('maps a PR to the contract and builds evidence', () => {
    const pr = mapPullRequest(rawPr(42), 'acme', 'pay', DIFF);
    expect(PullRequestSchema.parse(pr)).toMatchObject({ pr_id: 'PR-pay-42', repository: 'acme/pay', status: 'merged', jira_issue_keys: ['AUTH-101'], diff_reference: 'https://bitbucket.org/acme/pay/pull-requests/42/diff' });
    expect(z.array(EvidenceSchema).parse(pullRequestEvidence([pr]))[0].evidence_id).toBe('EV-PR-PR-pay-42');
    expect(mapPullRequest(rawPr(1, { state: 'SUPERSEDED' }), 'acme', 'pay', '').status).toBe('declined');
  });
});

describe('bitbucket service', () => {
  const routes = { '/pullrequests?': res(200, { values: [rawPr(42), rawPr(43)] }), '/pullrequests/42/diff': res(200, {}, DIFF), '/pullrequests/43/diff': res(403) };

  it('loads PRs with diffs and reports unreadable diffs as unavailable, not empty-success', async () => {
    const p = provider({ routes });
    const { pullRequests, warnings } = await createBitbucketService({ provider: p, getSettings: settingsWith() }).getPullRequests();
    expect(pullRequests.map((x: any) => [x.pr_id, x.diff_content.length > 0])).toEqual([['PR-pay-42', true], ['PR-pay-43', false]]);
    expect(warnings.join(' ')).toMatch(/pay #43: diff unavailable/);
    expect(p.calls[0]).toContain('/2.0/repositories/acme/pay/pullrequests?state=OPEN&state=MERGED&state=DECLINED');
  });

  it('refuses to guess when not configured or not connected', async () => {
    await expect(createBitbucketService({ provider: provider(), getSettings: settingsWith('', []) }).getPullRequests()).rejects.toMatchObject({ code: 'not_configured' });
    await expect(createBitbucketService({ provider: provider({ connected: false }), getSettings: settingsWith() }).getPullRequests()).rejects.toMatchObject({ code: 'not_connected' });
  });

  it('keeps going when one repository is denied', async () => {
    const p = provider({ routes: { '/pay/pullrequests?': res(403), '/web/pullrequests?': res(200, { values: [] }) } });
    const out = await createBitbucketService({ provider: p, getSettings: settingsWith('acme', ['pay', 'web']) }).getPullRequests();
    expect(out.pullRequests).toEqual([]);
    expect(out.warnings[0]).toMatch(/acme\/pay: Bitbucket denied access/);
  });

  it('reports connection status', async () => {
    expect(await createBitbucketService({ provider: provider(), getSettings: settingsWith() }).status()).toEqual({ connected: true, accountName: 'dev@acme.com', configured: true, workspace: 'acme', repositories: ['pay'] });
  });
});

describe('settings', () => {
  it('validates untrusted input', () => {
    expect(validateSettings({ bitbucket: { workspace: ' acme ', repositories: ['pay', 'pay', 'web.api'] } })).toEqual({ bitbucket: { workspace: 'acme', repositories: ['pay', 'web.api'] } });
    expect(() => validateSettings({ bitbucket: { workspace: 'a/../b', repositories: [] } })).toThrow(/Invalid Bitbucket workspace/);
    expect(() => validateSettings({ bitbucket: { workspace: 'acme', repositories: ['x?y'] } })).toThrow(/Invalid repository/);
    expect(() => validateSettings({ bitbucket: { workspace: 'acme', repositories: ['1', '2', '3', '4', '5', '6'] } })).toThrow(/At most 5/);
    expect(() => validateSettings({ bitbucket: { workspace: '', repositories: ['pay'] } })).toThrow(/workspace is required/);
  });
  it('lets only admins save, and falls back to defaults on corrupt storage', async () => {
    const store: Record<string, any> = {};
    const kvs = { get: async (k: string) => store[k], set: async (k: string, v: any) => void (store[k] = v) };
    await expect(createSettingsService({ kvs, isAdmin: async () => false }).save({ bitbucket: { workspace: 'acme', repositories: [] } })).rejects.toMatchObject({ status: 403 });
    expect(store).toEqual({});
    const admin = createSettingsService({ kvs, isAdmin: async () => true });
    await admin.save({ bitbucket: { workspace: 'acme', repositories: ['pay'] } });
    expect((await admin.get()).bitbucket.repositories).toEqual(['pay']);
    Object.keys(store).forEach((k) => (store[k] = { bitbucket: { workspace: '../x', repositories: [] } }));
    expect(await admin.get()).toEqual(defaultSettings());
  });
});

describe('decision service with Bitbucket', () => {
  const decisions = [parseDecisionContent('D-101: Payment auth', 'All payment services must use Auth V2.\nR1: Use Auth V2 | require: AuthV2 | forbid: AuthV1')!].map((p) => ({
    decision_id: p.decision_id, version_id: 'D-101@v1', title: p.title, statement: p.statement, status: 'approved', version: 1, source_page_id: '9001',
    source_url: 'https://acme.atlassian.net/wiki/pages/viewpage.action?pageId=9001&pageVersion=1', updated_at: '2026-01-01T00:00:00Z', previous_version_id: null, requirements: p.requirements,
  }));
  const issue = { jira_issue_key: 'AUTH-101', summary: 'Migrate payment authentication to Auth V2', description: 'Per D-101', status: 'Done', decision_ids: ['D-101'], dependencies: [], source_url: 'https://acme.atlassian.net/browse/AUTH-101' };
  const confluence = { load: async () => ({ decisions, warnings: [] }) };
  const jira = { getIssueRecords: async () => [{ issue, explicitDecisionIds: ['D-101'], updatedAt: '2026-03-01T00:00:00Z' }] };

  it('DEMO SCENARIO: a merged PR still using Auth V1 is flagged by the drift engine, with cited evidence', async () => {
    const bitbucket = createBitbucketService({ provider: provider({ routes: { '/pullrequests?': res(200, { values: [rawPr(42)] }), '/pullrequests/42/diff': res(200, {}, DIFF) } }), getSettings: settingsWith() });
    const all = await createDecisionService({ jira, confluence, bitbucket }).loadProject('AUTH');
    const snapshot = ProjectSnapshotSchema.parse({
      project: { project_id: 'AUTH', key: 'AUTH', name: 'Auth', description: '', data_source: 'forge' },
      decisions: all.decisions, issues: all.issues, pull_requests: all.pullRequests, dependencies: all.dependencies, evidence: all.evidence, relationships: all.relationships,
    });
    expect(validateSnapshotIntegrity(snapshot)).toEqual([]);
    const { findings } = runDriftDetection(snapshot);
    const f = findings.find((x) => x.pr_id === 'PR-pay-42')!;
    expect(f.classification).toBe('confirmed_mismatch');
    expect(f.verification_status).toBe('rule_verified');
    expect(f.evidence_ids).toEqual(expect.arrayContaining(['EV-DEC-D-101@v1', 'EV-JIRA-AUTH-101', 'EV-PR-PR-pay-42']));
  });

  it('falls back to a visible warning (not a failure) when Bitbucket is not connected', async () => {
    const bitbucket = createBitbucketService({ provider: provider({ connected: false }), getSettings: settingsWith() });
    const all = await createDecisionService({ jira, confluence, bitbucket }).loadProject('AUTH');
    expect(all.pullRequests).toEqual([]);
    expect(all.issues).toHaveLength(1);
    expect(all.warnings.join(' ')).toMatch(/Pull request evidence unavailable: Connect your Bitbucket account/);
  });

  it('does not hide unexpected errors', async () => {
    const bitbucket = { getPullRequests: async () => { throw new TypeError('boom'); } };
    await expect(createDecisionService({ jira, confluence, bitbucket }).loadProject('AUTH')).rejects.toThrow('boom');
    expect(new BitbucketError('x', 'failed')).toBeInstanceOf(Error);
  });
});
