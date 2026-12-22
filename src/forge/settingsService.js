// App-wide integration settings, stored in Forge KVS. Holds no secrets (OAuth secrets live in Forge providers).
// Anyone can read the settings; only Jira administrators can change them.

const KEY = 'shipsense.settings';
const WORKSPACE_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const REPO_RE = /^[a-z0-9][a-z0-9._-]{0,127}$/i;
export const MAX_REPOSITORIES = 5;

export class SettingsError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'SettingsError';
    this.status = status;
  }
}

export const defaultSettings = () => ({ bitbucket: { workspace: '', repositories: [] } });

/** Validates untrusted input and returns normalized settings. Throws SettingsError on bad input. */
export function validateSettings(input) {
  const bb = input?.bitbucket;
  const workspace = String(bb?.workspace ?? '').trim();
  const repositories = [...new Set((Array.isArray(bb?.repositories) ? bb.repositories : []).map((r) => String(r).trim()).filter(Boolean))];
  if (workspace && !WORKSPACE_RE.test(workspace)) throw new SettingsError('Invalid Bitbucket workspace slug.', 400);
  if (repositories.length > MAX_REPOSITORIES) throw new SettingsError(`At most ${MAX_REPOSITORIES} repositories are supported.`, 400);
  for (const r of repositories) if (!REPO_RE.test(r)) throw new SettingsError(`Invalid repository slug "${r}".`, 400);
  if (repositories.length && !workspace) throw new SettingsError('A Bitbucket workspace is required when repositories are set.', 400);
  return { bitbucket: { workspace, repositories } };
}

/**
 * @param {{kvs: {get: Function, set: Function}, isAdmin: () => Promise<boolean>}} deps
 */
export function createSettingsService({ kvs, isAdmin }) {
  return {
    async get() {
      const stored = await kvs.get(KEY);
      try {
        return validateSettings(stored ?? defaultSettings());
      } catch {
        return defaultSettings(); // ignore a corrupt stored value rather than crash every screen
      }
    },
    async save(input) {
      if (!(await isAdmin())) throw new SettingsError('Only Jira administrators can change ShipSense AI settings.', 403);
      const clean = validateSettings(input);
      await kvs.set(KEY, clean);
      return clean;
    },
  };
}

/** Jira administrator check for the signed-in user. */
export async function currentUserIsJiraAdmin({ requestJira, route }) {
  const res = await requestJira(route`/rest/api/3/mypermissions?permissions=ADMINISTER`, { headers: { Accept: 'application/json' } });
  if (!res.ok) return false;
  const data = await res.json();
  return data?.permissions?.ADMINISTER?.havePermission === true;
}
