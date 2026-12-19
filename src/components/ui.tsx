import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { AlertTriangle, FlaskConical, Inbox, Loader2, Search } from 'lucide-react';
import type { DriftClassification, Evidence, ImpactClassification } from '../types/schemas';
import { classificationLabel, pct } from '../utils/format';

export type Tone = 'red' | 'amber' | 'sky' | 'green' | 'slate' | 'indigo';
const toneClass: Record<Tone, string> = {
  red: 'bg-bad/15 text-[#ff9b9b] ring-bad/30',
  amber: 'bg-warn/15 text-[#f8cd87] ring-warn/30',
  sky: 'bg-accent-blue/15 text-[#9cc2ff] ring-accent-blue/30',
  green: 'bg-ok/15 text-[#7ee8be] ring-ok/30',
  slate: 'bg-white/5 text-ink-muted ring-white/10',
  indigo: 'bg-accent/20 text-[#b4b8ff] ring-accent/40',
};

export function Badge({ tone = 'slate', children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return (
    <span title={title} className={clsx('inline-flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset', toneClass[tone])}>
      {children}
    </span>
  );
}

const classTone: Record<DriftClassification | ImpactClassification, Tone> = {
  confirmed_mismatch: 'red',
  potential_drift: 'amber',
  needs_human_verification: 'sky',
  no_detected_drift: 'green',
  directly_affected: 'red',
  potentially_affected: 'amber',
  requires_verification: 'sky',
  no_known_impact: 'slate',
};
export const toneOf = (c: DriftClassification | ImpactClassification) => classTone[c];
export const ClassBadge = ({ c }: { c: DriftClassification | ImpactClassification }) => <Badge tone={classTone[c]}>{classificationLabel(c)}</Badge>;

export const SimBadge = () => (
  <Badge tone="indigo" title="All data in this project is fictional and bundled with the app.">
    <FlaskConical size={11} aria-hidden /> Simulated data
  </Badge>
);

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={clsx('rounded-lg border border-line bg-surface', className)}>{children}</section>;
}
export function CardHeader({ title, hint, right }: { title: ReactNode; hint?: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
      <div>
        <h2 className="text-[13px] font-semibold text-ink">{title}</h2>
        {hint && <p className="mt-0.5 text-xs text-ink-muted">{hint}</p>}
      </div>
      {right}
    </div>
  );
}

export function PageHeader({ title, subtitle, right }: { title: string; subtitle?: ReactNode; right?: ReactNode }) {
  return (
    <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-ink">{title}</h1>
        {subtitle && <p className="mt-1 max-w-2xl text-[13px] text-ink-muted">{subtitle}</p>}
      </div>
      {right}
    </header>
  );
}

export function Stat({ label, value, hint, to, tone }: { label: string; value: ReactNode; hint?: ReactNode; to?: string; tone?: Tone }) {
  const body = (
    <div className="h-full rounded-lg border border-line bg-surface p-4 transition-colors hover:border-accent/60">
      <div className="text-xs text-ink-muted">{label}</div>
      <div className={clsx('mt-1 text-2xl font-semibold tabular-nums', tone === 'red' && 'text-[#ff9b9b]', tone === 'amber' && 'text-[#f8cd87]', tone === 'green' && 'text-[#7ee8be]')}>{value}</div>
      {hint && <div className="mt-1 text-xs text-ink-muted">{hint}</div>}
    </div>
  );
  return to ? <Link to={to} className="block">{body}</Link> : body;
}

export const Loading = ({ label = 'Loading project data' }: { label?: string }) => (
  <div role="status" className="flex h-64 items-center justify-center gap-2 text-ink-muted">
    <Loader2 className="animate-spin" size={16} aria-hidden /> {label}
  </div>
);

export function EmptyState({ title, body, action }: { title: string; body: ReactNode; action?: ReactNode }) {
  return (
    <div role="status" className="flex flex-col items-center justify-center rounded-lg border border-dashed border-line px-6 py-12 text-center">
      <Inbox className="mb-3 text-ink-faint" size={26} aria-hidden />
      <h3 className="text-sm font-semibold">{title}</h3>
      <p className="mt-1 max-w-md text-xs text-ink-muted">{body}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({ title, message, onRetry }: { title: string; message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center rounded-lg border border-bad/40 bg-bad/10 px-6 py-10 text-center">
      <AlertTriangle className="mb-3 text-bad" size={26} aria-hidden />
      <h3 className="text-sm font-semibold">{title}</h3>
      <p className="mt-1 max-w-lg text-xs text-ink-muted">{message}</p>
      {onRetry && (
        <button onClick={onRetry} className="mt-4 rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent/90">
          Try again
        </button>
      )}
    </div>
  );
}

export function SearchInput({ value, onChange, placeholder, label }: { value: string; onChange: (v: string) => void; placeholder: string; label: string }) {
  return (
    <label className="relative block">
      <span className="sr-only">{label}</span>
      <Search size={14} className="absolute left-2.5 top-2 text-ink-faint" aria-hidden />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full rounded-md border border-line bg-base py-1.5 pl-8 pr-2 text-[13px] placeholder:text-ink-faint focus:border-accent"
      />
    </label>
  );
}

export function Select<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { value: T; label: string }[]; label: string }) {
  return (
    <label className="block">
      <span className="sr-only">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value as T)} className="w-full rounded-md border border-line bg-base px-2 py-1.5 text-[13px] focus:border-accent">
        {options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </label>
  );
}

export function Confidence({ value }: { value: number }) {
  const tone = value >= 0.85 ? 'bg-ok' : value >= 0.6 ? 'bg-accent-blue' : 'bg-warn';
  return (
    <div className="flex items-center gap-2" title={`Confidence ${pct(value)}`}>
      <div className="h-1.5 w-20 overflow-hidden rounded bg-white/10" role="progressbar" aria-valuenow={Math.round(value * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="Confidence">
        <div className={clsx('h-full', tone)} style={{ width: pct(value) }} />
      </div>
      <span className="text-xs tabular-nums text-ink-muted">{pct(value)}</span>
    </div>
  );
}

export function VerificationBadge({ status }: { status: string }) {
  const tone: Tone = status === 'verified' || status === 'rule_verified' ? 'green' : status === 'inferred' || status === 'unverified' ? 'amber' : 'slate';
  return <Badge tone={tone}>{status.replace(/_/g, ' ')}</Badge>;
}

export function EvidenceCard({ evidence, onOpen, id }: { evidence: Evidence; onOpen?: (id: string) => void; id?: string }) {
  return (
    <article id={id} className="rounded-md border border-line bg-base p-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
        <span className="flex items-center gap-1.5">
          <Badge tone={evidence.source_type === 'bitbucket' ? 'sky' : evidence.source_type === 'jira' ? 'indigo' : 'slate'}>{evidence.source_type}</Badge>
          <span className="font-mono">{evidence.source_id}</span>
        </span>
        <span className="flex items-center gap-2">
          {evidence.origin === 'derived' && <Badge tone="slate" title="Extracted from a supplied diff by the drift engine">derived</Badge>}
          <Confidence value={evidence.confidence} />
        </span>
      </div>
      <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-words rounded bg-surface p-2 font-mono text-xs text-ink">{evidence.snippet}</pre>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-ink-faint">
        <span>{evidence.line_reference ?? 'no line reference'}</span>
        {onOpen && (
          <button onClick={() => onOpen(evidence.evidence_id)} className="text-[#9da2ff] hover:underline">
            Inspect source
          </button>
        )}
      </div>
    </article>
  );
}

/** Source URLs in simulated data do not resolve, so they are shown as text, not as links. */
export const SourceUrl = ({ url, simulated }: { url: string; simulated: boolean }) =>
  simulated ? (
    <span className="break-all font-mono text-xs text-ink-muted" title="Simulated link. It does not resolve.">{url} <span className="text-ink-faint">(simulated)</span></span>
  ) : (
    <a href={url} target="_blank" rel="noreferrer" className="break-all font-mono text-xs text-[#9da2ff] hover:underline">{url}</a>
  );

export function DiffView({ diff, highlight = [] }: { diff: string; highlight?: { file: string; line: number }[] }) {
  if (!diff.trim()) return <p className="text-xs text-ink-muted">The diff is unavailable for this pull request.</p>;
  let file = '';
  let n = 0;
  return (
    <pre className="max-h-80 overflow-auto rounded border border-line bg-base p-2 font-mono text-[11px] leading-5" aria-label="Pull request diff">
      {diff.split('\n').map((raw, i) => {
        const f = raw.match(/^diff --git a\/.+ b\/(.+)$/);
        if (f) file = f[1];
        const h = raw.match(/^@@ -\d+(?:,\d+)? \+(\d+)/);
        if (h) n = Number(h[1]);
        let hit = false;
        if (!f && !h && !raw.startsWith('---') && !raw.startsWith('+++')) {
          if (raw.startsWith('+') || raw.startsWith(' ')) {
            hit = raw.startsWith('+') && highlight.some((x) => x.file === file && x.line === n);
            n++;
          }
        }
        return (
          <div key={i} className={clsx('px-1', raw.startsWith('+') && !raw.startsWith('+++') && 'bg-ok/10 text-[#9af0cf]', raw.startsWith('-') && !raw.startsWith('---') && 'bg-bad/10 text-[#ffadad]', (f || h) && 'text-ink-faint', hit && 'bg-warn/25 outline outline-1 outline-warn/60')}>
            {raw || ' '}
          </div>
        );
      })}
    </pre>
  );
}
