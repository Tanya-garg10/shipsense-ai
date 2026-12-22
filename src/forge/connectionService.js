// Reports which integrations actually work for the signed-in user, by making one small real request to each.
// It never throws: a failed check is reported as a failed check, with the reason, so the Settings screen is honest.

async function probe(request, routeValue, okMessage) {
  try {
    const res = await request(routeValue, { headers: { Accept: 'application/json' } });
    if (res.ok) return { ok: true, message: typeof okMessage === 'function' ? okMessage(await res.json().catch(() => ({}))) : okMessage };
    if (res.status === 401 || res.status === 403) return { ok: false, message: `Access denied (${res.status}). The app is not installed or you lack permission.` };
    return { ok: false, message: `Request failed with status ${res.status}.` };
  } catch (e) {
    return { ok: false, message: `Request failed: ${e instanceof Error ? e.message : 'unknown error'}` };
  }
}

/**
 * @param {{requestJira: Function, requestConfluence: Function, route: Function, bitbucket: {status: Function}, isAdmin: () => Promise<boolean>}} deps
 */
export function createConnectionService({ requestJira, requestConfluence, route, bitbucket, isAdmin }) {
  return {
    async getStatus() {
      const [jira, confluence, bb, admin] = await Promise.all([
        probe(requestJira, route`/rest/api/3/myself`, (u) => `Connected${u.displayName ? ` as ${u.displayName}` : ''}.`),
        probe(requestConfluence, route`/wiki/rest/api/content/search?cql=type=page&limit=1`, 'Connected. Confluence pages are readable.'),
        bitbucket
          .status()
          .then((s) => ({
            connected: s.connected,
            configured: s.configured,
            accountName: s.accountName,
            workspace: s.workspace,
            repositories: s.repositories,
            message: !s.configured ? 'Workspace and repositories are not set.' : s.connected ? `Connected${s.accountName ? ` as ${s.accountName}` : ''}.` : 'Not connected. Connect your Bitbucket account.',
          }))
          .catch((e) => ({ connected: false, configured: false, accountName: null, workspace: '', repositories: [], message: `Could not check Bitbucket: ${e instanceof Error ? e.message : 'unknown error'}` })),
        isAdmin().catch(() => false),
      ]);
      return { jira, confluence, bitbucket: bb, isAdmin: admin };
    },
  };
}
