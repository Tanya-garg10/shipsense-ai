import { Component, useMemo, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Background, Controls, Handle, MarkerType, MiniMap, Position, ReactFlow, ReactFlowProvider, useReactFlow, type Edge, type Node, type NodeProps } from '@xyflow/react';
import clsx from 'clsx';
import { Box, GitPullRequest, ListChecks, Maximize, ScrollText, SquareKanban } from 'lucide-react';
import { useWorkspace } from '../../app/workspace';
import { Badge, Card, ClassBadge, Confidence, EmptyState, ErrorState, EvidenceCard, PageHeader, SearchInput, SourceUrl, VerificationBadge } from '../../components/ui';
import { buildLineageGraph, type LineageNode, type NodeKind } from '../../intelligence/graph-model';
import type { ImpactClassification } from '../../types/schemas';

const kindMeta: Record<NodeKind, { label: string; icon: typeof Box; ring: string; chip: string }> = {
  decision: { label: 'Decision', icon: ScrollText, ring: 'border-accent', chip: 'text-[#b4b8ff]' },
  requirement: { label: 'Requirement', icon: ListChecks, ring: 'border-[#7aa7ff]/70', chip: 'text-[#9cc2ff]' },
  issue: { label: 'Jira issue', icon: SquareKanban, ring: 'border-accent-blue/70', chip: 'text-[#9cc2ff]' },
  pull_request: { label: 'Pull request', icon: GitPullRequest, ring: 'border-[#2dd4bf]/60', chip: 'text-[#7ee8d6]' },
  dependency: { label: 'Dependency', icon: Box, ring: 'border-warn/60', chip: 'text-[#f8cd87]' },
};

type NodeData = LineageNode & { dim: boolean; selected: boolean; showImpact: boolean } & Record<string, unknown>;

function LineageNodeCard({ data }: NodeProps<Node<NodeData>>) {
  const m = kindMeta[data.kind];
  const Icon = m.icon;
  return (
    <div data-testid={`node-${data.id}`} className={clsx('w-[236px] rounded-lg border bg-surface px-3 py-2 shadow-lg transition-opacity', m.ring, data.selected && 'ring-2 ring-white/70', data.dim && 'opacity-30', data.showImpact && data.impact && data.impact !== 'no_known_impact' && 'outline outline-2 outline-warn/70')}>
      <Handle type="target" position={Position.Left} className="!h-2 !w-2 !border-0 !bg-ink-faint" />
      <div className="flex items-center justify-between gap-2">
        <span className={clsx('flex items-center gap-1.5 text-[11px] font-medium', m.chip)}><Icon size={12} aria-hidden />{m.label}</span>
        <span className="text-[10px] text-ink-faint">{data.status}</span>
      </div>
      <div className="mt-1 font-mono text-xs">{data.label}</div>
      <div className="line-clamp-2 text-[11px] leading-4 text-ink-muted">{data.subtitle}</div>
      {(data.drift || (data.showImpact && data.impact && data.impact !== 'no_known_impact')) && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {data.drift && <ClassBadge c={data.drift} />}
          {data.showImpact && data.impact && data.impact !== 'no_known_impact' && <ClassBadge c={data.impact} />}
        </div>
      )}
      <Handle type="source" position={Position.Right} className="!h-2 !w-2 !border-0 !bg-ink-faint" />
    </div>
  );
}
const nodeTypes = { lineage: LineageNodeCard };

class GraphBoundary extends Component<{ children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null };
  static getDerivedStateFromError(e: Error) { return { error: e.message }; }
  render() {
    return this.state.error ? <ErrorState title="The graph could not be drawn" message={this.state.error} onRetry={() => this.setState({ error: null })} /> : this.props.children;
  }
}

function FitButton() {
  const { fitView } = useReactFlow();
  return (
    <button onClick={() => fitView({ padding: 0.15, duration: 250 })} className="flex items-center gap-1.5 rounded-md border border-line px-2.5 py-1.5 text-xs hover:bg-white/5">
      <Maximize size={13} aria-hidden /> Fit to view
    </button>
  );
}

const kinds: NodeKind[] = ['decision', 'requirement', 'issue', 'pull_request', 'dependency'];

export function LineagePage() {
  const ws = useWorkspace();
  const snap = ws.snapshot!;
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState('');
  const [hidden, setHidden] = useState<Set<NodeKind>>(new Set());
  const [showImpact, setShowImpact] = useState(false);
  const selected = params.get('select');
  const select = (id: string | null) => setParams(id ? { select: id } : {}, { replace: true });

  const impactMap = useMemo(() => {
    const m: Record<string, ImpactClassification> = {};
    for (const p of ws.pendingReports) p.report?.affected_items.forEach((a) => (m[a.item_id] = a.classification));
    return m;
  }, [ws.pendingReports]);

  const graph = useMemo(() => buildLineageGraph(snap, { version: ws.evaluateAgainst, findings: ws.findings, impact: impactMap }), [snap, ws.evaluateAgainst, ws.findings, impactMap]);
  const visible = graph.nodes.filter((n) => !hidden.has(n.kind));
  const visibleIds = new Set(visible.map((n) => n.id));
  const term = q.trim().toLowerCase();
  const matches = (n: LineageNode) => !term || `${n.id} ${n.subtitle} ${n.status}`.toLowerCase().includes(term);
  const matchCount = visible.filter(matches).length;
  const selectedNode = graph.nodes.find((n) => n.id === selected) ?? null;

  const connected = useMemo(() => {
    if (!selected) return new Set<string>();
    return new Set(graph.edges.filter((e) => e.source === selected || e.target === selected).map((e) => e.id));
  }, [graph.edges, selected]);

  const nodes: Node<NodeData>[] = visible.map((n) => ({ id: n.id, type: 'lineage', position: { x: n.x, y: n.y }, data: { ...n, dim: !matches(n), selected: n.id === selected, showImpact }, draggable: true }));
  const edges: Edge[] = graph.edges
    .filter((e) => visibleIds.has(e.source) && visibleIds.has(e.target))
    .map((e) => {
      const impacted = showImpact && impactMap[e.source] && impactMap[e.target] && impactMap[e.target] !== 'no_known_impact' && impactMap[e.source] !== 'no_known_impact' && (e.relation.relation_type === 'enables' || e.relation.relation_type === 'feeds' || e.relation.relation_type === 'implemented_by' || e.relation.relation_type === 'implemented_in');
      const verified = e.relation.verification_status === 'verified';
      const color = impacted ? '#f5b041' : verified ? '#6d73f5' : '#7d86a8';
      return {
        id: e.id,
        source: e.source,
        target: e.target,
        label: connected.has(e.id) ? e.relation.relation_type.replace(/_/g, ' ') : undefined,
        labelStyle: { fill: '#e7ebf8', fontSize: 10 },
        labelBgStyle: { fill: '#182042' },
        animated: !!impacted,
        markerEnd: { type: MarkerType.ArrowClosed, color },
        style: { stroke: color, strokeWidth: connected.has(e.id) ? 2.4 : 1.4, strokeDasharray: verified ? undefined : '5 4', opacity: selected && !connected.has(e.id) ? 0.35 : 1 },
        data: { relation: e.relation },
      };
    });

  if (graph.nodes.length === 0)
    return (<><PageHeader title="Decision lineage graph" /><EmptyState title="Nothing to graph yet" body="The lineage graph is built from decisions, Jira issues, pull requests and the relationships between them. None have been supplied for this project." /></>);

  return (
    <>
      <PageHeader title="Decision lineage graph" subtitle="Decision, requirement, Jira issue, pull request and downstream dependency. Solid lines are verified relationships; dashed lines are inferred or unverified." />
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <div className="w-64"><SearchInput value={q} onChange={setQ} placeholder="Search nodes" label="Search nodes" /></div>
        <div role="group" aria-label="Filter node types" className="flex flex-wrap gap-1.5">
          {kinds.map((k) => (
            <button key={k} aria-pressed={!hidden.has(k)} onClick={() => setHidden((h) => { const n = new Set(h); n.has(k) ? n.delete(k) : n.add(k); return n; })} className={clsx('rounded-md border px-2.5 py-1 text-xs', hidden.has(k) ? 'border-line text-ink-faint line-through' : 'border-accent/50 bg-accent/15 text-ink')}>{kindMeta[k].label}</button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={showImpact} onChange={(e) => setShowImpact(e.target.checked)} className="accent-[#6d73f5]" /> Highlight impact of pending decision change</label>
        <span className="ml-auto text-xs text-ink-muted" data-testid="graph-counts">{visible.length} nodes, {edges.length} relationships{term ? `, ${matchCount} match` : ''}</span>
      </div>
      <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
        <Card className="h-[620px] overflow-hidden">
          <GraphBoundary>
            <ReactFlowProvider>
              {visible.length === 0 ? <div className="p-6"><EmptyState title="All node types are hidden" body="Turn a node type back on to see the graph." /></div> : (
                <div className="relative h-full w-full" data-testid="lineage-graph">
                  <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} fitView fitViewOptions={{ padding: 0.15 }} minZoom={0.2} maxZoom={1.6} nodesConnectable={false} onNodeClick={(_, n) => select(n.id)} onPaneClick={() => select(null)} proOptions={{ hideAttribution: true }}>
                    <Background color="#252f55" gap={24} />
                    <Controls showInteractive={false} />
                    <MiniMap pannable zoomable nodeColor="#2a2f6e" maskColor="rgba(10,15,30,0.7)" />
                  </ReactFlow>
                  <div className="absolute left-3 top-3 z-10"><FitButton /></div>
                </div>
              )}
            </ReactFlowProvider>
          </GraphBoundary>
        </Card>
        <NodePanel node={selectedNode} onSelect={select} showImpact={showImpact} />
      </div>
    </>
  );
}

function NodePanel({ node, onSelect, showImpact }: { node: LineageNode | null; onSelect: (id: string) => void; showImpact: boolean }) {
  const ws = useWorkspace();
  const snap = ws.snapshot!;
  if (!node) return <Card className="p-4"><EmptyState title="Select a node" body="Choose a node in the graph to see its details, relationships and evidence." /></Card>;
  const simulated = snap.project.data_source === 'simulated';
  const issue = snap.issues.find((i) => i.jira_issue_key === node.id);
  const pr = snap.pull_requests.find((p) => p.pr_id === node.id);
  const decision = snap.decisions.filter((d) => d.decision_id === node.id).pop();
  const dep = snap.dependencies.find((d) => d.dependency_id === node.id);
  const url = issue?.source_url ?? pr?.url ?? decision?.source_url ?? dep?.source_url;
  const rels = snap.relationships.filter((r) => r.from_id === node.id || r.to_id === node.id);
  const findings = ws.findings.filter((f) => f.affected_item_id === node.id || f.pr_id === node.id);
  const impactItem = ws.pendingReports.flatMap((p) => p.report?.affected_items ?? []).find((a) => a.item_id === node.id);
  const evIds = [...new Set([...rels.flatMap((r) => r.evidence_ids ?? []), ...findings.flatMap((f) => f.evidence_ids), ...(issue ? [`EV-JIRA-${issue.jira_issue_key}`] : []), ...(pr ? [`EV-PR-${pr.pr_id}`] : []), ...(decision ? [`EV-DEC-${decision.version_id}`] : [])])];
  const evidence = evIds.map((id) => ws.evidenceById.get(id)).filter((e) => !!e).slice(0, 6);
  const other = (r: (typeof rels)[number]) => (r.from_id === node.id ? r.to_id : r.from_id);
  return (
    <Card className="max-h-[620px] overflow-auto" >
      <div className="border-b border-line p-4">
        <div className="flex items-center justify-between"><Badge tone="indigo">{kindMeta[node.kind].label}</Badge><Badge>{node.status}</Badge></div>
        <h2 className="mt-2 font-mono text-sm" data-testid="node-detail-title">{node.id}</h2>
        <p className="mt-1 text-[13px] text-ink-muted">{issue?.description ?? node.subtitle}</p>
        {pr && <p className="mt-1 text-xs text-ink-muted">{pr.repository}, {pr.title}</p>}
        {url && <div className="mt-2"><SourceUrl url={url} simulated={simulated} /></div>}
      </div>
      <div className="space-y-4 p-4">
        {showImpact && impactItem && (
          <div className="rounded-md border border-warn/30 bg-warn/10 p-3 text-xs"><ClassBadge c={impactItem.classification} /><p className="mt-2">{impactItem.reason}</p><p className="mt-1 text-ink-muted">Action: {impactItem.recommended_action}</p></div>
        )}
        {findings.length > 0 && (
          <div><h3 className="mb-1.5 text-xs font-semibold text-ink-muted">Drift findings</h3>
            <ul className="space-y-1.5">{findings.map((f) => <li key={f.finding_id}><Link className="flex items-center gap-2 hover:underline" to={`/drift?finding=${encodeURIComponent(f.finding_id)}`}><ClassBadge c={f.classification} /><span className="font-mono text-xs">{f.decision_version_id}</span></Link></li>)}</ul></div>
        )}
        <div><h3 className="mb-1.5 text-xs font-semibold text-ink-muted">Relationships ({rels.length})</h3>
          {rels.length === 0 ? <p className="text-xs text-ink-muted">No relationships were supplied for this node.</p> : (
            <ul className="space-y-2">
              {rels.map((r) => (
                <li key={`${r.from_id}${r.relation_type}${r.to_id}`} className="rounded-md border border-line bg-base p-2 text-xs">
                  <div className="flex flex-wrap items-center gap-1.5"><span className="text-ink-muted">{r.from_id === node.id ? 'to' : 'from'}</span><button onClick={() => onSelect(other(r))} className="font-mono text-[#9da2ff] hover:underline">{other(r)}</button><span className="text-ink-faint">({r.relation_type.replace(/_/g, ' ')})</span><VerificationBadge status={r.verification_status} /></div>
                  <p className="mt-1 text-ink-muted">{r.provenance}</p>
                  <div className="mt-1"><Confidence value={r.confidence} /></div>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div><h3 className="mb-1.5 text-xs font-semibold text-ink-muted">Evidence</h3>
          {evidence.length === 0 ? <p className="text-xs text-ink-muted">No evidence is attached to this node.</p> : <div className="space-y-2">{evidence.map((e) => <EvidenceCard key={e!.evidence_id} evidence={e!} onOpen={() => (window.location.hash = `#/evidence?evidence=${encodeURIComponent(e!.evidence_id)}`)} />)}</div>}
        </div>
      </div>
    </Card>
  );
}
