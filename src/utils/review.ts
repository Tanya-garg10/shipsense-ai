import type { DriftFinding, FindingReview } from '../types/schemas';

/** Identifies what a reviewer was looking at. If any part changes, an earlier review no longer applies. */
export const findingFingerprint = (f: DriftFinding): string =>
  [f.classification, f.decision_version_id, f.requirement_id ?? '', [...f.evidence_ids].sort().join(',')].join('|');

export interface ReviewState {
  review: FindingReview;
  /** True when the finding changed after the review was made. */
  stale: boolean;
}

export const reviewStateFor = (f: DriftFinding, reviews: Map<string, FindingReview>): ReviewState | null => {
  const review = reviews.get(f.finding_id);
  return review ? { review, stale: review.fingerprint !== findingFingerprint(f) } : null;
};

export const reviewLabel = (s: FindingReview['status']): string => ({ verified: 'Verified', dismissed: 'Dismissed', requires_review: 'Requires review' })[s];
