import { describe, expect, it } from 'vitest';
import { createReviewService, validateReviewInput } from '../src/forge/reviewService';

// In-memory stand-in for Forge KVS with the same query shape (where/limit/cursor/getMany).
function fakeKvs(pageSize = 100) {
  const store = new Map<string, any>();
  return {
    store,
    set: async (k: string, v: any) => void store.set(k, v),
    query: () => {
      let prefix = '';
      let start = 0;
      const q: any = {
        where: (_: string, c: { prefix: string }) => ((prefix = c.prefix), q),
        limit: () => q,
        cursor: (c: string) => ((start = Number(c)), q),
        getMany: async () => {
          const all = [...store.entries()].filter(([k]) => k.startsWith(prefix)).map(([key, value]) => ({ key, value }));
          const results = all.slice(start, start + pageSize);
          return { results, nextCursor: start + pageSize < all.length ? String(start + pageSize) : undefined };
        },
      };
      return q;
    },
  };
}
const beginsWith = (prefix: string) => ({ prefix });
const make = (kvs = fakeKvs(), accountId: string | null = 'acc-1') =>
  ({ kvs, svc: createReviewService({ kvs, beginsWith, getAccountId: () => accountId ?? undefined, now: () => '2026-12-18T10:00:00.000Z' }) });
const input = { findingId: 'DF-D-101@v1-AUTH-101-PR-pay-42', status: 'dismissed', note: 'Legacy shim, tracked in AUTH-150', fingerprint: 'confirmed_mismatch|D-101@v1|EV-1' };

describe('review validation', () => {
  it('rejects bad input', () => {
    expect(() => validateReviewInput({ ...input, status: 'maybe' })).toThrow(/Status must be one of/);
    expect(() => validateReviewInput({ ...input, findingId: '' })).toThrow(/Invalid finding id/);
    expect(() => validateReviewInput({ ...input, note: 'x'.repeat(1001) })).toThrow(/at most 1000/);
    expect(validateReviewInput({ ...input, note: '  ok  ' }).note).toBe('ok');
  });
});

describe('review service', () => {
  it('stores reviewer and time from the server context, ignoring any client-supplied identity', async () => {
    const { svc } = make();
    const saved = await svc.save('auth', { ...input, reviewed_by: 'attacker', reviewed_at: '1999' });
    expect(saved).toEqual({ finding_id: input.findingId, status: 'dismissed', note: input.note, fingerprint: input.fingerprint, reviewed_by: 'acc-1', reviewed_at: '2026-12-18T10:00:00.000Z' });
  });

  it('upserts one review per finding and lists them per project', async () => {
    const { svc, kvs } = make();
    await svc.save('AUTH', input);
    await svc.save('AUTH', { ...input, status: 'verified' });
    await svc.save('AUTH', { ...input, findingId: 'other' });
    await svc.save('PAY', input);
    expect(kvs.store.size).toBe(3);
    const list = await svc.list('AUTH');
    expect(list).toHaveLength(2);
    expect(list.find((r: any) => r.finding_id === input.findingId).status).toBe('verified');
  });

  it('keys are safe characters only, even for ids containing @ or spaces', async () => {
    const { svc, kvs } = make();
    await svc.save('AUTH', { ...input, findingId: 'weird id/with@chars' });
    expect([...kvs.store.keys()][0]).toMatch(/^review:AUTH:[0-9a-f]{64}$/);
  });

  it('pages through results', async () => {
    const { svc } = make(fakeKvs(2));
    for (let i = 0; i < 5; i++) await svc.save('AUTH', { ...input, findingId: `f${i}` });
    expect(await svc.list('AUTH')).toHaveLength(5);
  });

  it('rejects invalid project keys and unauthenticated saves', async () => {
    await expect(make().svc.list('A" OR 1')).rejects.toThrow(/Invalid Jira project key/);
    await expect(make(fakeKvs(), null).svc.save('AUTH', input)).rejects.toMatchObject({ status: 401 });
  });
});
