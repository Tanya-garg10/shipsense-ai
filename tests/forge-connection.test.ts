import { describe, expect, it } from 'vitest';
import { createConnectionService } from '../src/forge/connectionService';

const route = (s: TemplateStringsArray, ...v: unknown[]) => String.raw({ raw: s }, ...v);
const res = (status: number, body: unknown = {}) => ({ ok: status < 300, status, json: async () => body });
const bb = { status: async () => ({ connected: true, configured: true, accountName: 'dev@acme.com', workspace: 'acme', repositories: ['pay'] }) };

const make = (over: Record<string, any> = {}) =>
  createConnectionService({
    requestJira: async () => res(200, { displayName: 'Ada' }),
    requestConfluence: async () => res(200),
    route: route as any,
    bitbucket: bb,
    isAdmin: async () => true,
    ...over,
  });

describe('connection status', () => {
  it('reports each integration from a real request', async () => {
    expect(await make().getStatus()).toEqual({
      jira: { ok: true, message: 'Connected as Ada.' },
      confluence: { ok: true, message: 'Connected. Confluence pages are readable.' },
      bitbucket: { connected: true, configured: true, accountName: 'dev@acme.com', workspace: 'acme', repositories: ['pay'], message: 'Connected as dev@acme.com.' },
      isAdmin: true,
    });
  });

  it('reports denied and failing integrations without throwing', async () => {
    const s = await make({
      requestJira: async () => res(403),
      requestConfluence: async () => { throw new Error('network down'); },
      bitbucket: { status: async () => { throw new Error('provider misconfigured'); } },
      isAdmin: async () => { throw new Error('x'); },
    }).getStatus();
    expect(s.jira).toEqual({ ok: false, message: expect.stringMatching(/Access denied \(403\)/) });
    expect(s.confluence.message).toBe('Request failed: network down');
    expect(s.bitbucket).toMatchObject({ connected: false, message: 'Could not check Bitbucket: provider misconfigured' });
    expect(s.isAdmin).toBe(false);
  });

  it('distinguishes unconfigured from unconnected Bitbucket', async () => {
    const unconf = await make({ bitbucket: { status: async () => ({ connected: false, configured: false, accountName: null, workspace: '', repositories: [] }) } }).getStatus();
    expect(unconf.bitbucket.message).toBe('Workspace and repositories are not set.');
    const unconn = await make({ bitbucket: { status: async () => ({ connected: false, configured: true, accountName: null, workspace: 'acme', repositories: ['pay'] }) } }).getStatus();
    expect(unconn.bitbucket.message).toMatch(/Not connected/);
  });
});
