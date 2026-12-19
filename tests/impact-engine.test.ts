import { describe, expect, it } from 'vitest';
import { compareDecisionVersions, ImpactReplayError, impactReportToMarkdown, runImpactReplay } from '../src/intelligence/impact-engine';
import { phoenixSnapshot } from '../src/data/mock/phoenix';
import { ImpactReportSchema } from '../src/types/schemas';
import { decision, diffOf, issue, pr, rel, snapshot } from './builders';

const NOW = '2026-12-17T00:00:00.000Z';
const report = () => runImpactReplay(phoenixSnapshot(), 'D-101', 1, 2, NOW);
const item = (id: string) => report().affected_items.find((a) => a.item_id === id)!;

describe('impact replay: version comparison', () => {
  it('compares decision versions and reports changed requirements only', () => {
    const r = report();
    expect(r.changed_requirements.map((c) => [c.requirement_id, c.change_type])).toEqual([
      ['R-101-1', 'modified'],
      ['R-101-3', 'added'],
    ]);
    expect(r.statement_change.current).toContain('V3');
    const all = compareDecisionVersions(...(['D-101@v1', 'D-101@v2'].map((v) => phoenixSnapshot().decisions.find((d) => d.version_id === v)!) as [any, any]));
    expect(all.find((c) => c.requirement_id === 'R-101-2')!.change_type).toBe('unchanged');
  });

  it('detects removed requirements', () => {
    const v1 = decision();
    const v2 = decision({ version_id: 'D-1@v2', version: 2, requirements: [] });
    expect(compareDecisionVersions(v1, v2)[0].change_type).toBe('removed');
  });

  it('throws typed errors for unknown or identical versions', () => {
    expect(() => runImpactReplay(phoenixSnapshot(), 'D-101', 1, 9)).toThrow(ImpactReplayError);
    expect(() => runImpactReplay(phoenixSnapshot(), 'D-101', 2, 2)).toThrow(/different versions/);
  });
});

describe('impact replay: affected work', () => {
  it('finds directly linked Jira issues and separates completed from active work', () => {
    expect(item('PAY-101')).toMatchObject({ classification: 'directly_affected', work_state: 'completed', relationship_verified: true });
    expect(item('PAY-102')).toMatchObject({ classification: 'directly_affected', work_state: 'completed' });
    expect(item('PAY-103')).toMatchObject({ classification: 'directly_affected', work_state: 'active' });
    expect(item('PAY-101').recommended_action).toMatch(/Revalidate/);
    expect(item('PAY-103').recommended_action).toMatch(/Update the in-flight work/);
  });

  it('does not treat an unverified (inferred) link as direct impact', () => {
    expect(item('PAY-104')).toMatchObject({ classification: 'requires_verification', relationship_verified: false });
  });

  it('traverses downstream dependencies and marks them potential, not broken', () => {
    expect(item('PAY-105')).toMatchObject({ classification: 'potentially_affected' });
    expect(item('PAY-105').relationship_path).toEqual(['D-101', 'R-101-1', 'PAY-103', 'PAY-105']);
    expect(item('DEP-201').classification).toBe('requires_verification'); // reached through an inferred link
    expect(item('DEP-202').classification).toBe('requires_verification'); // inferred edge
  });

  it('flags merged PRs written against the previous approach using diff evidence', () => {
    const pr1 = item('PR-2201');
    expect(pr1.classification).toBe('directly_affected');
    expect(pr1.evidence_ids.some((e) => e.startsWith('EV-DIFF-PR-2201'))).toBe(true);
    expect(item('PR-2203').recommended_action).toMatch(/open pull request/);
  });

  it('reports PRs with no link as text-match-only requires_verification', () => {
    const p = item('PR-2206');
    expect(p.classification).toBe('requires_verification');
    expect(p.relationship_verified).toBe(false);
    expect(p.relationship).toMatch(/Text match only/);
  });

  it('marks items without any relationship as no known impact', () => {
    expect(item('PAY-106').classification).toBe('no_known_impact');
  });

  it('does not invent relationships and avoids duplicates', () => {
    const r = report();
    const ids = r.affected_items.map((a) => a.item_id);
    expect(new Set(ids).size).toBe(ids.length);
    const s = phoenixSnapshot();
    const knownIds = new Set([...s.issues.map((i) => i.jira_issue_key), ...s.pull_requests.map((p) => p.pr_id), ...s.dependencies.map((d) => d.dependency_id)]);
    r.affected_items.forEach((a) => expect(knownIds.has(a.item_id)).toBe(true));
    // every hop in a relationship path exists as a supplied relationship
    for (const a of r.affected_items.filter((x) => x.relationship_path.length > 2)) {
      for (let i = 1; i < a.relationship_path.length; i++) {
        const [from, to] = [a.relationship_path[i - 1], a.relationship_path[i]];
        expect(s.relationships.some((x) => x.from_id === from && x.to_id === to)).toBe(true);
      }
    }
    expect(ImpactReportSchema.safeParse(r).success).toBe(true);
  });

  it('summarizes completed and active work', () => {
    expect(report().summary).toMatchObject({ completed_needing_revalidation: 2, active_needing_changes: 3 });
  });

  it('is deterministic for a fixed timestamp and renders a markdown report', () => {
    expect(report()).toEqual(report());
    const md = impactReportToMarkdown(report());
    expect(md).toContain('IR-D-101-v1-v2');
    expect(md).toContain('PAY-101');
  });
});

describe('impact replay: missing and odd data', () => {
  const v1 = decision();
  const v2 = decision({ version_id: 'D-1@v2', version: 2, requirements: [{ ...v1.requirements[0], text: 'Use AuthV3', required_patterns: ['AuthV3'] }] });

  it('handles missing dependencies and requirements with no links', () => {
    const r = runImpactReplay(snapshot({ decisions: [v1, v2] }), 'D-1', 1, 2, NOW);
    expect(r.summary.directly_affected).toBe(0);
    expect(r.warnings.join(' ')).toContain('no linked Jira issues');
    expect(r.affected_items.find((a) => a.item_id === 'T-1')!.classification).toBe('requires_verification'); // decision-level link only
  });

  it('ignores edges to unknown items with a warning, and survives cycles', () => {
    const s = snapshot({
      decisions: [v1, v2],
      issues: [issue('T-1'), issue('T-2', { decision_ids: [] }), issue('T-3', { decision_ids: [] })],
      pull_requests: [pr('PR-1', ['T-1'], diffOf('a.ts', ['AuthV2()']))],
      relationships: [
        rel('R-1', 'T-1', 'implemented_by'),
        rel('T-1', 'T-2', 'enables'),
        rel('T-2', 'T-3', 'enables'),
        rel('T-3', 'T-1', 'enables'), // cycle
        rel('T-3', 'GHOST-1', 'enables'),
        rel('T-1', 'PR-1', 'implemented_in'),
      ],
    });
    const r = runImpactReplay(s, 'D-1', 1, 2, NOW);
    expect(r.affected_items.find((a) => a.item_id === 'T-3')!.classification).toBe('potentially_affected');
    expect(r.affected_items.some((a) => a.item_id === 'GHOST-1')).toBe(false);
    expect(r.warnings.join(' ')).toContain('GHOST-1');
    expect(new Set(r.affected_items.map((a) => a.item_id)).size).toBe(r.affected_items.length);
  });
});
