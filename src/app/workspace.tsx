import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { DriftFinding, EngineeringDecision, Evidence, FindingReview, ImpactReport, ProjectContext, ProjectSnapshot, ReviewStatus } from '../types/schemas';
import { findingFingerprint } from '../utils/review';
import { getProvider, loadSnapshot, type AtlassianDataProvider } from '../services/dataProvider';
import { fetchLlmStatus, requestLlmExplanation, type LlmStatus } from '../services/llmService';
import type { ExplanationPayload } from '../intelligence/explanation-engine';
import { runDriftDetection, type DriftAnalysis } from '../intelligence/drift-engine';
import { runImpactReplay } from '../intelligence/impact-engine';
import { activeDecisions, activeVersion, latestDecisions, pendingVersion, versionsByDecision } from '../intelligence/graph-utils';
import { validateSnapshotIntegrity } from '../intelligence/integrity';

export type EvaluateAgainst = 'approved' | 'latest';

export interface ActivityEntry {
  id: number;
  at: string;
  message: string;
}

export interface PendingReport {
  decisionId: string;
  report: ImpactReport | null;
  error: string | null;
}

export interface Workspace {
  status: 'loading' | 'error' | 'ready';
  error: string | null;
  providerId: string;
  /** The active data provider, for screens (Settings) that talk to integration-specific methods. */
  provider: AtlassianDataProvider;
  projects: ProjectContext[];
  projectId: string;
  setProjectId: (id: string) => void;
  snapshot: ProjectSnapshot | null;
  integrityProblems: string[];
  evaluateAgainst: EvaluateAgainst;
  setEvaluateAgainst: (v: EvaluateAgainst) => void;
  evaluatedDecisions: EngineeringDecision[];
  drift: DriftAnalysis;
  findings: DriftFinding[];
  evidence: Evidence[];
  evidenceById: Map<string, Evidence>;
  pendingReports: PendingReport[];
  activity: ActivityEntry[];
  logActivity: (message: string) => void;
  rerunAnalysis: () => void;
  /** Human reviews keyed by finding id. */
  reviews: Map<string, FindingReview>;
  reviewStorage: 'session' | 'forge' | 'none';
  /** Set when reviews could not be loaded or saved; the rest of the app keeps working. */
  reviewError: string | null;
  saveReview: (finding: DriftFinding, status: ReviewStatus, note: string) => Promise<void>;
  llm: LlmStatus;
  /** Asks the AI service for an explanation. Output is untrusted; callers must validate it. */
  requestExplanation: (payload: ExplanationPayload) => Promise<unknown>;
  reload: () => void;
}

const emptyDrift: DriftAnalysis = { findings: [], derivedEvidence: [], warnings: [] };
const Ctx = createContext<Workspace | null>(null);

export function useWorkspace(): Workspace {
  const v = useContext(Ctx);
  if (!v) throw new Error('useWorkspace must be used inside <WorkspaceProvider>');
  return v;
}

export function WorkspaceProvider({ provider, initialProjectId, children }: { provider?: AtlassianDataProvider; initialProjectId?: string; children: ReactNode }) {
  const prov = useMemo(() => provider ?? getProvider(), [provider]);
  const [projects, setProjects] = useState<ProjectContext[]>([]);
  const [projectId, setProjectId] = useState(initialProjectId ?? 'phoenix');
  const [snapshot, setSnapshot] = useState<ProjectSnapshot | null>(null);
  const [status, setStatus] = useState<Workspace['status']>('loading');
  const [error, setError] = useState<string | null>(null);
  const [evaluateAgainst, setEvaluateAgainst] = useState<EvaluateAgainst>('approved');
  const [loadedAt, setLoadedAt] = useState(() => new Date().toISOString());
  const [activity, setActivity] = useState<ActivityEntry[]>([]);
  const [llm, setLlm] = useState<LlmStatus>({ available: false, provider: null, model: null });
  const [reviews, setReviews] = useState<Map<string, FindingReview>>(new Map());
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [runKey, setRunKey] = useState(0);
  const seq = useRef(0);

  const logActivity = useCallback((message: string) => {
    setActivity((a) => [{ id: ++seq.current, at: new Date().toISOString(), message }, ...a].slice(0, 25));
  }, []);

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    setError(null);
    (async () => {
      try {
        const list = await prov.listProjects();
        const id = list.some((p) => p.project_id === projectId) ? projectId : list[0]?.project_id;
        if (!id) throw new Error('The integration layer returned no projects.');
        const snap = await loadSnapshot(prov, id);
        if (cancelled) return;
        setProjects(list);
        setSnapshot(snap);
        setLoadedAt(new Date().toISOString());
        setStatus('ready');
        // Reviews are loaded separately: a failure here must not hide the findings themselves.
        setReviewError(null);
        if (prov.loadReviews) {
          prov.loadReviews(id).then((list) => !cancelled && setReviews(new Map(list.map((r) => [r.finding_id, r]))), (e) => !cancelled && setReviewError(e instanceof Error ? e.message : 'Could not load reviews.'));
        } else setReviews(new Map());
        logActivity(`Loaded ${snap.project.name} (${snap.project.data_source === 'simulated' ? 'simulated data' : 'live data'}): ${snap.decisions.length} decision versions, ${snap.issues.length} issues, ${snap.pull_requests.length} pull requests`);
      } catch (e) {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : 'Unknown error while loading project data.');
        setStatus('error');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [prov, projectId, reloadKey, logActivity]);

  useEffect(() => {
    let live = true;
    // The provider (Forge backend) answers for itself; otherwise ask the standalone FastAPI service.
    const status = prov.loadLlmStatus ? prov.loadLlmStatus().catch(() => ({ available: false, provider: null, model: null })) : fetchLlmStatus();
    status.then((s) => live && setLlm(s));
    return () => {
      live = false;
    };
  }, [prov]);

  const evaluatedDecisions = useMemo(
    () => (snapshot ? (evaluateAgainst === 'latest' ? latestDecisions(snapshot.decisions) : activeDecisions(snapshot.decisions)) : []),
    [snapshot, evaluateAgainst],
  );
  // runKey is part of the dependency list so "Re-run analysis" recomputes from the current snapshot.
  const drift = useMemo(() => (snapshot ? runDriftDetection(snapshot, evaluatedDecisions) : emptyDrift), [snapshot, evaluatedDecisions, runKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const evidence = useMemo(() => {
    if (!snapshot) return [];
    const map = new Map<string, Evidence>();
    [...snapshot.evidence, ...drift.derivedEvidence].forEach((e) => map.set(e.evidence_id, e));
    return [...map.values()];
  }, [snapshot, drift]);
  const evidenceById = useMemo(() => new Map(evidence.map((e) => [e.evidence_id, e])), [evidence]);

  const pendingReports = useMemo<PendingReport[]>(() => {
    if (!snapshot) return [];
    const out: PendingReport[] = [];
    for (const [id, versions] of versionsByDecision(snapshot.decisions)) {
      const pending = pendingVersion(versions);
      if (!pending) continue;
      try {
        out.push({ decisionId: id, report: runImpactReplay(snapshot, id, activeVersion(versions).version, pending.version, loadedAt), error: null });
      } catch (e) {
        out.push({ decisionId: id, report: null, error: e instanceof Error ? e.message : 'Impact replay failed.' });
      }
    }
    return out;
  }, [snapshot, loadedAt, runKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const lastLogged = useRef('');
  useEffect(() => {
    if (!snapshot || status !== 'ready') return;
    const attention = drift.findings.filter((f) => f.classification !== 'no_detected_drift').length;
    const msg = `Drift analysis (${evaluateAgainst === 'approved' ? 'approved versions' : 'latest versions'}): ${drift.findings.length} comparisons, ${attention} need attention`;
    const key = `${snapshot.project.project_id}|${evaluateAgainst}|${runKey}|${msg}`;
    if (lastLogged.current === key) return;
    lastLogged.current = key;
    logActivity(msg);
    for (const p of pendingReports) if (p.report) logActivity(`Impact replay ${p.decisionId} v${p.report.previous_version} to v${p.report.current_version}: ${p.report.summary.directly_affected + p.report.summary.potentially_affected + p.report.summary.requires_verification} items need review`);
  }, [snapshot, status, drift, pendingReports, evaluateAgainst, runKey, logActivity]);

  const saveReview = useCallback(
    async (finding: DriftFinding, reviewStatus: ReviewStatus, note: string) => {
      if (!prov.saveReview) throw new Error('This data source cannot save reviews.');
      try {
        const saved = await prov.saveReview(projectId, { findingId: finding.finding_id, status: reviewStatus, note, fingerprint: findingFingerprint(finding) });
        setReviews((m) => new Map(m).set(saved.finding_id, saved));
        setReviewError(null);
        logActivity(`Review of ${finding.affected_item_id}${finding.pr_id ? ` / ${finding.pr_id}` : ''}: marked ${reviewStatus.replace('_', ' ')}`);
      } catch (e) {
        const message = e instanceof Error ? e.message : 'Could not save the review.';
        setReviewError(message);
        throw e;
      }
    },
    [prov, projectId, logActivity],
  );

  const integrityProblems = useMemo(() => (snapshot ? validateSnapshotIntegrity(snapshot) : []), [snapshot]);

  const value: Workspace = {
    status,
    error,
    providerId: prov.id,
    provider: prov,
    projects,
    projectId,
    setProjectId,
    snapshot,
    integrityProblems,
    evaluateAgainst,
    setEvaluateAgainst,
    evaluatedDecisions,
    drift,
    findings: drift.findings,
    evidence,
    evidenceById,
    pendingReports,
    activity,
    logActivity,
    rerunAnalysis: () => setRunKey((k) => k + 1),
    reviews,
    reviewStorage: prov.saveReview ? (prov.reviewStorage ?? 'session') : 'none',
    reviewError,
    saveReview,
    llm,
    requestExplanation: (payload) => (prov.requestExplanation ? prov.requestExplanation(payload) : requestLlmExplanation(payload)),
    reload: () => setReloadKey((k) => k + 1),
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
