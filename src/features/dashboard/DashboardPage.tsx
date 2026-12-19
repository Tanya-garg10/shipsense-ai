import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Cell, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Activity, GitPullRequestDraft } from 'lucide-react';
import { useWorkspace } from '../../app/workspace';
import { Badge, Card, CardHeader, ClassBadge, EmptyState, PageHeader, Select, SimBadge, Stat } from '../../components/ui';
import { computeDashboardStats } from './stats';
import { classificationLabel, shortDate, timeAgo } from '../../utils/format';
import type { DriftClassification } from '../../types/schemas';

const classColor: Record<DriftClassification, string> = { confirmed_mismatch: '#f06a6a', potential_drift: '#f5b041', needs_human_verification: '#4b8df8', no_detected_drift: '#34d399' };
const axis = { stroke: '#5d6788', fontSize: 11 };

export function DashboardPage() {
  const ws = useWorkspace();
  const snap = ws.snapshot!;
  const stats = useMemo(() => computeDashboardStats(snap, ws.findings, ws.pendingReports.flatMap((p) => (p.report ? [p.report] : []))), [snap, ws.findings, ws.pendingReports]);
  const [filter, setFilter] = useState<'attention' | DriftClassification>('attention');

  if (snap.decisions.length === 0)
    return (
      <>
        <PageHeader title={snap.project.name} subtitle={snap.project.description} right={snap.project.data_source === 'simulated' ? <SimBadge /> : undefined} />
        <EmptyState title="No engineering decisions yet" body="This project has no decisions from Confluence. Once the integration supplies decision pages, ShipSense links them to Jira issues and pull requests and starts checking for drift." />
      </>
    );

  const attention = ws.findings
    .filter((f) => (filter === 'attention' ? f.classification !== 'no_detected_drift' : f.classification === filter))
    .sort((a, b) => b.confidence - a.confidence);
  const chart = (Object.keys(classColor) as DriftClassification[]).map((c) => ({ name: classificationLabel(c), value: stats.findingsByClass[c], key: c }));
  const pending = ws.pendingReports.filter((p) => p.report);
  const impactHint = pending.length ? `From ${pending.map((p) => `${p.decisionId} v${p.report!.previous_version} to v${p.report!.current_version}`).join(', ')}` : 'No pending decision changes';

  return (
    <>
      <PageHeader title={snap.project.name} subtitle={`Every number below is calculated from the ${snap.project.data_source === 'simulated' ? 'simulated ' : ''}decisions, issues and pull requests in this project.`} right={snap.project.data_source === 'simulated' ? <SimBadge /> : undefined} />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <Stat label="Engineering decisions" value={stats.totalDecisions} hint={`${snap.decisions.length} versions in total`} to="/decisions" />
        <Stat label="Decisions requiring attention" value={stats.decisionsNeedingAttention.length} hint={stats.decisionsNeedingAttention.join(', ') || 'None'} tone={stats.decisionsNeedingAttention.length ? 'amber' : 'green'} to="/decisions" />
        <Stat label="Detected drift findings" value={stats.driftFindings} hint={`${stats.findingsByClass.confirmed_mismatch} confirmed, ${stats.findingsByClass.potential_drift} potential, ${stats.findingsByClass.needs_human_verification} to verify`} tone={stats.driftFindings ? 'amber' : 'green'} to="/drift" />
        <Stat label="Potentially impacted tasks" value={stats.impactedTasks} hint={impactHint} tone={stats.impactedTasks ? 'amber' : 'green'} to="/impact" />
        <Stat label="Project health" value={stats.healthScore === null ? 'n/a' : `${stats.healthScore}%`} hint={stats.healthDetail} tone={stats.healthScore === null ? undefined : stats.healthScore >= 70 ? 'green' : 'amber'} />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader title="Findings by classification" hint={`Comparisons against ${ws.evaluateAgainst === 'approved' ? 'approved' : 'latest'} decision versions`} />
          <div className="h-56 p-3" aria-label="Findings by classification chart">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chart} margin={{ left: -20 }}>
                <CartesianGrid stroke="#252f55" vertical={false} />
                <XAxis dataKey="name" tick={axis} tickLine={false} />
                <YAxis allowDecimals={false} tick={axis} tickLine={false} axisLine={false} />
                <Tooltip cursor={{ fill: 'rgba(255,255,255,0.04)' }} contentStyle={{ background: '#182042', border: '1px solid #252f55', borderRadius: 6, fontSize: 12 }} />
                <Bar dataKey="value" name="Findings" radius={[3, 3, 0, 0]}>
                  {chart.map((c) => <Cell key={c.key} fill={classColor[c.key]} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card>
          <CardHeader title="Impacted Jira work by state" hint={pending.length ? 'Completed work needs revalidation, active work may need changes' : 'No pending decision change to replay'} />
          <div className="h-56 p-3" aria-label="Impacted work chart">
            {pending.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={stats.impactByState} margin={{ left: -20 }}>
                  <CartesianGrid stroke="#252f55" vertical={false} />
                  <XAxis dataKey="name" tick={axis} tickLine={false} />
                  <YAxis allowDecimals={false} tick={axis} tickLine={false} axisLine={false} />
                  <Tooltip cursor={{ fill: 'rgba(255,255,255,0.04)' }} contentStyle={{ background: '#182042', border: '1px solid #252f55', borderRadius: 6, fontSize: 12 }} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="completed" name="Completed (revalidate)" stackId="a" fill="#6d73f5" />
                  <Bar dataKey="active" name="Active (change)" stackId="a" fill="#4b8df8" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <EmptyState title="Nothing to replay" body="Impact replay runs when a decision has a version newer than the approved one." />
            )}
          </div>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Needs attention" hint="Highest confidence first" right={<div className="w-44"><Select label="Filter findings" value={filter} onChange={setFilter} options={[{ value: 'attention', label: 'All needing attention' }, { value: 'confirmed_mismatch', label: 'Confirmed mismatch' }, { value: 'potential_drift', label: 'Potential drift' }, { value: 'needs_human_verification', label: 'Needs verification' }, { value: 'no_detected_drift', label: 'No detected drift' }]} /></div>} />
          {attention.length === 0 ? (
            <div className="p-4"><EmptyState title="No findings match" body="Change the filter to see other classifications." /></div>
          ) : (
            <ul className="divide-y divide-line">
              {attention.map((f) => (
                <li key={f.finding_id}>
                  <Link to={`/drift?finding=${encodeURIComponent(f.finding_id)}`} className="flex items-start gap-3 px-4 py-3 hover:bg-white/[0.03]">
                    <ClassBadge c={f.classification} />
                    <div className="min-w-0 flex-1">
                      <div className="font-mono text-xs">{f.affected_item_id}{f.pr_id ? ` / ${f.pr_id}` : ''} <span className="text-ink-faint">against {f.decision_version_id}</span></div>
                      <p className="mt-0.5 text-xs text-ink-muted">{f.explanation}</p>
                    </div>
                    <span className="text-xs tabular-nums text-ink-muted">{Math.round(f.confidence * 100)}%</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <div className="space-y-4">
          <Card>
            <CardHeader title="Recent decision changes" />
            <ul className="divide-y divide-line">
              {stats.recentChanges.map((c) => (
                <li key={`${c.decision_id}-${c.version}`} className="flex items-start gap-3 px-4 py-3">
                  <GitPullRequestDraft size={15} className="mt-0.5 text-ink-faint" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <Link to={`/decisions?select=${c.decision_id}`} className="font-mono text-xs hover:underline">{c.decision_id} v{c.version}</Link>
                    <p className="truncate text-xs text-ink-muted">{c.title}</p>
                    <p className="text-xs text-ink-faint">{shortDate(c.updated_at)}{c.changed !== null ? `, ${c.changed} requirement${c.changed === 1 ? '' : 's'} changed` : ''}</p>
                  </div>
                  <Badge tone={c.status === 'approved' ? 'green' : 'amber'}>{c.status}</Badge>
                </li>
              ))}
            </ul>
          </Card>
          <Card>
            <CardHeader title="Recent analysis activity" right={<button onClick={() => { ws.rerunAnalysis(); }} className="rounded border border-line px-2 py-1 text-xs hover:bg-white/5">Re-run analysis</button>} />
            <ul className="max-h-60 divide-y divide-line overflow-auto">
              {ws.activity.map((a) => (
                <li key={a.id} className="flex gap-2 px-4 py-2.5 text-xs">
                  <Activity size={13} className="mt-0.5 shrink-0 text-ink-faint" aria-hidden />
                  <span className="flex-1 text-ink-muted">{a.message}</span>
                  <span className="shrink-0 text-ink-faint">{timeAgo(a.at)}</span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}
