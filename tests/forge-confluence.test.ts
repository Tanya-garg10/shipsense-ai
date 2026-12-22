import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { approvedVersion, createConfluenceService, decisionEvidence, parseDecisionContent, parseRequirementLine, storageToText, versionStatus } from '../src/forge/confluence';
import { activeVersion, pendingVersion } from '../src/intelligence/graph-utils';
import { EngineeringDecisionSchema, EvidenceSchema } from '../src/types/schemas';

const route = (s: TemplateStringsArray, ...v: unknown[]) => String.raw({ raw: s }, ...v);
const respond = (status: number, body: unknown = {}) => ({ ok: status < 300, status, json: async () => body });

const v1 = `<p>All payment services must use Auth V2.</p><p>R1: Use Authentication Service V2 | require: AuthV2, auth_v2 | forbid: AuthV1</p><p>R2: Send x-service-token &amp; nothing else</p>`;
const v2 = `<p>All payment services must use Auth V3.</p><p>R1: Use Authentication Service V3 | require: AuthV3 | forbid: AuthV2</p>`;

function fakeConfluence(opts: { labels?: string[]; title?: string; status?: number } = {}) {
  const calls: string[] = [];
  const page = { id: '9001', title: opts.title ?? 'D-101: Payment auth', version: { number: 2 }, metadata: { labels: { results: (opts.labels ?? ['engineering-decision', 'approved-v1']).map((name) => ({ name })) } } };
  const svc = createConfluenceService({
    requestConfluence: async (u: any) => {
      const url = String(u);
      calls.push(url);
      if (opts.status) return respond(opts.status);
      if (url.includes('/content/search')) return respond(200, { results: [page], _links: {} });
      const historical = url.includes('version=1');
      return respond(200, { title: page.title, body: { storage: { value: historical ? v1 : v2 } }, version: { when: historical ? '2026-01-01T00:00:00Z' : '2026-02-01T00:00:00Z' } });
    },
    route: route as any,
    siteUrl: 'https://acme.atlassian.net/',
  });
  return { svc, calls };
}

describe('confluence parsing', () => {
  it('converts storage XHTML to text and decodes entities', () => {
    expect(storageToText('<p>A &amp; B</p><ul><li>x</li><li>y&nbsp;z</li></ul>')).toBe('A & B\nx\ny z');
  });
  it('parses requirement lines with escaped literal patterns', () => {
    const r = parseRequirementLine('R2: Use token | require: x-service-token, a.b | forbid: legacy', '101')!;
    expect(r).toEqual({ requirement_id: 'R-101-2', text: 'Use token', required_patterns: ['x-service-token', 'a\\.b'], forbidden_patterns: ['legacy'] });
    expect(parseRequirementLine('Just prose', '101')).toBeNull();
  });
  it('requires a decision key in the title and reports duplicate requirements', () => {
    expect(parseDecisionContent('Random page', 'x')).toBeNull();
    const d = parseDecisionContent('d-7 - Title', 'Statement.\nR1: one\nR1: again')!;
    expect(d).toMatchObject({ decision_id: 'D-7', title: 'Title', statement: 'Statement.' });
    expect(d.requirements).toHaveLength(1);
    expect(d.warnings[0]).toMatch(/duplicate/);
  });
  it('derives version status from the approved-v label', () => {
    expect(approvedVersion(['x', 'approved-v1', 'approved-v3'])).toBe(3);
    expect([1, 2, 3].map((n) => versionStatus(n, 2))).toEqual(['superseded', 'approved', 'proposed']);
    expect(versionStatus(1, null)).toBe('draft');
  });
});

describe('confluence service', () => {
  it('returns every version in the contract shape, with the edit after approval pending', async () => {
    const { svc, calls } = fakeConfluence();
    const decisions = await svc.getDecisions();
    z.array(EngineeringDecisionSchema).parse(decisions);
    expect(decisions.map((d: any) => [d.version_id, d.status, d.previous_version_id])).toEqual([
      ['D-101@v1', 'approved', null],
      ['D-101@v2', 'proposed', 'D-101@v1'],
    ]);
    expect(decisions[0].source_url).toBe('https://acme.atlassian.net/wiki/pages/viewpage.action?pageId=9001&pageVersion=1');
    expect(decisions[0].requirements.map((r: any) => r.requirement_id)).toEqual(['R-101-1', 'R-101-2']);
    expect(decisions[0].requirements[1].text).toBe('Send x-service-token & nothing else');
    expect(calls.some((c) => c.includes('status=historical&version=1'))).toBe(true);
    // The existing engines pick the right baseline and pending version from this data.
    expect(activeVersion(decisions as any).version).toBe(1);
    expect(pendingVersion(decisions as any)?.version).toBe(2);
  });

  it('builds contract-valid decision evidence', async () => {
    const decisions = await fakeConfluence().svc.getDecisions();
    const ev = decisionEvidence(decisions as any);
    z.array(EvidenceSchema).parse(ev);
    expect(ev[0].evidence_id).toBe('EV-DEC-D-101@v1');
  });

  it('warns instead of guessing when approval label or decision key is missing', async () => {
    const noLabel = await fakeConfluence({ labels: ['engineering-decision'] }).svc.load();
    expect(noLabel.decisions.every((d: any) => d.status === 'draft')).toBe(true);
    expect(noLabel.warnings.join(' ')).toMatch(/no approved-v<N> label/);
    const badTitle = await fakeConfluence({ title: 'Meeting notes' }).svc.load();
    expect(badTitle.decisions).toHaveLength(0);
    expect(badTitle.warnings.join(' ')).toMatch(/does not start with a decision key/);
  });

  it('filters by decision id and maps API failures to clear errors', async () => {
    expect(await fakeConfluence().svc.getDecisionVersions('d-101')).toHaveLength(2);
    expect(await fakeConfluence().svc.getDecisionVersions('D-999')).toHaveLength(0);
    await expect(fakeConfluence({ status: 403 }).svc.getDecisions()).rejects.toThrow(/denied access/);
    await expect(fakeConfluence({ status: 500 }).svc.getDecisions()).rejects.toThrow(/status 500/);
  });
});
