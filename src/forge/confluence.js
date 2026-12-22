// Confluence integration: reads engineering decisions and their page version history.
// Runs in the Forge backend only, as the signed-in user (asUser). Returns no simulated data.
//
// Decision page convention (see docs/CONFLUENCE_DECISIONS.md):
//   - Page has the label `engineering-decision`.
//   - Title starts with the decision key:            "D-101: Payment services use Auth V2"
//   - Requirement lines in the body:                 "R1: <text> | require: AuthV2, x-service-token | forbid: AuthV1"
//   - Label `approved-v<N>` marks page version N as the approved baseline.
//     Versions < N are `superseded`, N is `approved`, versions > N are `proposed` (pending change).
//     Without such a label every version is `draft`.

export const DECISION_LABEL = 'engineering-decision';
const MAX_PAGES = 50;
const MAX_VERSIONS_PER_PAGE = 10;
const TITLE_RE = /^\s*(D-(\d+))\s*[:\-–—]?\s*(.*)$/i;
const REQ_RE = /^R(\d+)\s*[:.)]\s*(.+)$/i;

export class ConfluenceError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'ConfluenceError';
    this.status = status;
  }
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Convert Confluence storage-format XHTML to plain text, keeping block boundaries as newlines. */
export function storageToText(html) {
  if (!html) return '';
  return html
    .replace(/<ac:plain-text-body><!\[CDATA\[([\s\S]*?)\]\]><\/ac:plain-text-body>/g, '$1\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|li|h[1-6]|tr|div|pre|blockquote)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
      if (e[0] === '#') {
        const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : m;
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const terms = (s) => [...new Set(s.split(',').map((t) => t.trim()).filter(Boolean))].map(escapeRegExp);

/** Parse one requirement line. Pattern terms are matched literally (escaped), never as raw regex. */
export function parseRequirementLine(line, decisionNumber) {
  const m = REQ_RE.exec(line.trim());
  if (!m) return null;
  const [text, ...options] = m[2].split('|').map((p) => p.trim());
  const req = { requirement_id: `R-${decisionNumber}-${Number(m[1])}`, text, required_patterns: [], forbidden_patterns: [] };
  for (const opt of options) {
    const kv = /^(require|forbid)\s*:\s*(.*)$/i.exec(opt);
    if (kv) req[kv[1].toLowerCase() === 'require' ? 'required_patterns' : 'forbidden_patterns'] = terms(kv[2]);
  }
  return req.text ? req : null;
}

/** Returns null when the title has no decision key. */
export function parseDecisionContent(title, bodyText) {
  const t = TITLE_RE.exec(title ?? '');
  if (!t) return null;
  const [, decision_id, number, rest] = t;
  const key = decision_id.toUpperCase();
  const requirements = [];
  const statement = [];
  const seen = new Set();
  const warnings = [];
  for (const line of bodyText.split('\n')) {
    const req = parseRequirementLine(line, number);
    if (req) {
      if (seen.has(req.requirement_id)) warnings.push(`${key}: duplicate requirement ${req.requirement_id} ignored.`);
      else {
        seen.add(req.requirement_id);
        requirements.push(req);
      }
    } else if (line.trim()) statement.push(line.trim());
  }
  return { decision_id: key, title: rest.trim() || key, statement: statement.join(' ').slice(0, 2000), requirements, warnings };
}

/** Highest N from labels like `approved-v3`, or null. */
export function approvedVersion(labels) {
  const nums = labels.map((l) => /^approved-v(\d+)$/i.exec(l)?.[1]).filter(Boolean).map(Number);
  return nums.length ? Math.max(...nums) : null;
}

export function versionStatus(version, approved) {
  if (approved == null) return 'draft';
  if (version < approved) return 'superseded';
  return version === approved ? 'approved' : 'proposed';
}

/** One `EV-DEC-<version_id>` evidence entry per decision version, as the integration contract requires. */
export function decisionEvidence(decisions) {
  return decisions.map((d) => ({
    evidence_id: `EV-DEC-${d.version_id}`,
    source_type: 'confluence',
    source_id: d.source_page_id,
    source_url: d.source_url,
    snippet: d.statement || d.title,
    line_reference: null,
    timestamp: d.updated_at,
    confidence: 1,
    origin: 'provider',
  }));
}

/** @param {{requestConfluence: Function, route: Function, siteUrl: string}} deps */
export function createConfluenceService({ requestConfluence, route, siteUrl }) {
  const base = String(siteUrl ?? '').replace(/\/$/, '');

  async function call(routeValue) {
    const res = await requestConfluence(routeValue, { headers: { Accept: 'application/json' } });
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        throw new ConfluenceError('Confluence denied access. Check the app is installed and you can view the decision pages.', res.status);
      }
      if (res.status === 404) throw new ConfluenceError('Confluence page or version not found, or not visible to you.', 404);
      throw new ConfluenceError(`Confluence request failed with status ${res.status}.`, res.status);
    }
    return res.json();
  }

  const labelsOf = (item) => (item?.metadata?.labels?.results ?? []).map((l) => l.name);

  async function loadVersion(pageId, number, latest) {
    return latest
      ? call(route`/wiki/rest/api/content/${pageId}?expand=body.storage,version`)
      : call(route`/wiki/rest/api/content/${pageId}?status=historical&version=${number}&expand=body.storage,version`);
  }

  /** @returns {Promise<{decisions: any[], warnings: string[]}>} */
  async function load() {
    const cql = `label = "${DECISION_LABEL}" AND type = page`;
    const search = await call(route`/wiki/rest/api/content/search?cql=${cql}&limit=${MAX_PAGES}&expand=version,metadata.labels`);
    const warnings = [];
    if (search._links?.next) warnings.push(`More than ${MAX_PAGES} decision pages exist; only the first ${MAX_PAGES} are shown.`);

    /** @type {any[]} */
    const decisions = [];
    for (const page of search.results ?? []) {
      const latest = page.version?.number;
      if (!latest) continue;
      const approved = approvedVersion(labelsOf(page));
      if (approved == null) warnings.push(`"${page.title}": no approved-v<N> label, so every version is treated as a draft.`);
      else if (approved > latest) warnings.push(`"${page.title}": label approved-v${approved} refers to a version that does not exist.`);

      const first = Math.max(1, latest - MAX_VERSIONS_PER_PAGE + 1);
      const numbers = Array.from({ length: latest - first + 1 }, (_, i) => first + i);
      const pages = await Promise.all(numbers.map((n) => loadVersion(page.id, n, n === latest)));

      let titleOk = true;
      pages.forEach((p, i) => {
        const n = numbers[i];
        const parsed = parseDecisionContent(p.title, storageToText(p.body?.storage?.value));
        if (!parsed) {
          if (titleOk) warnings.push(`"${p.title}" (page ${page.id}, v${n}): title does not start with a decision key like "D-101"; skipped.`);
          titleOk = false;
          return;
        }
        warnings.push(...parsed.warnings);
        decisions.push({
          decision_id: parsed.decision_id,
          version_id: `${parsed.decision_id}@v${n}`,
          title: parsed.title,
          statement: parsed.statement,
          status: versionStatus(n, approved),
          version: n,
          source_page_id: String(page.id),
          source_url: `${base}/wiki/pages/viewpage.action?pageId=${page.id}&pageVersion=${n}`,
          updated_at: p.version?.when ?? '',
          previous_version_id: n > first ? `${parsed.decision_id}@v${n - 1}` : null,
          requirements: parsed.requirements,
        });
      });
    }
    return { decisions, warnings: [...new Set(warnings)] };
  }

  return {
    load,
    async getDecisions() {
      return (await load()).decisions;
    },
    async getDecisionVersions(decisionId) {
      const key = String(decisionId ?? '').toUpperCase();
      return (await load()).decisions.filter((d) => d.decision_id === key);
    },
    async getDecisionWarnings() {
      return (await load()).warnings;
    },
  };
}
