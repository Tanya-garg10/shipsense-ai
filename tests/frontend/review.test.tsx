import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp } from './helpers';
import { createMockProvider, createForgeProvider, type AtlassianDataProvider } from '../../src/services/dataProvider';
import { phoenixSnapshot } from '../../src/data/mock/phoenix';
import { runDriftDetection } from '../../src/intelligence/drift-engine';
import { findingFingerprint, reviewStateFor } from '../../src/utils/review';
import type { FindingReview } from '../../src/types/schemas';

const FINDING = 'DF-D-101@v1-PAY-103-PR-2203';
const URL = `/drift?finding=${encodeURIComponent(FINDING)}`;

describe('human review of findings', () => {
  it('saves a verdict with a note and shows who and what was decided, noting it is session-only for simulated data', async () => {
    renderApp(URL);
    await screen.findByText('Human review');
    expect(screen.getByText(/Not reviewed yet/)).toBeInTheDocument();
    expect(screen.getByText(/not saved/)).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText(/Note/), 'Checked with the PR author');
    await userEvent.click(screen.getByRole('button', { name: 'Mark verified' }));

    expect(await screen.findByText(/by demo-user/)).toBeInTheDocument();
    expect(screen.getByText('Note: Checked with the PR author')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mark verified' })).toHaveAttribute('aria-pressed', 'true');
    // The list row now carries the review badge too.
    const row = screen.getByLabelText('Findings').querySelector('[aria-current="true"]')!;
    expect(within(row as HTMLElement).getByText('Verified')).toBeInTheDocument();
  });

  it('can change a verdict to dismissed', async () => {
    renderApp(URL);
    await userEvent.click(await screen.findByRole('button', { name: 'Dismiss' }));
    expect(await screen.findByRole('button', { name: 'Dismiss' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'Needs review' }));
    expect(await screen.findByRole('button', { name: 'Needs review' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Dismiss' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('shows a save failure instead of pretending it worked', async () => {
    const provider: AtlassianDataProvider = { ...createMockProvider(), saveReview: async () => { throw new Error('Only reviewers can do this'); } };
    renderApp(URL, { provider });
    await userEvent.click(await screen.findByRole('button', { name: 'Dismiss' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Only reviewers can do this');
    expect(screen.getByText(/Not reviewed yet/)).toBeInTheDocument();
  });

  it('flags a review as stale when the evidence changed after it was made, and still loads the finding if reviews fail to load', async () => {
    const snap = phoenixSnapshot();
    const finding = runDriftDetection(snap).findings.find((f) => f.finding_id === FINDING)!;
    const old: FindingReview = { finding_id: FINDING, status: 'dismissed', note: 'ok', fingerprint: 'outdated', reviewed_by: 'alice', reviewed_at: '2026-01-01T00:00:00Z' };
    renderApp(URL, { provider: { ...createMockProvider(), loadReviews: async () => [old] } });
    expect(await screen.findByText(/changed after it was reviewed/)).toBeInTheDocument();
    expect(screen.getAllByText('Changed since review').length).toBeGreaterThan(0);

    expect(reviewStateFor(finding, new Map([[FINDING, { ...old, fingerprint: findingFingerprint(finding) }]]))?.stale).toBe(false);
  });

  it('keeps the rest of the app working when reviews cannot be loaded', async () => {
    renderApp(URL, { provider: { ...createMockProvider(), loadReviews: async () => { throw new Error('KVS unavailable'); } } });
    expect(await screen.findByText('Why this was flagged')).toBeInTheDocument();
    expect(await screen.findByText('KVS unavailable')).toBeInTheDocument();
  });

  it('says reviews cannot be stored when the data source has no review support', async () => {
    const { loadReviews: _l, saveReview: _s, ...rest } = createMockProvider();
    renderApp(URL, { provider: rest as AtlassianDataProvider });
    expect(await screen.findByText('This data source cannot store reviews.')).toBeInTheDocument();
  });
});

describe('forge provider reviews', () => {
  it('sends the review through the resolver and validates the reply', async () => {
    const sent: any[] = [];
    const reply: FindingReview = { finding_id: 'f', status: 'verified', note: '', fingerprint: 'x', reviewed_by: 'acc', reviewed_at: '2026-01-01T00:00:00Z' };
    const provider = createForgeProvider(async (fn, payload) => { sent.push([fn, payload]); return fn === 'shipsense.saveReview' ? reply : [reply]; });
    expect(provider.reviewStorage).toBe('forge');
    await provider.saveReview!('AUTH', { findingId: 'f', status: 'verified', note: '', fingerprint: 'x' });
    expect(sent[0]).toEqual(['shipsense.saveReview', { projectId: 'AUTH', findingId: 'f', status: 'verified', note: '', fingerprint: 'x' }]);
    expect(await provider.loadReviews!('AUTH')).toEqual([reply]);

    const bad = createForgeProvider(async () => [{ finding_id: 1 }]);
    await expect(bad.loadReviews!('AUTH')).rejects.toThrow(/shipsense.getReviews/);
  });
});
