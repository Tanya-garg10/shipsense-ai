// Jira integration. Runs in the Forge backend only. Reads data as the signed-in user (asUser),
// so Jira permissions are respected. Nothing here returns simulated data.

const PROJECT_KEY = /^[A-Za-z][A-Za-z0-9_]{1,49}$/;
const DECISION_KEY = /\bD-\d+\b/g;
const MAX_ISSUES = 500;
const PAGE_SIZE = 100;

export class JiraError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'JiraError';
    this.status = status;
  }
}

/** Flatten an Atlassian Document Format node (or plain string) to text. */
export function adfToText(node) {
  if (node == null) return '';
  if (typeof node === 'string') return node;
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'hardBreak') return '\n';
  const inner = Array.isArray(node.content) ? node.content.map(adfToText) : [];
  const block = ['paragraph', 'heading', 'listItem', 'codeBlock', 'blockquote'].includes(node.type);
  return block ? `${inner.join('')}\n` : inner.join('');
}

/** Map a Jira status onto the four statuses the engines understand. */
export function mapStatus(status) {
  const category = status?.statusCategory?.key;
  if (category === 'done') return 'Done';
  if (category === 'new') return 'To Do';
  return /review/i.test(status?.name ?? '') ? 'In Review' : 'In Progress';
}

/** Keys of decisions explicitly mentioned (e.g. "D-101") in the issue text. */
export function extractDecisionIds(text) {
  return [...new Set(text.match(DECISION_KEY) ?? [])];
}

/** Upstream prerequisites: issues that "block" this one. */
export function extractDependencies(issuelinks) {
  const keys = (issuelinks ?? [])
    .filter((l) => l.type?.name === 'Blocks' && l.inwardIssue?.key)
    .map((l) => l.inwardIssue.key);
  return [...new Set(keys)];
}

/** Decision keys set deliberately via a Jira label decision-D-101 (an explicit link, unlike a text mention). */
export function explicitDecisionIds(labels) {
  const ids = (labels ?? []).map((l) => /^decision-(D-\d+)$/i.exec(l)?.[1]).filter(Boolean).map((k) => k.toUpperCase());
  return [...new Set(ids)];
}

export function mapIssue(raw, siteUrl) {
  const f = raw.fields ?? {};
  const description = adfToText(f.description).trim();
  return {
    jira_issue_key: raw.key,
    summary: f.summary ?? '',
    description,
    status: mapStatus(f.status),
    decision_ids: [...new Set([...explicitDecisionIds(f.labels), ...extractDecisionIds(`${f.summary ?? ''}\n${description}`)])],
    dependencies: extractDependencies(f.issuelinks),
    source_url: `${siteUrl}/browse/${raw.key}`,
  };
}

export function mapProject(raw, siteUrl) {
  return {
    project_id: raw.key,
    key: raw.key,
    name: raw.name ?? raw.key,
    description: typeof raw.description === 'string' ? raw.description : '',
    data_source: 'forge',
    _url: `${siteUrl}/browse/${raw.key}`,
  };
}

/**
 * @param {{requestJira: Function, route: Function, siteUrl: string}} deps
 * `requestJira` is `api.asUser().requestJira`, `route` is the Forge `route` template tag.
 */
export function createJiraService({ requestJira, route, siteUrl }) {
  const base = String(siteUrl ?? '').replace(/\/$/, '');

  async function call(routeValue, options) {
    const res = await requestJira(routeValue, { headers: { Accept: 'application/json' }, ...options });
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        throw new JiraError('Jira denied access. Check that the app is installed and you have permission to view this project.', res.status);
      }
      if (res.status === 404) throw new JiraError('Jira project not found or not visible to you.', 404);
      throw new JiraError(`Jira request failed with status ${res.status}.`, res.status);
    }
    return res.json();
  }

  function assertProjectKey(key) {
    if (typeof key !== 'string' || !PROJECT_KEY.test(key)) throw new JiraError('Invalid Jira project key.', 400);
    return key.toUpperCase();
  }

  return {
    async listProjects() {
      const out = [];
      let startAt = 0;
      for (; ;) {
        const data = await call(route`/rest/api/3/project/search?startAt=${startAt}&maxResults=50&expand=description`);
        out.push(...data.values.map((p) => mapProject(p, base)));
        if (data.isLast || data.values.length === 0) break;
        startAt += data.values.length;
      }
      return out.map(({ _url, ...p }) => p);
    },

    async getProjectContext(projectKey) {
      const key = assertProjectKey(projectKey);
      const data = await call(route`/rest/api/3/project/${key}`);
      const { _url, ...project } = mapProject(data, base);
      return project;
    },

    async getJiraIssues(projectKey) {
      return (await this.getIssueRecords(projectKey)).map((r) => r.issue);
    },

    /** Issues plus the facts the lineage builder needs: which decision links are explicit, and when each changed. */
    async getIssueRecords(projectKey) {
      const key = assertProjectKey(projectKey);
      const records = [];
      let nextPageToken;
      do {
        const body = {
          jql: `project = "${key}" ORDER BY key ASC`,
          fields: ['summary', 'description', 'status', 'issuelinks', 'labels', 'updated'],
          maxResults: PAGE_SIZE,
          ...(nextPageToken ? { nextPageToken } : {}),
        };
        const data = await call(route`/rest/api/3/search/jql`, {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        records.push(
          ...data.issues.map((i) => ({
            issue: mapIssue(i, base),
            explicitDecisionIds: explicitDecisionIds(i.fields?.labels),
            updatedAt: i.fields?.updated ?? '',
          })),
        );
        nextPageToken = data.isLast ? undefined : data.nextPageToken;
      } while (nextPageToken && records.length < MAX_ISSUES);
      return records.slice(0, MAX_ISSUES);
    },
  };
}
