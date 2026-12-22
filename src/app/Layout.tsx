import { useMemo, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import clsx from 'clsx';
import { Bell, FileSearch, GitBranch, LayoutDashboard, Menu, Network, Radar, Replace, ScrollText, Settings, X } from 'lucide-react';
import { useWorkspace } from './workspace';
import { Badge, SearchInput, Select, SimBadge } from '../components/ui';
import { classificationLabel } from '../utils/format';

const nav = [
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/decisions', label: 'Decisions', icon: ScrollText },
  { to: '/lineage', label: 'Lineage graph', icon: Network },
  { to: '/drift', label: 'Drift findings', icon: Radar },
  { to: '/impact', label: 'Impact replay', icon: Replace },
  { to: '/evidence', label: 'Evidence', icon: FileSearch },
  { to: '/settings', label: 'Settings', icon: Settings },
];

function GlobalSearch() {
  const ws = useWorkspace();
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const results = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t || !ws.snapshot) return [];
    const s = ws.snapshot;
    const r: { key: string; label: string; sub: string; to: string }[] = [];
    const seen = new Set<string>();
    for (const d of s.decisions) if (!seen.has(d.decision_id) && `${d.decision_id} ${d.title} ${d.statement}`.toLowerCase().includes(t)) { seen.add(d.decision_id); r.push({ key: d.decision_id, label: d.decision_id, sub: d.title, to: `/decisions?select=${d.decision_id}` }); }
    for (const i of s.issues) if (`${i.jira_issue_key} ${i.summary}`.toLowerCase().includes(t)) r.push({ key: i.jira_issue_key, label: i.jira_issue_key, sub: i.summary, to: `/lineage?select=${i.jira_issue_key}` });
    for (const p of s.pull_requests) if (`${p.pr_id} ${p.title} ${p.repository}`.toLowerCase().includes(t)) r.push({ key: p.pr_id, label: p.pr_id, sub: p.title, to: `/lineage?select=${p.pr_id}` });
    for (const f of ws.findings) if (f.classification !== 'no_detected_drift' && `${f.finding_id} ${f.explanation}`.toLowerCase().includes(t)) r.push({ key: f.finding_id, label: `Finding ${f.affected_item_id}`, sub: classificationLabel(f.classification), to: `/drift?finding=${encodeURIComponent(f.finding_id)}` });
    return r.slice(0, 8);
  }, [q, ws.snapshot, ws.findings]);
  return (
    <div className="relative w-full max-w-sm">
      <SearchInput value={q} onChange={setQ} placeholder="Search decisions, issues, pull requests" label="Search the project" />
      {q.trim() && (
        <ul role="listbox" aria-label="Search results" className="absolute z-30 mt-1 w-full overflow-hidden rounded-md border border-line bg-raised shadow-xl">
          {results.length === 0 && <li className="px-3 py-2 text-xs text-ink-muted">No matches in this project.</li>}
          {results.map((r) => (
            <li key={r.key}>
              <button className="flex w-full flex-col px-3 py-2 text-left hover:bg-white/5" onClick={() => { nav(r.to); setQ(''); }}>
                <span className="font-mono text-xs">{r.label}</span>
                <span className="truncate text-xs text-ink-muted">{r.sub}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Notifications() {
  const ws = useWorkspace();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const items = [
    ...ws.findings.filter((f) => f.classification !== 'no_detected_drift').map((f) => ({ key: f.finding_id, text: `${classificationLabel(f.classification)}: ${f.affected_item_id}${f.pr_id ? ` / ${f.pr_id}` : ''}`, to: `/drift?finding=${encodeURIComponent(f.finding_id)}` })),
    ...ws.pendingReports.filter((p) => p.report).map((p) => ({ key: `pending-${p.decisionId}`, text: `${p.decisionId} v${p.report!.current_version} awaiting approval: ${p.report!.summary.directly_affected + p.report!.summary.potentially_affected + p.report!.summary.requires_verification} items to review`, to: `/impact?decision=${p.decisionId}` })),
  ];
  return (
    <div className="relative">
      <button onClick={() => setOpen((o) => !o)} aria-label={`Notifications, ${items.length} items need attention`} aria-expanded={open} className="relative rounded-md border border-line p-2 hover:bg-white/5">
        <Bell size={15} />
        {items.length > 0 && <span className="absolute -right-1 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-accent px-1 text-[10px] font-semibold text-white">{items.length}</span>}
      </button>
      {open && (
        <div className="absolute right-0 z-30 mt-1 w-80 rounded-md border border-line bg-raised p-1 shadow-xl">
          <div className="px-3 py-2 text-xs font-medium text-ink-muted">Needs attention</div>
          {items.length === 0 && <p className="px-3 pb-3 text-xs text-ink-muted">Nothing needs attention right now.</p>}
          {items.map((i) => (
            <button key={i.key} onClick={() => { setOpen(false); nav(i.to); }} className="block w-full rounded px-3 py-2 text-left text-xs hover:bg-white/5">{i.text}</button>
          ))}
        </div>
      )}
    </div>
  );
}

export function Layout() {
  const ws = useWorkspace();
  const [menu, setMenu] = useState(false);
  const sidebar = (
    <nav aria-label="Main" className="flex h-full flex-col">
      <div className="flex items-center gap-2 px-4 py-4">
        <div className="grid h-7 w-7 place-items-center rounded-md bg-accent text-white"><GitBranch size={15} aria-hidden /></div>
        <div>
          <div className="text-sm font-semibold leading-4">ShipSense AI</div>
          <div className="text-[11px] text-ink-muted">When decisions change, know what breaks.</div>
        </div>
      </div>
      <ul className="mt-2 space-y-0.5 px-2">
        {nav.map(({ to, label, icon: Icon }) => (
          <li key={to}>
            <NavLink to={to} onClick={() => setMenu(false)} className={({ isActive }) => clsx('flex items-center gap-2.5 rounded-md px-3 py-2 text-[13px]', isActive ? 'bg-accent/20 font-medium text-white' : 'text-ink-muted hover:bg-white/5 hover:text-ink')}>
              <Icon size={15} aria-hidden /> {label}
            </NavLink>
          </li>
        ))}
      </ul>
      <div className="mt-auto space-y-2 border-t border-line p-4 text-xs text-ink-muted">
        <div>Data source: <span className="text-ink">{ws.providerId === 'mock' ? 'bundled fixtures' : 'Forge bridge'}</span></div>
        <div>AI explanations: <span className="text-ink">{ws.llm.available ? `${ws.llm.provider} (${ws.llm.model})` : 'rule-based only'}</span></div>
      </div>
    </nav>
  );
  return (
    <div className="flex h-full">
      <aside className="hidden w-60 shrink-0 border-r border-line bg-surface lg:block">{sidebar}</aside>
      {menu && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-black/60" onClick={() => setMenu(false)} />
          <aside className="relative h-full w-64 border-r border-line bg-surface">{sidebar}</aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex flex-wrap items-center gap-3 border-b border-line bg-surface/80 px-4 py-2.5">
          <button className="rounded-md border border-line p-2 lg:hidden" aria-label={menu ? 'Close menu' : 'Open menu'} onClick={() => setMenu((m) => !m)}>{menu ? <X size={15} /> : <Menu size={15} />}</button>
          <div className="w-48"><Select label="Project" value={ws.projectId} onChange={ws.setProjectId} options={ws.projects.length ? ws.projects.map((p) => ({ value: p.project_id, label: p.name })) : [{ value: ws.projectId, label: ws.projectId }]} /></div>
          <GlobalSearch />
          <div className="ml-auto flex items-center gap-3">
            <div role="group" aria-label="Analyze decision versions" className="flex overflow-hidden rounded-md border border-line text-xs">
              {(['approved', 'latest'] as const).map((v) => (
                <button key={v} onClick={() => ws.setEvaluateAgainst(v)} aria-pressed={ws.evaluateAgainst === v} title={v === 'approved' ? 'Compare implementation with the approved decision versions' : 'Compare implementation with the newest versions, including proposed changes'} className={clsx('px-2.5 py-1.5', ws.evaluateAgainst === v ? 'bg-accent/30 text-white' : 'text-ink-muted hover:bg-white/5')}>
                  {v === 'approved' ? 'Approved' : 'Latest'}
                </button>
              ))}
            </div>
            {ws.snapshot?.project.data_source === 'simulated' && <SimBadge />}
            {ws.snapshot && ws.integrityProblems.length > 0 && <Badge tone="amber" title={ws.integrityProblems.join('\n')}>{ws.integrityProblems.length} data issues</Badge>}
            <Notifications />
          </div>
        </div>
        <main className="min-h-0 flex-1 overflow-auto p-5 lg:p-6"><Outlet /></main>
      </div>
    </div>
  );
}
