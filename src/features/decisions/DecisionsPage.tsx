import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useWorkspace } from '../../app/workspace';
import { Badge, Card, CardHeader, ClassBadge, EmptyState, PageHeader, SearchInput, Select, SourceUrl } from '../../components/ui';
import { activeVersion, versionsByDecision } from '../../intelligence/graph-utils';
import { compareDecisionVersions } from '../../intelligence/impact-engine';
import { shortDate } from '../../utils/format';
import type { EngineeringDecision } from '../../types/schemas';

const statusTone = { approved: 'green', proposed: 'amber', draft: 'slate', superseded: 'slate' } as const;
const changeTone = { added: 'green', removed: 'red', modified: 'amber', unchanged: 'slate' } as const;

export function DecisionsPage() {
  const ws = useWorkspace();
  const snap = ws.snapshot!;
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<'all' | EngineeringDecision['status']>('all');
  const groups = useMemo(() => versionsByDecision(snap.decisions), [snap.decisions]);
  const list = [...groups.values()]
    .map((v) => ({ versions: v, latest: v[v.length - 1], active: activeVersion(v) }))
    .filter((g) => (status === 'all' || g.versions.some((v) => v.status === status)) && `${g.latest.decision_id} ${g.latest.title} ${g.latest.statement}`.toLowerCase().includes(q.toLowerCase()));
  const selectedId = params.get('select') ?? list[0]?.latest.decision_id;
  const group = selectedId ? groups.get(selectedId) : undefined;
  const [versionPick, setVersionPick] = useState<number | null>(null);
  const shown = group ? group.find((v) => v.version === versionPick) ?? activeVersion(group) : null;
  const previous = shown && shown.previous_version_id ? snap.decisions.find((d) => d.version_id === shown.previous_version_id) : null;

  if (!groups.size) return (<><PageHeader title="Decisions" /><EmptyState title="No engineering decisions yet" body="Decisions appear here once the Confluence integration supplies them." /></>);

  const issues = shown ? snap.issues.filter((i) => i.decision_ids.includes(shown.decision_id)) : [];
  return (
    <>
      <PageHeader title="Engineering decisions" subtitle="Decisions from Confluence with their version history, checkable requirements and linked Jira work." />
      <div className="grid gap-4 xl:grid-cols-[360px_1fr]">
        <div className="space-y-3">
          <SearchInput value={q} onChange={setQ} placeholder="Filter decisions" label="Filter decisions" />
          <Select label="Status" value={status} onChange={setStatus} options={[{ value: 'all', label: 'All statuses' }, { value: 'approved', label: 'Approved' }, { value: 'proposed', label: 'Proposed' }, { value: 'draft', label: 'Draft' }, { value: 'superseded', label: 'Superseded' }]} />
          {list.length === 0 && <EmptyState title="No decisions match" body="Clear the filters to see all decisions." />}
          <ul className="space-y-2">
            {list.map((g) => {
              const attention = ws.findings.filter((f) => f.decision_id === g.latest.decision_id && f.classification !== 'no_detected_drift').length;
              return (
                <li key={g.latest.decision_id}>
                  <button onClick={() => { setParams({ select: g.latest.decision_id }); setVersionPick(null); }} aria-current={selectedId === g.latest.decision_id} className={`w-full rounded-lg border p-3 text-left ${selectedId === g.latest.decision_id ? 'border-accent bg-accent/10' : 'border-line bg-surface hover:border-accent/50'}`}>
                    <div className="flex items-center justify-between"><span className="font-mono text-xs">{g.latest.decision_id}</span><Badge tone={statusTone[g.active.status]}>v{g.active.version} {g.active.status}</Badge></div>
                    <div className="mt-1 text-[13px] font-medium">{g.latest.title}</div>
                    <div className="mt-2 flex gap-2 text-xs text-ink-muted">
                      <span>{g.versions.length} version{g.versions.length > 1 ? 's' : ''}</span>
                      {g.latest.version > g.active.version && <Badge tone="amber">v{g.latest.version} pending</Badge>}
                      {attention > 0 && <Badge tone="red">{attention} to review</Badge>}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        {shown && group && (
          <Card>
            <CardHeader title={<span><span className="font-mono">{shown.decision_id}</span> {shown.title}</span>} hint={`Version ${shown.version} updated ${shortDate(shown.updated_at)}`} right={<Link to={`/impact?decision=${shown.decision_id}`} className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent/90">Open impact replay</Link>} />
            <div className="space-y-5 p-4">
              <div role="tablist" aria-label="Decision versions" className="flex gap-1">
                {group.map((v) => (
                  <button key={v.version_id} role="tab" aria-selected={v.version === shown.version} onClick={() => setVersionPick(v.version)} className={`rounded-md px-3 py-1 text-xs ${v.version === shown.version ? 'bg-accent/30 text-white' : 'border border-line text-ink-muted hover:bg-white/5'}`}>
                    v{v.version} <span className="opacity-70">{v.status}</span>
                  </button>
                ))}
              </div>
              <blockquote className="rounded-md border-l-2 border-accent bg-base p-3 text-[15px]">{shown.statement}</blockquote>
              <div className="text-xs text-ink-muted">Source: <SourceUrl url={shown.source_url} simulated={snap.project.data_source === 'simulated'} /></div>

              <div>
                <h3 className="mb-2 text-xs font-semibold text-ink-muted">Requirements{previous ? ` (compared with v${previous.version})` : ''}</h3>
                <div className="overflow-x-auto"><table className="w-full text-left text-xs">
                  <thead className="text-ink-faint"><tr><th className="py-1.5 pr-3 font-medium">Requirement</th><th className="py-1.5 pr-3 font-medium">Text</th><th className="py-1.5 pr-3 font-medium">Must match</th><th className="py-1.5 font-medium">Must not match</th></tr></thead>
                  <tbody className="divide-y divide-line align-top">
                    {(previous ? compareDecisionVersions(previous, shown) : shown.requirements.map((r) => ({ requirement_id: r.requirement_id, change_type: 'unchanged' as const, previous: null, current: r }))).map((c) => {
                      const r = c.current ?? c.previous!;
                      return (
                        <tr key={c.requirement_id}>
                          <td className="py-2 pr-3 font-mono">{c.requirement_id}{previous && <div className="mt-1"><Badge tone={changeTone[c.change_type]}>{c.change_type}</Badge></div>}</td>
                          <td className="py-2 pr-3">{c.change_type === 'modified' && c.previous && <div className="mb-1 text-ink-faint line-through">{c.previous.text}</div>}{r.text}</td>
                          <td className="py-2 pr-3 font-mono text-ink-muted">{r.required_patterns.join(', ') || 'none'}</td>
                          <td className="py-2 font-mono text-ink-muted">{r.forbidden_patterns.join(', ') || 'none'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table></div>
              </div>

              <div>
                <h3 className="mb-2 text-xs font-semibold text-ink-muted">Linked Jira issues</h3>
                {issues.length === 0 ? <p className="text-xs text-ink-muted">No Jira issues are linked to this decision.</p> : (
                  <ul className="divide-y divide-line rounded-md border border-line">
                    {issues.map((i) => {
                      const fs = ws.findings.filter((f) => f.affected_item_id === i.jira_issue_key && f.decision_id === shown.decision_id);
                      return (
                        <li key={i.jira_issue_key} className="flex items-center gap-3 px-3 py-2">
                          <Link to={`/lineage?select=${i.jira_issue_key}`} className="font-mono text-xs hover:underline">{i.jira_issue_key}</Link>
                          <span className="flex-1 truncate text-xs text-ink-muted">{i.summary}</span>
                          <Badge>{i.status}</Badge>
                          {fs.map((f) => <ClassBadge key={f.finding_id} c={f.classification} />)}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          </Card>
        )}
      </div>
    </>
  );
}
