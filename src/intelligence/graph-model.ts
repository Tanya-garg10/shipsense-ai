import type { DriftClassification, DriftFinding, GraphRelationship, ImpactClassification, ProjectSnapshot } from '../types/schemas';
import { activeDecisions, latestDecisions } from './graph-utils';

export type NodeKind = 'decision' | 'requirement' | 'issue' | 'pull_request' | 'dependency';

export interface LineageNode {
  id: string;
  kind: NodeKind;
  label: string;
  subtitle: string;
  status: string;
  drift: DriftClassification | null;
  impact: ImpactClassification | null;
  x: number;
  y: number;
}
export interface LineageEdge {
  id: string;
  source: string;
  target: string;
  relation: GraphRelationship;
}
export interface LineageGraph {
  nodes: LineageNode[];
  edges: LineageEdge[];
}

const COLUMN: Record<NodeKind, number> = { decision: 0, requirement: 1, issue: 2, pull_request: 3, dependency: 3 };
const X_GAP = 300;
const Y_GAP = 96;
const RANK: Record<DriftClassification, number> = { confirmed_mismatch: 4, potential_drift: 3, needs_human_verification: 2, no_detected_drift: 1 };

export interface GraphOptions {
  /** Which decision version's requirements to show. */
  version: 'approved' | 'latest';
  findings: DriftFinding[];
  impact: Record<string, ImpactClassification>;
}

/** Builds the lineage graph strictly from supplied entities and relationships. */
export function buildLineageGraph(s: ProjectSnapshot, opts: GraphOptions): LineageGraph {
  const decisions = opts.version === 'latest' ? latestDecisions(s.decisions) : activeDecisions(s.decisions);
  const nodes = new Map<string, Omit<LineageNode, 'x' | 'y'>>();
  const worst = new Map<string, DriftClassification>();
  for (const f of opts.findings) {
    for (const id of [f.affected_item_id, f.pr_id]) {
      if (!id) continue;
      const cur = worst.get(id);
      if (!cur || RANK[f.classification] > RANK[cur]) worst.set(id, f.classification);
    }
  }
  const driftOf = (id: string) => {
    const c = worst.get(id);
    return c && c !== 'no_detected_drift' ? c : null;
  };
  for (const d of decisions) {
    nodes.set(d.decision_id, { id: d.decision_id, kind: 'decision', label: d.decision_id, subtitle: d.statement, status: `v${d.version} ${d.status}`, drift: null, impact: opts.impact[d.decision_id] ?? null });
    for (const r of d.requirements) nodes.set(r.requirement_id, { id: r.requirement_id, kind: 'requirement', label: r.requirement_id, subtitle: r.text, status: 'requirement', drift: null, impact: opts.impact[r.requirement_id] ?? null });
  }
  for (const i of s.issues) nodes.set(i.jira_issue_key, { id: i.jira_issue_key, kind: 'issue', label: i.jira_issue_key, subtitle: i.summary, status: i.status, drift: driftOf(i.jira_issue_key), impact: opts.impact[i.jira_issue_key] ?? null });
  for (const p of s.pull_requests) nodes.set(p.pr_id, { id: p.pr_id, kind: 'pull_request', label: p.pr_id, subtitle: p.title, status: p.status, drift: driftOf(p.pr_id), impact: opts.impact[p.pr_id] ?? null });
  for (const d of s.dependencies) nodes.set(d.dependency_id, { id: d.dependency_id, kind: 'dependency', label: d.dependency_id, subtitle: d.name, status: d.kind, drift: null, impact: opts.impact[d.dependency_id] ?? null });

  const edges: LineageEdge[] = s.relationships
    .filter((r) => nodes.has(r.from_id) && nodes.has(r.to_id))
    .map((r) => ({ id: `${r.from_id}>${r.relation_type}>${r.to_id}`, source: r.from_id, target: r.to_id, relation: r }));

  // Column layout; rows ordered by the average row of their parents to limit crossings.
  const order = new Map<string, number>();
  const cols: Record<number, string[]> = { 0: [], 1: [], 2: [], 3: [] };
  const byKind = (k: NodeKind) => [...nodes.values()].filter((n) => n.kind === k).map((n) => n.id);
  const place = (ids: string[], col: number, parentsOf: (id: string) => string[]) => {
    const keyed = ids.map((id, idx) => {
      const ps = parentsOf(id).map((p) => order.get(p)).filter((v): v is number => v !== undefined);
      return { id, idx, score: ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : 1e6 + idx };
    });
    keyed.sort((a, b) => a.score - b.score || a.idx - b.idx);
    keyed.forEach((k) => cols[col].push(k.id));
    cols[col].forEach((id, row) => order.set(id, row));
  };
  const parents = (id: string, types: GraphRelationship['relation_type'][]) => edges.filter((e) => e.target === id && types.includes(e.relation.relation_type)).map((e) => e.source);
  place(byKind('decision'), 0, () => []);
  place(byKind('requirement'), 1, (id) => parents(id, ['contains']));
  place(byKind('issue'), 2, (id) => parents(id, ['implemented_by']));
  const rowOf: Record<string, number> = {};
  const rightIds = [...byKind('pull_request'), ...byKind('dependency')];
  const keyed = rightIds.map((id, idx) => {
    const ps = parents(id, ['implemented_in', 'feeds']).map((p) => order.get(p)).filter((v): v is number => v !== undefined);
    return { id, idx, score: ps.length ? Math.min(...ps) + (nodes.get(id)!.kind === 'dependency' ? 0.5 : 0) : 1e6 + idx };
  }).sort((a, b) => a.score - b.score || a.idx - b.idx);
  keyed.forEach((k, row) => (rowOf[k.id] = row));

  const out: LineageNode[] = [];
  for (const n of nodes.values()) {
    const col = COLUMN[n.kind];
    const row = col === 3 ? rowOf[n.id] : cols[col].indexOf(n.id);
    out.push({ ...n, x: col * X_GAP, y: row * Y_GAP });
  }
  return { nodes: out, edges };
}
