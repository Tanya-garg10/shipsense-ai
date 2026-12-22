import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Sparkles } from 'lucide-react';
import { useWorkspace } from '../../app/workspace';
import { Badge, Card, CardHeader, ClassBadge, Confidence, EmptyState, EvidenceCard, PageHeader, SearchInput, Select, VerificationBadge } from '../../components/ui';
import { buildExplanationPayload, buildFallbackExplanation, explainFinding, type ExplanationResult } from '../../intelligence/explanation-engine';
import type { DriftClassification, DriftFinding, ReviewStatus } from '../../types/schemas';
import { reviewLabel, reviewStateFor } from '../../utils/review';

const order: Record<DriftClassification, number> = { confirmed_mismatch: 0, potential_drift: 1, needs_human_verification: 2, no_detected_drift: 3 };

export function DriftPage() {
  const ws = useWorkspace();
  const snap = ws.snapshot!;
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState('');
  const [cls, setCls] = useState<'all' | DriftClassification>('all');
  const [decision, setDecision] = useState('all');
  const decisionIds = [...new Set(ws.findings.map((f) => f.decision_id))];

  const list = useMemo(
    () => ws.findings.filter((f) => (cls === 'all' || f.classification === cls) && (decision === 'all' || f.decision_id === decision) && `${f.affected_item_id} ${f.pr_id ?? ''} ${f.explanation} ${f.decision_id}`.toLowerCase().includes(q.toLowerCase())).sort((a, b) => order[a.classification] - order[b.classification] || b.confidence - a.confidence),
    [ws.findings, cls, decision, q],
  );
  const selected = ws.findings.find((f) => f.finding_id === params.get('finding')) ?? list[0] ?? null;

  if (snap.decisions.length === 0)
    return (<><PageHeader title="Decision drift" /><EmptyState title="No decisions to check" body="Drift detection compares Jira issues and pull requests with the decisions they implement. Nothing has been supplied yet." /></>);

  return (
    <>
      <PageHeader title="Decision drift" subtitle={`Implementation evidence compared with the ${ws.evaluateAgainst === 'approved' ? 'approved' : 'latest'} decision versions. Findings are only confirmed when explicit evidence and verified links support it.`} right={<button onClick={() => { ws.rerunAnalysis(); ws.logActivity('Drift analysis re-run on demand'); }} className="rounded-md border border-line px-3 py-1.5 text-xs hover:bg-white/5">Re-run analysis</button>} />
      {ws.drift.warnings.length > 0 && <div role="status" className="mb-3 rounded-md border border-warn/30 bg-warn/10 p-3 text-xs">{ws.drift.warnings.map((w) => <p key={w}>{w}</p>)}</div>}
      <div className="mb-3 grid gap-2 sm:grid-cols-[1fr_200px_160px]">
        <SearchInput value={q} onChange={setQ} placeholder="Search findings" label="Search findings" />
        <Select label="Classification" value={cls} onChange={setCls} options={[{ value: 'all', label: 'All classifications' }, { value: 'confirmed_mismatch', label: 'Confirmed mismatch' }, { value: 'potential_drift', label: 'Potential drift' }, { value: 'needs_human_verification', label: 'Needs human verification' }, { value: 'no_detected_drift', label: 'No detected drift' }]} />
        <Select label="Decision" value={decision} onChange={setDecision} options={[{ value: 'all', label: 'All decisions' }, ...decisionIds.map((d) => ({ value: d, label: d }))]} />
      </div>
      {ws.findings.length === 0 ? (
        <EmptyState title="No findings" body="No decision in this project has linked Jira issues to compare yet." />
      ) : (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <Card className="overflow-hidden">
            {list.length === 0 ? <div className="p-4"><EmptyState title="No findings match" body="Adjust the search or filters." /></div> : (
              <ul className="divide-y divide-line" aria-label="Findings">
                {list.map((f) => (
                  <li key={f.finding_id}>
                    <button onClick={() => setParams({ finding: f.finding_id })} aria-current={selected?.finding_id === f.finding_id} className={`block w-full px-4 py-3 text-left hover:bg-white/[0.03] ${selected?.finding_id === f.finding_id ? 'bg-accent/10' : ''}`}>
                      <div className="flex items-center gap-2"><ClassBadge c={f.classification} /><span className="font-mono text-xs">{f.affected_item_id}{f.pr_id ? ` / ${f.pr_id}` : ''}</span><span className="ml-auto text-xs tabular-nums text-ink-muted">{Math.round(f.confidence * 100)}%</span></div>
                      <ReviewBadge finding={f} />
                      <p className="mt-1 line-clamp-2 text-xs text-ink-muted">{f.explanation}</p>
                      <p className="mt-1 text-[11px] text-ink-faint">{f.decision_version_id}</p>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {selected ? <FindingDetail key={selected.finding_id} finding={selected} /> : <EmptyState title="Select a finding" body="Choose a finding to inspect its evidence." />}
        </div>
      )}
    </>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (<div><h4 className="text-xs font-semibold text-ink-muted">{title}</h4><div className="mt-1 text-[13px]">{children}</div></div>);
}

export function FindingDetail({ finding }: { finding: DriftFinding }) {
  const ws = useWorkspace();
  const nav = useNavigate();
  const snap = ws.snapshot!;
  const [result, setResult] = useState<ExplanationResult | null>(null);
  const [busy, setBusy] = useState(false);
  const payload = useMemo(() => buildExplanationPayload(snap, finding, ws.evidence), [snap, finding, ws.evidence]);
  const evidence = finding.evidence_ids.map((id) => ws.evidenceById.get(id)).filter((e) => !!e);
  if (!payload) return <ErrorStateInline message={`Decision version ${finding.decision_version_id} is not available, so this finding cannot be explained.`} />;
  const shown = result?.explanation ?? buildFallbackExplanation(payload);
  const run = async () => {
    setBusy(true);
    const r = await explainFinding(payload, ws.requestExplanation);
    setResult(r);
    ws.logActivity(`Explanation for ${finding.affected_item_id}: ${r.source === 'llm' ? 'AI, validated against supplied evidence' : 'rule-based'}`);
    setBusy(false);
  };
  return (
    <Card>
      <CardHeader title={<span className="flex flex-wrap items-center gap-2"><ClassBadge c={finding.classification} /> <span className="font-mono">{finding.affected_item_id}{finding.pr_id ? ` / ${finding.pr_id}` : ''}</span></span>} hint={`Checked against ${finding.decision_version_id}${finding.requirement_id ? `, requirement ${finding.requirement_id}` : ''}`} right={<div className="flex flex-col items-end gap-1.5"><Confidence value={finding.confidence} /><VerificationBadge status={finding.verification_status} /></div>} />
      <div className="space-y-5 p-4">
        <Section title="Why this was flagged">{finding.explanation}</Section>
        <div>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-xs font-semibold text-ink-muted">Explanation</h3>
            <div className="flex items-center gap-2">
              <Badge tone={result?.source === 'llm' ? 'indigo' : 'slate'}>{result?.source === 'llm' ? 'AI, grounded in supplied evidence' : 'Rule-based'}</Badge>
              <button onClick={run} disabled={!ws.llm.available || busy} title={ws.llm.available ? 'Ask the configured AI model to explain this finding using only the evidence below' : `No AI provider is configured on the backend. Set ${ws.provider.loadLlmStatus ? 'the LLM_API_KEY Forge variable' : 'GROQ_API_KEY'} to enable it.`} className="flex items-center gap-1.5 rounded-md bg-accent px-2.5 py-1 text-xs font-medium text-white disabled:cursor-not-allowed disabled:opacity-40">
                <Sparkles size={12} aria-hidden /> {busy ? 'Generating' : 'Generate AI explanation'}
              </button>
            </div>
          </div>
          {!ws.llm.available && !result && <p className="mb-2 text-xs text-ink-muted">The AI service is not configured, so this explanation is generated from rules. It restates supplied evidence only.</p>}
          {result?.fallback_reason && <p role="status" className="mb-2 rounded border border-warn/30 bg-warn/10 p-2 text-xs">AI output was not used: {result.fallback_reason} Showing the rule-based explanation instead.</p>}
          <dl className="space-y-3 rounded-md border border-line bg-base p-3">
            {([['Original decision', shown.original_decision], ['Implementation evidence', shown.implementation_evidence], ['Related Jira issue', shown.related_jira_issue], ['Related pull request', shown.related_pull_request], ['Why it may conflict', shown.conflict_reasoning], ['Potential technical impact', shown.technical_impact], ['Recommended verification', shown.recommended_verification]] as const).map(([k, v]) => (
              <div key={k}><dt className="text-[11px] font-medium text-ink-faint">{k}</dt><dd className="text-[13px]">{v}</dd></div>
            ))}
          </dl>
        </div>
        <div>
          <h3 className="mb-2 text-xs font-semibold text-ink-muted">Evidence ({evidence.length})</h3>
          {evidence.length === 0 ? <p className="text-xs text-ink-muted">No evidence is attached to this finding.</p> : <div className="space-y-2">{evidence.map((e) => <EvidenceCard key={e!.evidence_id} evidence={e!} onOpen={(id) => nav(`/evidence?evidence=${encodeURIComponent(id)}`)} />)}</div>}
        </div>
        <ReviewPanel finding={finding} />
        <div className="flex flex-wrap gap-2 text-xs">
          <Link className="rounded-md border border-line px-3 py-1.5 hover:bg-white/5" to={`/lineage?select=${finding.affected_item_id}`}>Show in lineage graph</Link>
          <Link className="rounded-md border border-line px-3 py-1.5 hover:bg-white/5" to={`/decisions?select=${finding.decision_id}`}>Open decision</Link>
        </div>
      </div>
    </Card>
  );
}

const ErrorStateInline = ({ message }: { message: string }) => <Card className="p-4 text-xs" ><div role="alert">{message}</div></Card>;

const reviewTone = { verified: 'green', dismissed: 'slate', requires_review: 'amber' } as const;

function ReviewBadge({ finding }: { finding: DriftFinding }) {
  const ws = useWorkspace();
  const state = reviewStateFor(finding, ws.reviews);
  if (!state) return null;
  return (
    <div className="mt-1 flex items-center gap-1.5">
      <Badge tone={reviewTone[state.review.status]}>{reviewLabel(state.review.status)}</Badge>
      {state.stale && <Badge tone="amber" title="The evidence changed after this review was made.">Changed since review</Badge>}
    </div>
  );
}

const reviewActions: { status: ReviewStatus; label: string; hint: string }[] = [
  { status: 'verified', label: 'Mark verified', hint: 'A person confirmed this finding is real.' },
  { status: 'requires_review', label: 'Needs review', hint: 'Keep this open for someone to look at.' },
  { status: 'dismissed', label: 'Dismiss', hint: 'A person decided this is not a problem.' },
];

function ReviewPanel({ finding }: { finding: DriftFinding }) {
  const ws = useWorkspace();
  const state = reviewStateFor(finding, ws.reviews);
  const [note, setNote] = useState(state?.review.note ?? '');
  const [busy, setBusy] = useState<ReviewStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  const save = async (status: ReviewStatus) => {
    setBusy(status);
    setError(null);
    try {
      await ws.saveReview(finding, status, note);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the review.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div>
      <h3 className="mb-2 text-xs font-semibold text-ink-muted">Human review</h3>
      {ws.reviewStorage === 'none' ? (
        <p className="text-xs text-ink-muted">This data source cannot store reviews.</p>
      ) : (
        <div className="space-y-3 rounded-md border border-line bg-base p-3">
          {state ? (
            <div className="text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={reviewTone[state.review.status]}>{reviewLabel(state.review.status)}</Badge>
                <span className="text-ink-muted">by {state.review.reviewed_by} on {new Date(state.review.reviewed_at).toLocaleString()}</span>
              </div>
              {state.stale && <p role="status" className="mt-2 rounded border border-warn/30 bg-warn/10 p-2">The evidence for this finding changed after it was reviewed. Review it again before relying on this status.</p>}
              {state.review.note && <p className="mt-2 text-ink-muted">Note: {state.review.note}</p>}
            </div>
          ) : (
            <p className="text-xs text-ink-muted">Not reviewed yet. The engine&apos;s own status above reflects rules only, not a person&apos;s judgement.</p>
          )}
          <label className="block text-xs text-ink-muted">
            Note (optional)
            <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={2} className="mt-1 block w-full rounded-md border border-line bg-surface p-2 text-[13px] text-ink" />
          </label>
          <div className="flex flex-wrap gap-2">
            {reviewActions.map((a) => (
              <button key={a.status} onClick={() => save(a.status)} disabled={busy !== null} aria-pressed={state?.review.status === a.status} title={a.hint} className="rounded-md border border-line px-3 py-1.5 text-xs hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-40 aria-pressed:border-accent aria-pressed:bg-accent/15">
                {busy === a.status ? 'Saving' : a.label}
              </button>
            ))}
          </div>
          {ws.reviewStorage === 'session' && <p className="text-[11px] text-ink-faint">Simulated data: reviews are kept in this browser session only and are not saved.</p>}
          {(error || ws.reviewError) && <p role="alert" className="text-xs text-[#ff9b9b]">{error ?? ws.reviewError}</p>}
        </div>
      )}
    </div>
  );

}
