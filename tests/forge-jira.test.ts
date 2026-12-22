import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { adfToText, createJiraService, mapStatus } from '../src/forge/jira';
import { JiraIssueSchema, ProjectContextSchema } from '../src/types/schemas';

// Test double for the Forge `route` tag and `requestJira`. Responses are shaped like Jira Cloud REST v3.
const route = (s: TemplateStringsArray, ...v: unknown[]) => String.raw({ raw: s }, ...v);
const adf = (...paras: string[]) => ({ type: 'doc', content: paras.map((t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })) });
const rawIssue = (key: string, over: Record<string, unknown> = {}) => ({
  key,
  fields: {
    summary: `Summary ${key}`,
    description: adf('Implements D-101 for payments.'),
    status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
    issuelinks: [],
    ...over,
  },
});
const respond = (status: number, body: unknown = {}) => ({ ok: status < 300, status, json: async () => body });

const make = (handler: (url: string, opts?: any) => any) =>
  createJiraService({ requestJira: async (u: string, o?: any) => handler(String(u), o), route: route as any, siteUrl: 'https://acme.atlassian.net/' });

describe('jira helpers', () => {
  it('flattens ADF to text', () => {
    expect(adfToText(adf('One', 'Two')).trim()).toBe('One\nTwo');
    expect(adfToText(null)).toBe('');
  });
  it('maps status categories to the engine statuses', () => {
    expect(mapStatus({ name: 'To Do', statusCategory: { key: 'new' } })).toBe('To Do');
    expect(mapStatus({ name: 'Code Review', statusCategory: { key: 'indeterminate' } })).toBe('In Review');
    expect(mapStatus({ name: 'Done', statusCategory: { key: 'done' } })).toBe('Done');
  });
});

describe('jira service', () => {
  it('maps issues to the contract, with decision ids, upstream dependencies and browse URLs', async () => {
    const svc = make(() =>
      respond(200, {
        isLast: true,
        issues: [
          rawIssue('AUTH-101', {
            issuelinks: [
              { type: { name: 'Blocks' }, inwardIssue: { key: 'AUTH-100' } }, // AUTH-100 blocks AUTH-101
              { type: { name: 'Blocks' }, outwardIssue: { key: 'AUTH-102' } }, // AUTH-101 blocks AUTH-102 (not a dependency)
              { type: { name: 'Relates' }, inwardIssue: { key: 'AUTH-9' } },
            ],
          }),
        ],
      }),
    );
    const [issue] = await svc.getJiraIssues('auth');
    expect(JiraIssueSchema.parse(issue)).toEqual({
      jira_issue_key: 'AUTH-101',
      summary: 'Summary AUTH-101',
      description: 'Implements D-101 for payments.',
      status: 'In Progress',
      decision_ids: ['D-101'],
      dependencies: ['AUTH-100'],
      source_url: 'https://acme.atlassian.net/browse/AUTH-101',
    });
  });

  it('follows pagination tokens and sends a validated, quoted JQL', async () => {
    const bodies: any[] = [];
    const svc = make((_u, o) => {
      bodies.push(JSON.parse(o.body));
      return bodies.length === 1
        ? respond(200, { isLast: false, nextPageToken: 'T2', issues: [rawIssue('A-1')] })
        : respond(200, { isLast: true, issues: [rawIssue('A-2')] });
    });
    const issues = await svc.getJiraIssues('a1');
    expect(issues.map((i: any) => i.jira_issue_key)).toEqual(['A-1', 'A-2']);
    expect(bodies[0].jql).toBe('project = "A1" ORDER BY key ASC');
    expect(bodies[1].nextPageToken).toBe('T2');
  });

  it('rejects project keys that could inject JQL', async () => {
    const svc = make(() => respond(200, {}));
    await expect(svc.getJiraIssues('A" OR project = "B')).rejects.toThrow(/Invalid Jira project key/);
    await expect(svc.getProjectContext(undefined as any)).rejects.toThrow(/Invalid Jira project key/);
  });

  it('lists projects as forge data matching the contract', async () => {
    const svc = make(() => respond(200, { isLast: true, values: [{ key: 'AUTH', name: 'Auth', description: 'Auth work' }, { key: 'PAY', name: 'Pay' }] }));
    const projects = await svc.listProjects();
    expect(z.array(ProjectContextSchema).parse(projects)).toHaveLength(2);
    expect(projects[0]).toEqual({ project_id: 'AUTH', key: 'AUTH', name: 'Auth', description: 'Auth work', data_source: 'forge' });
    expect(projects[1].description).toBe('');
  });

  it('turns permission and not-found responses into clear errors', async () => {
    await expect(make(() => respond(403)).getJiraIssues('AUTH')).rejects.toThrow(/denied access/);
    await expect(make(() => respond(404)).getProjectContext('NOPE')).rejects.toThrow(/not found/);
    await expect(make(() => respond(500)).listProjects()).rejects.toThrow(/status 500/);
  });
});
