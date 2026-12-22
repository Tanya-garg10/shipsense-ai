// Human review of drift findings (verified / dismissed / requires review), persisted in Forge KVS.
// The reviewer id and timestamp are set here from the Forge context, never accepted from the browser.
// Each review stores a `fingerprint` of the evidence it was made against, so the UI can show a review as
// stale when the finding changes afterwards instead of silently keeping an old "dismissed".
import { createHash } from 'node:crypto';

export const REVIEW_STATUSES = ['verified', 'dismissed', 'requires_review'];
const PROJECT_RE = /^[A-Za-z][A-Za-z0-9_]{1,49}$/;
const MAX_NOTE = 1000;
const MAX_FIELD = 1000;
const MAX_REVIEWS = 1000;

export class ReviewError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'ReviewError';
    this.status = status;
  }
}

const sha = (s) => createHash('sha256').update(s).digest('hex');
const prefixFor = (projectKey) => `review:${projectKey}:`;

function assertProject(projectKey) {
  if (typeof projectKey !== 'string' || !PROJECT_RE.test(projectKey)) throw new ReviewError('Invalid Jira project key.');
  return projectKey.toUpperCase();
}

/** Validates untrusted input from the browser. */
export function validateReviewInput(input) {
  const findingId = input?.findingId;
  if (typeof findingId !== 'string' || !findingId || findingId.length > 300) throw new ReviewError('Invalid finding id.');
  if (!REVIEW_STATUSES.includes(input?.status)) throw new ReviewError(`Status must be one of: ${REVIEW_STATUSES.join(', ')}.`);
  const note = String(input?.note ?? '').trim();
  if (note.length > MAX_NOTE) throw new ReviewError(`Note must be at most ${MAX_NOTE} characters.`);
  const fingerprint = String(input?.fingerprint ?? '');
  if (fingerprint.length > MAX_FIELD) throw new ReviewError('Invalid fingerprint.');
  return { findingId, status: input.status, note, fingerprint };
}

/**
 * @param {{kvs: any, beginsWith: Function, getAccountId: () => string | undefined, now?: () => string}} deps
 */
export function createReviewService({ kvs, beginsWith, getAccountId, now = () => new Date().toISOString() }) {
  return {
    async list(projectKeyInput) {
      const projectKey = assertProject(projectKeyInput);
      const reviews = [];
      let cursor;
      do {
        let q = kvs.query().where('key', beginsWith(prefixFor(projectKey))).limit(100);
        if (cursor) q = q.cursor(cursor);
        const page = await q.getMany();
        reviews.push(...page.results.map((r) => r.value));
        cursor = page.nextCursor;
      } while (cursor && reviews.length < MAX_REVIEWS);
      return reviews.slice(0, MAX_REVIEWS);
    },

    async save(projectKeyInput, input) {
      const projectKey = assertProject(projectKeyInput);
      const { findingId, status, note, fingerprint } = validateReviewInput(input);
      const accountId = getAccountId();
      if (!accountId) throw new ReviewError('Could not identify the signed-in user.', 401);
      const review = { finding_id: findingId, status, note, fingerprint, reviewed_by: accountId, reviewed_at: now() };
      await kvs.set(`${prefixFor(projectKey)}${sha(findingId)}`, review);
      return review;
    },
  };
}
