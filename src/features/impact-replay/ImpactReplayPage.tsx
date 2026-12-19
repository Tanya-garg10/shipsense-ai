import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, Download, ClipboardCopy } from 'lucide-react';
import { useWorkspace } from '../../app/workspace';
import { Badge, Card, CardHeader, ClassBadge, Confidence, EmptyState, ErrorState, EvidenceCard, PageHeader, SearchInput, Select, Stat, VerificationBadge } from '../../components/ui';
import { ImpactReplayError, impactReportToMarkdown, runImpactReplay } from '../../intelligence/impact-engine';
import { activeVersion, pendingVersion, versionsByDecision } from '../../intelligence/graph-utils';
import type { AffectedItem, ImpactClassification } from '../../types/schemas';
import { classificationLabel } from '../../utils/format';

const workLabel = { completed: 'Completed', active: 'Active', not_started: 'Not started', not_applicable: 'n/a' } as const;

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

export function ImpactReplayPage() {
  const ws = useWorkspace();
  const snap = ws.snapshot!;
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const groups = useMemo(() => [...versionsByDecision(snap.decisions).entries()].filter(([, v]) => v.length > 1), [snap.decisions]);
  const [cls, setCls] = useState<'impacted' | 'all' | ImpactClassification>('impacted');
  const [work, setWork] = useState<'all' | AffectedItem['work_state']>('all');
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<string | null>(null);

  if (groups.length === 0)
    return (<><PageHeader title="Decision impact replay" /><EmptyState title="Impact replay needs two versions of a decision" body="When a Confluence decision page changes, ShipSense compares the previous and updated versions and traces the work that may be affected. No decision in this project has more than one version yet." /></>);

  const decisionId = params.get('decision') && groups.some(([id]) => id === params.get('decision')) ? params.get('decision')! : groups[0][0];
  const versions = groups.find(([id]) => id === decisionId)![1];
  const defaultFrom = activeVersion(versions).version;
  const defaultTo = pendingVersion(versions)?.version ?? versions[versions.length - 1].version;
  const from = Number(params.get('from') ?? (defaultFrom === defaultTo ? versions[0].version : defaultFrom));
  const to = Number(params.get('to') ?? defaultTo);
  const set = (patch: Record<string, string>) => setParams({ decision: decisionId, from: String(from), to: String(to), ...patch });

  let report = null as ReturnType<typeof runImpactReplay> | null;
  let error: string | null = null;
  try {
    report = runImpactReplay(snap, decisionId, from, to, ws.pendingReports.find((p) => p.decisionId === decisionId)?.report?.generated_at);
  } catch (e) {
    error = e instanceof ImpactReplayError ? e.message : 'The impact report could not be generated.';
  }
  const vOpts = versions.map((v) => ({ value: String(v.version), label: `v${v.version} (${v.status})` }));
  const items = (report?.affected_items ?? []).filter((a) => (cls === 'impacted' ? a.classification !== 'no_known_impact' : cls === 'all' || a.classification === cls) && (work === 'all' || a.work_state === work) && `${a.item_id} ${a.summary}`.toLowerCase().includes(q.toLowerCase()));
  const selected = report?.affected_items.find((a) => a.item_id === sel) ?? items[0] ?? null;

  return (
    <>
      <PageHeader title="Decision impact replay" subtitle="Replays a decision change over the lineage graph to find work that may need revalidation or changes. Impact is a prompt to verify, not a claim that work is broken." right={report && (
        <div className="flex gap-2">
          <button onClick={() => { navigator.clipboard?.writeText(impactReportToMarkdown(report!)); ws.logActivity(`Impact report ${report!.report_id} copied as Markdown`); }} className="flex items-center gap-1.5 rounded-md border border-line px-3 py-1.5 text-xs hover:bg-white/5"><ClipboardCopy size={13} aria-hidden /> Copy Markdown</button>
          <button onClick={() => { download(`${report!.report_id}.md`, impactReportToMarkdown(report!), 'text/markdown'); ws.logActivity(`Impact report ${report!.report_id} downloaded`); }} className="flex items-center gap-1.5 rounded-md border border-line px-3 py-1.5 text-xs hover:bg-white/5"><Download size={13} aria-hidden /> Markdown</button>
          <button onClick={() => download(`${report!.report_id}.json`, JSON.stringify(report, null, 2), 'application/json')} className="flex items-center gap-1.5 rounded-md border border-line px-3 py-1.5 text-xs hover:bg-white/5"><Download size={13} aria-hidden /> JSON</button>
        </div>
      )} />
      <div className="mb-4 grid gap-2 sm:grid-cols-[220px_160px_160px]">
        <Select label="Decision" value={decisionId} onChange={(v) => setParams({ decision: v })} options={groups.map(([id]) => ({ value: id, label: id }))} />
        <Select label="Previous version" value={String(from)} onChange={(v) => set({ from: v })} options={vOpts} />
        <Select label="Updated version" value={String(to)} onChange={(v) => set({ to: v })} options={vOpts} />
      </div>
      {error && <ErrorState title="Impact replay could not run" message={error} />}
      {report && (
        <>
          <Card className="mb-4">
            <CardHeader title={`${decisionId}: v${report.previous_version} to v${report.current_version}`} hint={`Report ${report.report_id}`} />
            <div className="grid gap-3 p-4 md:grid-cols-[1fr_auto_1fr] md:items-center">
              <blockquote className="rounded-md border-l-2 border-ink-faint bg-base p-3"><div className="text-[11px] text-ink-faint">Previous</div>{report.statement_change.previous}</blockquote>
              <ArrowRight className="mx-auto hidden text-ink-faint md:block" size={18} aria-hidden />
              <blockquote className="rounded-md border-l-2 border-accent bg-base p-3"><div className="text-[11px] text-ink-faint">Updated</div>{report.statement_change.current}</blockquote>
            </div>
            <div className="border-t border-line p-4">
              <h3 className="mb-2 text-xs font-semibold text-ink-muted">Changed requirements ({report.changed_requirements.length})</h3>
              {report.changed_requirements.length === 0 ? <p className="text-xs text-ink-muted">No requirement text or checks changed between these versions.</p> : (
                <ul className="space-y-2">{report.changed_requirements.map((c) => (
                  <li key={c.requirement_id} className="rounded-md border border-line bg-base p-3 text-xs">
                    <div className="mb-1 flex items-center gap-2"><span className="font-mono">{c.requirement_id}</span><Badge tone={c.change_type === 'added' ? 'green' : c.change_type === 'removed' ? 'red' : 'amber'}>{c.change_type}</Badge></div>
                    {c.previous_text && c.change_type !== 'added' && <p className="text-ink-faint line-through">{c.previous_text}</p>}
                    {c.current_text && <p>{c.current_text}</p>}
                  </li>
                ))}</ul>
              )}
            </div>
          </Card>
          {report.warnings.length > 0 && <div role="status" className="mb-4 rounded-md border border-warn/30 bg-warn/10 p-3 text-xs">{report.warnings.map((w) => <p key={w}>{w}</p>)}</div>}
          <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <Stat label="Directly affected" value={report.summary.directly_affected} tone={report.summary.directly_affected ? 'red' : 'green'} />
            <Stat label="Potentially affected" value={report.summary.potentially_affected} tone={report.summary.potentially_affected ? 'amber' : 'green'} />
            <Stat label="Requires verification" value={report.summary.requires_verification} />
            <Stat label="Completed work to revalidate" value={report.summary.completed_needing_revalidation} hint="Jira issues marked Done" />
            <Stat label="Active work to change" value={report.summary.active_needing_changes} hint="Jira issues in progress or review" />
          </div>
          <div className="mb-3 grid gap-2 sm:grid-cols-[1fr_220px_160px]">
            <SearchInput value={q} onChange={setQ} placeholder="Search affected items" label="Search affected items" />
            <Select label="Classification" value={cls} onChange={setCls} options={[{ value: 'impacted', label: 'Needs review (default)' }, { value: 'all', label: 'All items' }, { value: 'directly_affected', label: 'Directly affected' }, { value: 'potentially_affected', label: 'Potentially affected' }, { value: 'requires_verification', label: 'Requires verification' }, { value: 'no_known_impact', label: 'No known impact' }]} />
            <Select label="Work state" value={work} onChange={setWork} options={[{ value: 'all', label: 'Any work state' }, { value: 'completed', label: 'Completed' }, { value: 'active', label: 'Active' }, { value: 'not_started', label: 'Not started' }]} />
          </div>
          <div className="grid gap-4 xl:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]">
            <Card className="overflow-x-auto">
              {items.length === 0 ? <div className="p-4"><EmptyState title="No items match" body="Adjust the filters to see other items." /></div> : (
                <table className="w-full text-left text-xs" aria-label="Affected items">
                  <thead className="border-b border-line text-ink-faint"><tr><th className="px-3 py-2 font-medium">Item</th><th className="px-3 py-2 font-medium">Impact</th><th className="px-3 py-2 font-medium">Status</th><th className="px-3 py-2 font-medium">Link</th></tr></thead>
                  <tbody className="divide-y divide-line">
                    {items.map((a) => (
                      <tr key={a.item_id} onClick={() => setSel(a.item_id)} className={`cursor-pointer hover:bg-white/[0.03] ${selected?.item_id === a.item_id ? 'bg-accent/10' : ''}`}>
                        <td className="px-3 py-2"><button className="text-left" onClick={() => setSel(a.item_id)}><span className="font-mono">{a.item_id}</span><div className="max-w-[220px] truncate text-ink-muted">{a.summary}</div></button></td>
                        <td className="px-3 py-2"><ClassBadge c={a.classification} /></td>
                        <td className="px-3 py-2">{a.current_status}<div className="text-ink-faint">{workLabel[a.work_state]}</div></td>
                        <td className="px-3 py-2"><VerificationBadge status={a.relationship_verified ? 'verified' : 'unverified'} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
            {selected ? (
              <Card>
                <CardHeader title={<span className="flex items-center gap-2"><span className="font-mono">{selected.item_id}</span><ClassBadge c={selected.classification} /></span>} hint={`${selected.item_type.replace('_', ' ')}: ${selected.summary}`} right={<Confidence value={selected.confidence} />} />
                <div className="space-y-4 p-4 text-[13px]">
                  <div><h4 className="text-xs font-semibold text-ink-muted">Relationship to the changed decision</h4><p className="mt-1">{selected.relationship}</p>
                    {selected.relationship_path.length > 0 && <p className="mt-1 font-mono text-xs text-ink-muted" aria-label="Relationship path">{selected.relationship_path.join(' > ')}</p>}
                    <p className="mt-1 text-xs text-ink-faint">{selected.relationship_verified ? 'Every link on this path is verified.' : 'At least one link on this path is inferred or unverified.'}</p></div>
                  <div><h4 className="text-xs font-semibold text-ink-muted">Reason for impact</h4><p className="mt-1">{selected.reason}</p></div>
                  <div><h4 className="text-xs font-semibold text-ink-muted">Recommended action</h4><p className="mt-1">{selected.recommended_action}</p></div>
                  <div><h4 className="mb-1.5 text-xs font-semibold text-ink-muted">Evidence ({selected.evidence_ids.length})</h4>
                    {selected.evidence_ids.length === 0 ? <p className="text-xs text-ink-muted">No evidence is attached. {classificationLabel(selected.classification)} here rests on the absence of supplied relationships.</p> : <div className="space-y-2">{selected.evidence_ids.map((id) => ws.evidenceById.get(id)).filter((e) => !!e).map((e) => <EvidenceCard key={e!.evidence_id} evidence={e!} onOpen={(id) => nav(`/evidence?evidence=${encodeURIComponent(id)}`)} />)}</div>}
                  </div>
                </div>
              </Card>
            ) : null}
          </div>
        </>
      )}
    </>
  );
}
