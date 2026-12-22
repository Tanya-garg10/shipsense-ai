// Bitbucket Cloud integration: pull requests, descriptions and diffs.
//
// Auth model: Forge external OAuth 2.0 provider `bitbucket` (see manifest.yml). Each user connects their own
// Bitbucket account, so ShipSense AI only sees repositories that user may read. `requestBitbucket` is not used:
// it is for apps installed in a Bitbucket workspace, not a Jira-hosted app.
//
// Anything that cannot be retrieved is reported as unavailable (empty diff + warning), never invented.

const MAX_PRS_PER_REPO = 25;
const MAX_DIFF_CHARS = 200_000;
const DIFF_CONCURRENCY = 5;
const ISSUE_KEY_RE = /\b[A-Z][A-Z0-9_]+-\d+\b/g;

export class BitbucketError extends Error {
  /**
   * @param {string} message
   * @param {'not_connected'|'not_configured'|'denied'|'failed'} code
   * @param {number} [status]
   */
  constructor(message, code, status) {
    super(message);
    this.name = 'BitbucketError';
    this.code = code;
    this.status = status;
  }
}

/** Jira issue keys in PR text (title, description, branch name). Order-preserving, de-duplicated. */
export function extractIssueKeys(...texts) {
  const keys = texts.flatMap((t) => String(t ?? '').toUpperCase().match(ISSUE_KEY_RE) ?? []);
  return [...new Set(keys)];
}

const STATUS = { OPEN: 'open', MERGED: 'merged', DECLINED: 'declined', SUPERSEDED: 'declined' };

export function mapPullRequest(raw, workspace, repo, diff) {
  const url = raw.links?.html?.href ?? `https://bitbucket.org/${workspace}/${repo}/pull-requests/${raw.id}`;
  return {
    pr_id: `PR-${repo}-${raw.id}`,
    repository: `${workspace}/${repo}`,
    title: raw.title ?? '',
    description: raw.description ?? '',
    url,
    jira_issue_keys: extractIssueKeys(raw.title, raw.description, raw.source?.branch?.name),
    diff_reference: `${url}/diff`,
    diff_content: diff,
    status: STATUS[raw.state] ?? 'open',
  };
}

/** EV-PR-<pr_id> evidence: the PR text a link or finding can cite. */
export function pullRequestEvidence(pullRequests) {
  return pullRequests.map((p) => ({
    evidence_id: `EV-PR-${p.pr_id}`,
    source_type: 'bitbucket',
    source_id: p.pr_id,
    source_url: p.url,
    snippet: [p.title, p.description].filter(Boolean).join('\n').slice(0, 2000),
    line_reference: null,
    timestamp: '',
    confidence: 1,
    origin: 'provider',
  }));
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

/**
 * @param {{provider: {hasCredentials: Function, requestCredentials: Function, fetch: Function, getAccount?: Function}, getSettings: () => Promise<any>}} deps
 * `provider` is `api.asUser().withProvider('bitbucket', 'bitbucket-api')`.
 */
export function createBitbucketService({ provider, getSettings }) {
  async function get(path) {
    const res = await provider.fetch(path, { headers: { Accept: 'application/json' } });
    if (res.status === 401 || res.status === 403) throw new BitbucketError('Bitbucket denied access to this repository for your account.', 'denied', res.status);
    if (res.status === 404) throw new BitbucketError('Bitbucket repository or pull request not found, or not visible to you.', 'failed', 404);
    if (!res.ok) throw new BitbucketError(`Bitbucket request failed with status ${res.status}.`, 'failed', res.status);
    return res;
  }

  return {
    async status() {
      const settings = await getSettings();
      const { workspace, repositories } = settings.bitbucket;
      const connected = await provider.hasCredentials();
      const account = connected && provider.getAccount ? await provider.getAccount() : undefined;
      return { connected, accountName: account?.displayName ?? null, configured: Boolean(workspace && repositories.length), workspace, repositories };
    },

    /** Starts the OAuth consent flow for the signed-in user. */
    async connect() {
      if (!(await provider.hasCredentials())) await provider.requestCredentials();
      return { connected: true };
    },

    /** @returns {Promise<{pullRequests: any[], warnings: string[]}>} */
    async getPullRequests() {
      const { workspace, repositories } = (await getSettings()).bitbucket;
      if (!workspace || !repositories.length) throw new BitbucketError('Bitbucket workspace and repositories are not configured in ShipSense AI settings.', 'not_configured');
      if (!(await provider.hasCredentials())) throw new BitbucketError('Connect your Bitbucket account to load pull requests.', 'not_connected');

      const warnings = [];
      const pullRequests = [];
      for (const repo of repositories) {
        let list;
        try {
          const res = await get(`/2.0/repositories/${encodeURIComponent(workspace)}/${encodeURIComponent(repo)}/pullrequests?state=OPEN&state=MERGED&state=DECLINED&sort=-updated_on&pagelen=${MAX_PRS_PER_REPO}`);
          list = (await res.json()).values ?? [];
        } catch (e) {
          if (!(e instanceof BitbucketError)) throw e;
          warnings.push(`${workspace}/${repo}: ${e.message}`);
          continue;
        }
        const mapped = await mapLimit(list, DIFF_CONCURRENCY, async (raw) => {
          try {
            const res = await get(`/2.0/repositories/${encodeURIComponent(workspace)}/${encodeURIComponent(repo)}/pullrequests/${raw.id}/diff`);
            let diff = await res.text();
            if (diff.length > MAX_DIFF_CHARS) {
              warnings.push(`${repo} #${raw.id}: diff truncated to ${MAX_DIFF_CHARS} characters.`);
              diff = diff.slice(0, MAX_DIFF_CHARS);
            }
            return mapPullRequest(raw, workspace, repo, diff);
          } catch (e) {
            if (!(e instanceof BitbucketError)) throw e;
            warnings.push(`${repo} #${raw.id}: diff unavailable (${e.message})`);
            return mapPullRequest(raw, workspace, repo, '');
          }
        });
        pullRequests.push(...mapped);
      }
      return { pullRequests, warnings: [...new Set(warnings)] };
    },
  };
}
