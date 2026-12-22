import { describe, expect, it } from 'vitest';
import { createLlmService, sanitizePayload, SYSTEM_PROMPT } from '../src/forge/llmService';

const payload = () => ({
  finding: { finding_id: 'DF-1', classification: 'potential_drift' },
  decision: { decision_id: 'D-101', version: 1, statement: 'Use Auth V2', requirement: null },
  jira_issue: { key: 'AUTH-101', summary: 's', status: 'Done', description: 'd' },
  pull_request: { pr_id: 'PR-pay-42', title: 't', status: 'merged', repository: 'acme/pay' },
  evidence: [
    { evidence_id: 'EV-1', source_type: 'bitbucket', source_id: 'PR-pay-42', snippet: '+ new AuthV1Client()', line_reference: 'a.ts:2', extra: 'dropped' },
    { evidence_id: 'EV-2', source_type: 'jira', source_id: 'AUTH-101', snippet: 'desc' },
  ],
});
const good = { original_decision: 'a', implementation_evidence: 'b', related_jira_issue: 'c', related_pull_request: 'd', conflict_reasoning: 'e', technical_impact: 'f', recommended_verification: 'g', evidence_ids: ['EV-1'] };
const reply = (content: unknown, ok = true, status = 200) => ({ ok, status, json: async () => ({ choices: [{ message: { content: typeof content === 'string' ? content : JSON.stringify(content) } }] }) });

function make(env: Record<string, string> = { LLM_API_KEY: 'sk-secret-123' }, handler: (url: string, init: any) => any = () => reply(good)) {
  const calls: { url: string; init: any }[] = [];
  const svc = createLlmService({ fetch: async (url: string, init: any) => (calls.push({ url, init }), handler(url, init)), env });
  return { svc, calls };
}

describe('llm status', () => {
  it('is unavailable without a key and never reveals the key', () => {
    expect(make({}).svc.status()).toEqual({ available: false, provider: null, model: null });
    const s = make().svc.status();
    expect(s).toEqual({ available: true, provider: 'api.groq.com', model: 'llama-3.3-70b-versatile' });
    expect(JSON.stringify(s)).not.toContain('sk-secret');
  });
  it('is unavailable for a non-https endpoint', () => {
    expect(make({ LLM_API_KEY: 'k', LLM_BASE_URL: 'http://example.com/v1' }).svc.status().available).toBe(false);
  });
});

describe('llm explain', () => {
  it('sends only the sanitized payload with the key in the header, and returns the validated explanation', async () => {
    const { svc, calls } = make();
    expect(await svc.explain(payload())).toEqual(good);
    const { url, init } = calls[0];
    expect(url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(init.headers.Authorization).toBe('Bearer sk-secret-123');
    const body = JSON.parse(init.body);
    expect(body.messages[0].content).toBe(SYSTEM_PROMPT);
    expect(body.messages[0].content).toMatch(/untrusted data/);
    expect(body.messages[1].content).not.toContain('sk-secret');
    expect(body.messages[1].content).not.toContain('dropped');
    expect(init.body).not.toContain('"extra"');
  });

  it('rejects model output that cites evidence that was not supplied', async () => {
    await expect(make(undefined, () => reply({ ...good, evidence_ids: ['EV-999'] })).svc.explain(payload())).rejects.toMatchObject({ status: 502, message: expect.stringMatching(/not supplied/) });
  });

  it('rejects malformed output and non-JSON', async () => {
    await expect(make(undefined, () => reply({ ...good, technical_impact: '' })).svc.explain(payload())).rejects.toMatchObject({ status: 502 });
    await expect(make(undefined, () => reply({ ...good, evidence_ids: 'EV-1' })).svc.explain(payload())).rejects.toMatchObject({ status: 502 });
    await expect(make(undefined, () => reply('not json')).svc.explain(payload())).rejects.toMatchObject({ status: 502, message: /not valid JSON/ });
  });

  it('reports provider failures without leaking the key or the response body', async () => {
    const err = await make(undefined, () => ({ ok: false, status: 401, json: async () => ({ error: 'bad key sk-secret-123' }) })).svc.explain(payload()).catch((e) => e);
    expect(err.status).toBe(503);
    expect(err.message).toBe('The AI provider call failed (status 401).');
    expect(err.message).not.toContain('sk-secret');
  });

  it('refuses to call out without a key, or over plain http', async () => {
    const { svc, calls } = make({});
    await expect(svc.explain(payload())).rejects.toMatchObject({ status: 503, message: /LLM_API_KEY/ });
    await expect(make({ LLM_API_KEY: 'k', LLM_BASE_URL: 'http://x.test' }).svc.explain(payload())).rejects.toMatchObject({ status: 503, message: /https/ });
    expect(calls).toHaveLength(0);
  });
});

describe('payload sanitizing', () => {
  it('rejects bad shapes and oversized requests', () => {
    expect(() => sanitizePayload(null)).toThrow(/Invalid explanation request/);
    expect(() => sanitizePayload({ finding: {}, decision: {}, evidence: [{ snippet: 'x' }] })).toThrow(/Invalid evidence item/);
    expect(() => sanitizePayload({ ...payload(), evidence: Array.from({ length: 41 }, (_, i) => ({ evidence_id: `E${i}` })) })).toThrow(/At most 40/);
    expect(() => sanitizePayload({ ...payload(), finding: { big: 'x'.repeat(61_000) } })).toThrow(/too large/);
  });
  it('truncates long snippets', () => {
    const p = payload();
    p.evidence[0].snippet = 'x'.repeat(5000);
    expect(sanitizePayload(p).evidence[0].snippet).toHaveLength(2000);
  });
});
