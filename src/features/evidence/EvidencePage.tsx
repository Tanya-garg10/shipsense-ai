import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useWorkspace } from '../../app/workspace';
import { Badge, Card, CardHeader, ClassBadge, Confidence, DiffView, EmptyState, PageHeader, SearchInput, Select, SourceUrl, VerificationBadge } from '../../components/ui';
import type { Evidence } from '../../types/schemas';
import { shortDate } from '../../utils/format';

export function EvidencePage() {
  const ws = useWorkspace();
  const snap = ws.snapshot!;
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState('');
  const [type, setType] = useState<'all' | Evidence['source_type']>('all');
  const [origin, setOrigin] = useState<'all' | 'provider' | 'derived'>('all');
  const list = useMemo(() => ws.evidence.filter((e) => (type === 'all' || e.source_type === type) && (origin === 'all' || (e.origin ?? 'provider') === origin) && `${e.source_id} ${e.snippet} ${e.evidence_id}`.toLowerCase().includes(q.toLowerCase())), [ws.evidence, q, type, origin]);
  const selected = ws.evidenceById.get(params.get('evidence') ?? '') ?? list[0] ?? null;

  if (ws.evidence.length === 0) return (<><PageHeader title="Evidence" /><EmptyState title="No evidence supplied" body="Evidence is the Confluence, Jira and Bitbucket text that every finding and impact item points back to. None has been supplied for this project." /></>);

  return (
    <>
      <PageHeader title="Evidence inspector" subtitle="Every finding and relationship links back to the source text shown here. Derived evidence is a verbatim line extracted from a supplied diff." />
      <div className="mb-3 grid gap-2 sm:grid-cols-[1fr_170px_170px]">
        <SearchInput value={q} onChange={setQ} placeholder="Search evidence" label="Search evidence" />
        <Select label="Source" value={type} onChange={setType} options={[{ value: 'all', label: 'All sources' }, { value: 'confluence', label: 'Confluence' }, { value: 'jira', label: 'Jira' }, { value: 'bitbucket', label: 'Bitbucket' }]} />
        <Select label="Origin" value={origin} onChange={setOrigin} options={[{ value: 'all', label: 'Any origin' }, { value: 'provider', label: 'Supplied' }, { value: 'derived', label: 'Derived from diff' }]} />
      </div>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,4fr)_minmax(0,7fr)]">
        <Card className="max-h-[70vh] overflow-auto">
          {list.length === 0 ? <div className="p-4"><EmptyState title="No evidence matches" body="Adjust the search or filters." /></div> : (
            <ul className="divide-y divide-line" aria-label="Evidence list">
              {list.map((e) => (
                <li key={e.evidence_id}>
                  <button onClick={() => setParams({ evidence: e.evidence_id })} aria-current={selected?.evidence_id === e.evidence_id} className={`block w-full px-4 py-3 text-left hover:bg-white/[0.03] ${selected?.evidence_id === e.evidence_id ? 'bg-accent/10' : ''}`}>
                    <div className="flex items-center gap-2"><Badge tone={e.source_type === 'bitbucket' ? 'sky' : e.source_type === 'jira' ? 'indigo' : 'slate'}>{e.source_type}</Badge><span className="truncate font-mono text-xs">{e.source_id}</span></div>
                    <p className="mt-1 line-clamp-2 text-xs text-ink-muted">{e.snippet}</p>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
        {selected && <EvidenceDetail evidence={selected} simulated={snap.project.data_source === 'simulated'} />}
      </div>
    </>
  );
}

function EvidenceDetail({ evidence: e, simulated }: { evidence: Evidence; simulated: boolean }) {
  const ws = useWorkspace();
  const snap = ws.snapshot!;
  const usedBy = ws.findings.filter((f) => f.evidence_ids.includes(e.evidence_id));
  const rels = snap.relationships.filter((r) => r.evidence_ids?.includes(e.evidence_id));
  const impact = ws.pendingReports.flatMap((p) => (p.report?.affected_items ?? []).filter((a) => a.evidence_ids.includes(e.evidence_id)).map((a) => ({ a, report: p.report!.report_id })));
  const decision = snap.decisions.find((d) => e.evidence_id === `EV-DEC-${d.version_id}`);
  const issue = snap.issues.find((i) => e.source_id === i.jira_issue_key);
  const pr = snap.pull_requests.find((p) => p.pr_id === e.source_id);
  const hl = e.line_reference?.match(/^(.+):(\d+) \(/);
  return (
    <Card>
      <CardHeader title={<span className="font-mono text-xs">{e.evidence_id}</span>} hint={`${e.source_type} source, ${shortDate(e.timestamp)}`} right={<div className="flex items-center gap-2">{e.origin === 'derived' ? <Badge title="Extracted by the drift engine from a supplied diff">derived</Badge> : <Badge tone="indigo">supplied</Badge>}<Confidence value={e.confidence} /></div>} />
      <div className="space-y-5 p-4 text-[13px]">
        <div><h4 className="text-xs font-semibold text-ink-muted">Snippet</h4><pre className="mt-1 whitespace-pre-wrap break-words rounded bg-base p-3 font-mono text-xs">{e.snippet}</pre><p className="mt-1 text-xs text-ink-faint">Location: {e.line_reference ?? 'not specified'}</p></div>
        <div><h4 className="text-xs font-semibold text-ink-muted">Source URL</h4><div className="mt-1"><SourceUrl url={e.source_url} simulated={simulated} /></div></div>

        <div><h4 className="text-xs font-semibold text-ink-muted">Source context</h4>
          {decision && <div className="mt-1 space-y-1"><p>Confluence decision <span className="font-mono">{decision.version_id}</span> <Badge>{decision.status}</Badge></p><p className="text-ink-muted">{decision.title}</p><ul className="list-disc pl-5 text-xs text-ink-muted">{decision.requirements.map((r) => <li key={r.requirement_id}><span className="font-mono">{r.requirement_id}</span> {r.text}</li>)}</ul></div>}
          {issue && <div className="mt-1 space-y-1"><p>Jira issue <span className="font-mono">{issue.jira_issue_key}</span> <Badge>{issue.status}</Badge></p><p className="text-ink-muted">{issue.summary}</p><p className="text-xs text-ink-faint">Linked decisions: {issue.decision_ids.join(', ') || 'none'}. Depends on: {issue.dependencies.join(', ') || 'none'}.</p></div>}
          {pr && <div className="mt-1 space-y-2"><p>Pull request <span className="font-mono">{pr.pr_id}</span> in {pr.repository} <Badge>{pr.status}</Badge></p><p className="text-ink-muted">{pr.title}</p><p className="text-xs text-ink-faint">Jira: {pr.jira_issue_keys.join(', ') || 'none linked'}. Diff reference: <span className="font-mono">{pr.diff_reference}</span></p><DiffView diff={pr.diff_content} highlight={hl ? [{ file: hl[1], line: Number(hl[2]) }] : []} /></div>}
          {!decision && !issue && !pr && <p className="mt-1 text-xs text-ink-muted">This evidence comes from a source page or file that is not modelled as a decision, issue or pull request.</p>}
        </div>

        <div><h4 className="mb-1.5 text-xs font-semibold text-ink-muted">Used by</h4>
          {usedBy.length + rels.length + impact.length === 0 ? <p className="text-xs text-ink-muted">Nothing cites this evidence yet.</p> : (
            <ul className="space-y-2 text-xs">
              {usedBy.map((f) => <li key={f.finding_id} className="flex items-center gap-2"><ClassBadge c={f.classification} /><Link className="hover:underline" to={`/drift?finding=${encodeURIComponent(f.finding_id)}`}>Finding {f.affected_item_id}{f.pr_id ? ` / ${f.pr_id}` : ''}</Link></li>)}
              {rels.map((r) => <li key={`${r.from_id}${r.to_id}`} className="rounded border border-line bg-base p-2"><div className="flex items-center gap-2"><span className="font-mono">{r.from_id} to {r.to_id}</span><VerificationBadge status={r.verification_status} /></div><p className="mt-1 text-ink-muted">Provenance: {r.provenance}</p></li>)}
              {impact.map(({ a, report }) => <li key={a.item_id + report} className="flex items-center gap-2"><ClassBadge c={a.classification} /><Link className="hover:underline" to="/impact">{a.item_id} in {report}</Link></li>)}
            </ul>
          )}
        </div>
      </div>
    </Card>
  );
}
