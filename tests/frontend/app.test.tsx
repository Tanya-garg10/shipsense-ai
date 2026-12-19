import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp } from './helpers';
import { createMockProvider } from '../../src/services/dataProvider';
import { phoenixSnapshot } from '../../src/data/mock/phoenix';
import { runDriftDetection } from '../../src/intelligence/drift-engine';
import { runImpactReplay } from '../../src/intelligence/impact-engine';
import { computeDashboardStats } from '../../src/features/dashboard/stats';
import { buildLineageGraph } from '../../src/intelligence/graph-model';

const statValue = (label: string) => within(screen.getByText(label).parentElement as HTMLElement).getByText(/^\d+%?$|^n\/a$/).textContent;

describe('dashboard', () => {
  it('renders and shows statistics calculated from the data', async () => {
    renderApp('/dashboard');
    await screen.findByText('Engineering decisions');
    const snap = phoenixSnapshot();
    const drift = runDriftDetection(snap);
    const stats = computeDashboardStats(snap, drift.findings, [runImpactReplay(snap, 'D-101', 1, 2)]);
    expect(statValue('Engineering decisions')).toBe(String(stats.totalDecisions));
    expect(statValue('Detected drift findings')).toBe(String(stats.driftFindings));
    expect(statValue('Potentially impacted tasks')).toBe(String(stats.impactedTasks));
    expect(statValue('Project health')).toBe(`${stats.healthScore}%`);
    expect(stats.driftFindings).toBeGreaterThan(0);
    expect(screen.getAllByText('Simulated data').length).toBeGreaterThan(0);
    expect(screen.getByText(/Recent decision changes/)).toBeInTheDocument();
    expect(screen.getByText(/Recent analysis activity/)).toBeInTheDocument();
  });

  it('filters the attention list', async () => {
    renderApp('/dashboard');
    await screen.findByText('Needs attention');
    expect(screen.getAllByText('Potential drift').length).toBeGreaterThan(0);
    await userEvent.selectOptions(screen.getByLabelText('Filter findings'), 'confirmed_mismatch');
    expect(screen.getByText('No findings match')).toBeInTheDocument();
  });

  it('shows an empty state for a project without decisions', async () => {
    renderApp('/dashboard', { projectId: 'atlas' });
    expect(await screen.findByText('No engineering decisions yet')).toBeInTheDocument();
  });

  it('shows an error state with retry when data cannot be loaded', async () => {
    const provider = { ...createMockProvider(), loadDecisions: async () => { throw new Error('Forge resolver timed out'); } };
    renderApp('/dashboard', { provider });
    expect(await screen.findByText('Project data could not be loaded')).toBeInTheDocument();
    expect(screen.getByText('Forge resolver timed out')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('rejects data that does not match the contract', async () => {
    const provider = { ...createMockProvider(), loadJiraIssues: async () => [{ jira_issue_key: 'X-1' } as any] };
    renderApp('/dashboard', { provider });
    expect(await screen.findByText(/invalid at "issues\.0/)).toBeInTheDocument();
  });
});

describe('lineage graph', () => {
  it('displays nodes and edges built from the relationships', async () => {
    renderApp('/lineage');
    await screen.findByTestId('lineage-graph');
    const snap = phoenixSnapshot();
    const g = buildLineageGraph(snap, { version: 'approved', findings: [], impact: {} });
    for (const id of ['D-101', 'R-101-1', 'PAY-103', 'PR-2203', 'DEP-201']) expect(screen.getByTestId(`node-${id}`)).toBeInTheDocument();
    expect(screen.queryByTestId('node-R-101-3')).not.toBeInTheDocument(); // only exists in proposed v2
    expect(screen.getByTestId('graph-counts')).toHaveTextContent(`${g.nodes.length} nodes, ${g.edges.length} relationships`);
    expect(g.edges.length).toBe(snap.relationships.filter((r) => r.to_id !== 'R-101-3' && r.from_id !== 'R-101-3').length);
  });

  it('selects a node and shows its detail, relationships and evidence', async () => {
    renderApp('/lineage');
    await screen.findByTestId('lineage-graph');
    fireEvent.click(screen.getByTestId('node-PAY-103'));
    expect(await screen.findByTestId('node-detail-title')).toHaveTextContent('PAY-103');
    expect(screen.getByText(/Relationships \(/)).toBeInTheDocument();
    expect(screen.getAllByText(/Retry failed payment calls/).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Potential drift').length).toBeGreaterThan(0);
  });

  it('filters node types and searches', async () => {
    renderApp('/lineage');
    await screen.findByTestId('lineage-graph');
    await userEvent.click(screen.getByRole('button', { name: 'Pull request' }));
    expect(screen.queryByTestId('node-PR-2203')).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Search nodes'), 'refund');
    expect(screen.getByTestId('graph-counts')).toHaveTextContent('1 match');
  });

  it('shows an empty state when there is nothing to graph', async () => {
    renderApp('/lineage', { projectId: 'atlas' });
    expect(await screen.findByText('Nothing to graph yet')).toBeInTheDocument();
  });
});

describe('drift findings', () => {
  it('shows the exact fixture evidence for the potential mismatch', async () => {
    renderApp(`/drift?finding=${encodeURIComponent('DF-D-101@v1-PAY-103-PR-2203')}`);
    await screen.findByText('Why this was flagged');
    expect(screen.getAllByText('Potential drift').length).toBeGreaterThan(0);
    expect(screen.getByText("import { LegacyAuthClient } from '../legacy/auth';")).toBeInTheDocument();
    expect(screen.getByText('src/retry/worker.ts:2 (added)')).toBeInTheDocument();
    expect(screen.getByText('All payment services must use Authentication Service V2.')).toBeInTheDocument();
    expect(screen.getByText('Related Jira issue')).toBeInTheDocument();
    expect(screen.getByText('Rule-based')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Generate AI explanation/ })).toBeDisabled();
  });

  it('filters by classification and re-evaluates against the latest version', async () => {
    renderApp('/drift');
    await screen.findByLabelText('Findings');
    await userEvent.click(screen.getByRole('button', { name: 'Latest' }));
    await waitFor(() => expect(screen.getAllByText('Confirmed mismatch').length).toBeGreaterThan(0));
    await userEvent.selectOptions(screen.getByLabelText('Classification'), 'no_detected_drift');
    expect(screen.queryByText('Confirmed mismatch', { selector: 'span.inline-flex' })).not.toBeInTheDocument();
  });
});

describe('impact replay', () => {
  it('renders the evidence-backed impact report', async () => {
    renderApp('/impact');
    await screen.findByText('D-101: v1 to v2');
    expect(screen.getByText('IR-D-101-v1-v2', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('All payment services must use Authentication Service V3.')).toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'Affected items' });
    for (const id of ['PAY-101', 'PAY-102', 'PAY-103', 'PAY-104', 'PAY-105', 'DEP-201', 'PR-2203']) expect(within(table).getAllByText(id).length).toBeGreaterThan(0);
    expect(within(table).queryByText('PAY-106')).not.toBeInTheDocument(); // no known impact hidden by default
    expect(screen.getByText('Completed work to revalidate')).toBeInTheDocument();
    fireEvent.click(within(table).getByText('PAY-105'));
    expect(await screen.findByLabelText('Relationship path')).toHaveTextContent('D-101 > R-101-1 > PAY-103 > PAY-105');
    expect(screen.getByText('Recommended action')).toBeInTheDocument();
  });

  it('shows an empty state when no decision has two versions', async () => {
    renderApp('/impact', { projectId: 'atlas' });
    expect(await screen.findByText('Impact replay needs two versions of a decision')).toBeInTheDocument();
  });

  it('shows an error when the same version is compared with itself', async () => {
    renderApp('/impact?decision=D-101&from=1&to=1');
    expect(await screen.findByText('Impact replay could not run')).toBeInTheDocument();
  });
});

describe('evidence inspector', () => {
  it('shows source context, diff and what cites the evidence', async () => {
    renderApp(`/evidence?evidence=${encodeURIComponent('EV-DIFF-PR-2203:src/retry/worker.ts:L2')}`);
    await screen.findByText('Snippet');
    expect(screen.getAllByText("import { LegacyAuthClient } from '../legacy/auth';").length).toBeGreaterThan(0);
    expect(screen.getByLabelText('Pull request diff')).toBeInTheDocument();
    expect(screen.getByText(/Finding PAY-103/)).toBeInTheDocument();
    expect(screen.getAllByText(/simulated/).length).toBeGreaterThan(0);
  });
});
