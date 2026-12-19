import type {
  DriftClassification,
  DriftFinding,
  EngineeringDecision,
  Evidence,
  ProjectSnapshot,
  PullRequest,
  Requirement,
} from '../../types/schemas';
import { compilePatterns, matchPattern, parseUnifiedDiff, type DiffLine } from '../../utils/diff';
import { decisionEvidenceId, diffEvidenceId, issueEvidenceId, prEvidenceId } from '../../utils/ids';
import { activeDecisions, findRelationship } from '../graph-utils';

export interface DriftAnalysis {
  findings: DriftFinding[];
  /** Evidence extracted from supplied diffs. Every snippet is a verbatim line of supplied data. */
  derivedEvidence: Evidence[];
  warnings: string[];
}

const RANK: Record<DriftClassification, number> = {
  confirmed_mismatch: 4,
  potential_drift: 3,
  needs_human_verification: 2,
  no_detected_drift: 1,
};

interface Hit {
  requirement: Requirement;
  pattern: string;
  where: 'added' | 'removed' | 'context' | 'text';
  line: DiffLine | null;
  text: string;
}

interface RequirementResult {
  requirement: Requirement;
  classification: DriftClassification;
  confidence: number;
  verification: DriftFinding['verification_status'];
  note: string;
  hits: Hit[];
}

const RECOMMENDED: Record<DriftClassification, string> = {
  confirmed_mismatch:
    'Treat as a defect against the decision: update the implementation to the required approach, or record a decision exception in Confluence.',
  potential_drift:
    'Review the cited lines with the PR author and confirm whether the flagged reference is still used at runtime before merging.',
  needs_human_verification:
    'Ask the owner to confirm manually. The available evidence is not enough to say whether the decision is followed.',
  no_detected_drift: 'No action required. Re-run the analysis when the pull request or the decision changes.',
};

function scanPair(decision: EngineeringDecision, pr: PullRequest): { hits: Hit[]; perReq: Map<string, Hit[]>; hasDiff: boolean } {
  const lines = parseUnifiedDiff(pr.diff_content);
  const hits: Hit[] = [];
  const perReq = new Map<string, Hit[]>();
  for (const req of decision.requirements) {
    const forbidden = compilePatterns(req.forbidden_patterns);
    const required = compilePatterns(req.required_patterns);
    const mine: Hit[] = [];
    for (const l of lines) {
      const fp = matchPattern(l.text, forbidden);
      if (fp) mine.push({ requirement: req, pattern: `forbidden:${fp}`, where: l.kind === 'add' ? 'added' : l.kind === 'del' ? 'removed' : 'context', line: l, text: l.text });
      const rp = matchPattern(l.text, required);
      if (rp) mine.push({ requirement: req, pattern: `required:${rp}`, where: l.kind === 'add' ? 'added' : l.kind === 'del' ? 'removed' : 'context', line: l, text: l.text });
    }
    for (const [label, text] of [['title', pr.title], ['description', pr.description]] as const) {
      const fp = matchPattern(text, forbidden);
      if (fp) mine.push({ requirement: req, pattern: `forbidden:${fp}`, where: 'text', line: null, text: `${label}: ${text}` });
      const rp = matchPattern(text, required);
      if (rp) mine.push({ requirement: req, pattern: `required:${rp}`, where: 'text', line: null, text: `${label}: ${text}` });
    }
    perReq.set(req.requirement_id, mine);
    hits.push(...mine);
  }
  return { hits, perReq, hasDiff: lines.length > 0 };
}

const isForbidden = (h: Hit) => h.pattern.startsWith('forbidden:');
const isRequired = (h: Hit) => h.pattern.startsWith('required:');

function evaluateRequirement(
  req: Requirement,
  hits: Hit[],
  pr: PullRequest,
  linksVerified: boolean,
): RequirementResult {
  const forbiddenAdded = hits.filter((h) => isForbidden(h) && h.where === 'added');
  const forbiddenOther = hits.filter((h) => isForbidden(h) && (h.where === 'context' || h.where === 'text'));
  const forbiddenRemoved = hits.filter((h) => isForbidden(h) && h.where === 'removed');
  const requiredAdded = hits.filter((h) => isRequired(h) && h.where === 'added');
  const base = { requirement: req, hits };

  if (forbiddenAdded.length) {
    const files = new Set(forbiddenAdded.map((h) => h.line!.file));
    const requiredSameFile = requiredAdded.some((h) => files.has(h.line!.file));
    if (pr.status === 'merged' && linksVerified && !requiredSameFile) {
      return {
        ...base,
        classification: 'confirmed_mismatch',
        confidence: Math.min(0.96, 0.9 + 0.02 * (forbiddenAdded.length - 1)),
        verification: 'rule_verified',
        note: `A merged pull request adds a forbidden reference on ${forbiddenAdded.length} line(s) and no compliant reference appears in the same file. The decision link and the PR link are both verified.`,
      };
    }
    const reasons: string[] = [];
    if (pr.status !== 'merged') reasons.push(`the pull request is ${pr.status}, so the line may still change`);
    if (requiredSameFile) reasons.push('a compliant reference also appears in the same file');
    if (!linksVerified) reasons.push('the decision-to-issue link is not formally verified');
    return {
      ...base,
      classification: 'potential_drift',
      confidence: Math.max(0.4, 0.78 - (requiredSameFile ? 0.08 : 0) - (linksVerified ? 0 : 0.1)),
      verification: 'rule_verified',
      note: `The diff adds a forbidden reference, but it is not confirmed: ${reasons.join('; ')}.`,
    };
  }
  if (forbiddenOther.length) {
    const textOnly = forbiddenOther.every((h) => h.where === 'text');
    return {
      ...base,
      classification: 'needs_human_verification',
      confidence: textOnly ? 0.45 : 0.5,
      verification: 'unverified',
      note: textOnly
        ? 'A forbidden term appears only in the PR title or description, not in changed code.'
        : 'A forbidden reference appears in unchanged context lines. The diff cannot show whether the code still calls it.',
    };
  }
  if (requiredAdded.length) {
    return {
      ...base,
      classification: 'no_detected_drift',
      confidence: forbiddenRemoved.length ? 0.9 : 0.85,
      verification: 'rule_verified',
      note: forbiddenRemoved.length
        ? 'The diff removes a forbidden reference and adds a compliant one.'
        : 'The diff adds a compliant reference and no forbidden reference.',
    };
  }
  return {
    ...base,
    classification: 'no_detected_drift',
    confidence: 0.55,
    verification: 'unverified',
    note: 'No identifiers for this requirement appear in the diff. Absence of evidence is not proof of compliance.',
  };
}

function pickWorst(results: RequirementResult[]): RequirementResult | null {
  if (!results.length) return null;
  return [...results].sort(
    (a, b) => RANK[b.classification] - RANK[a.classification] || b.confidence - a.confidence,
  )[0];
}

function toDerivedEvidence(pr: PullRequest, hit: Hit, ts: string): Evidence | null {
  if (!hit.line) return null;
  const tag = hit.where === 'added' ? 'added' : hit.where === 'removed' ? 'removed' : 'context';
  return {
    evidence_id: diffEvidenceId(pr.pr_id, hit.line.file, hit.line.line),
    source_type: 'bitbucket',
    source_id: pr.pr_id,
    source_url: `${pr.url}/diff#${hit.line.file}-L${hit.line.line}`,
    snippet: hit.line.text.trim(),
    line_reference: `${hit.line.file}:${hit.line.line} (${tag})`,
    timestamp: ts,
    confidence: hit.where === 'added' ? 0.95 : 0.6,
    origin: 'derived',
  };
}

export function analyzeDecision(snapshot: ProjectSnapshot, decision: EngineeringDecision): DriftAnalysis {
  const findings = new Map<string, DriftFinding>();
  const derived = new Map<string, Evidence>();
  const warnings: string[] = [];
  const known = new Set(snapshot.evidence.map((e) => e.evidence_id));
  const supplied = (ids: string[]) => ids.filter((id) => known.has(id));
  const issues = snapshot.issues.filter((i) => i.decision_ids.includes(decision.decision_id));
  if (!issues.length) warnings.push(`${decision.decision_id} has no linked Jira issues, so no implementation can be compared.`);
  const reqIds = decision.requirements.map((r) => r.requirement_id);

  for (const issue of issues) {
    const decisionLinkVerified = [decision.decision_id, ...reqIds].some(
      (from) => findRelationship(snapshot, from, issue.jira_issue_key, 'implemented_by')?.verification_status === 'verified',
    );
    const prs = snapshot.pull_requests.filter((p) => p.jira_issue_keys.includes(issue.jira_issue_key));
    const baseEvidence = [decisionEvidenceId(decision.version_id), issueEvidenceId(issue.jira_issue_key)];

    if (!prs.length) {
      const id = `DF-${decision.version_id}-${issue.jira_issue_key}-none`;
      findings.set(id, {
        finding_id: id,
        decision_id: decision.decision_id,
        decision_version_id: decision.version_id,
        affected_item_id: issue.jira_issue_key,
        pr_id: null,
        requirement_id: null,
        classification: 'needs_human_verification',
        explanation: `${issue.jira_issue_key} is linked to ${decision.decision_id} but has no linked pull request, so there is no implementation evidence to compare.`,
        confidence: 0.35,
        evidence_ids: supplied(baseEvidence),
        recommended_action: RECOMMENDED.needs_human_verification,
        verification_status: 'insufficient_evidence',
      });
      continue;
    }

    for (const pr of prs) {
      const prLinkVerified = findRelationship(snapshot, issue.jira_issue_key, pr.pr_id, 'implemented_in')?.verification_status === 'verified';
      const linksVerified = decisionLinkVerified && prLinkVerified;
      const id = `DF-${decision.version_id}-${issue.jira_issue_key}-${pr.pr_id}`;
      const { perReq, hasDiff } = scanPair(decision, pr);

      if (!hasDiff) {
        const textHits = [...perReq.values()].flat().filter(isForbidden);
        findings.set(id, {
          finding_id: id,
          decision_id: decision.decision_id,
          decision_version_id: decision.version_id,
          affected_item_id: issue.jira_issue_key,
          pr_id: pr.pr_id,
          requirement_id: textHits[0]?.requirement.requirement_id ?? null,
          classification: 'needs_human_verification',
          explanation: `The diff for ${pr.pr_id} is unavailable.${textHits.length ? ' A forbidden term appears in its title or description, which is not proof of usage.' : ''} The implementation cannot be compared with ${decision.decision_id}.`,
          confidence: textHits.length ? 0.4 : 0.3,
          evidence_ids: supplied([...baseEvidence, prEvidenceId(pr.pr_id)]),
          recommended_action: RECOMMENDED.needs_human_verification,
          verification_status: 'insufficient_evidence',
        });
        continue;
      }

      const results = decision.requirements
        .filter((r) => r.required_patterns.length || r.forbidden_patterns.length)
        .map((r) => evaluateRequirement(r, perReq.get(r.requirement_id) ?? [], pr, linksVerified));
      const worst = pickWorst(results);
      if (!worst) continue;

      const prTs = snapshot.evidence.find((e) => e.evidence_id === prEvidenceId(pr.pr_id))?.timestamp ?? decision.updated_at;
      const evidenceIds = [...baseEvidence, prEvidenceId(pr.pr_id)];
      const relevant = worst.hits.filter((h) => h.line && (worst.classification === 'no_detected_drift' ? true : isForbidden(h) || isRequired(h)));
      for (const h of relevant) {
        const ev = toDerivedEvidence(pr, h, prTs);
        if (ev) {
          derived.set(ev.evidence_id, ev);
          evidenceIds.push(ev.evidence_id);
        }
      }
      const where = relevant.filter(isForbidden).map((h) => `${h.line!.file}:${h.line!.line}`);
      findings.set(id, {
        finding_id: id,
        decision_id: decision.decision_id,
        decision_version_id: decision.version_id,
        affected_item_id: issue.jira_issue_key,
        pr_id: pr.pr_id,
        requirement_id: worst.requirement.requirement_id,
        classification: worst.classification,
        explanation: `${worst.note}${where.length ? ` Location: ${where.join(', ')}.` : ''}`,
        confidence: Number(worst.confidence.toFixed(2)),
        evidence_ids: [...new Set(supplied(evidenceIds).concat(evidenceIds.filter((e) => derived.has(e))))],
        recommended_action: RECOMMENDED[worst.classification],
        verification_status: worst.verification,
      });
    }
  }
  return { findings: [...findings.values()], derivedEvidence: [...derived.values()], warnings };
}

/** Analyzes one decision version by its version id. Unknown ids produce a warning, never a guess. */
export function analyzeDecisionVersion(snapshot: ProjectSnapshot, versionId: string): DriftAnalysis {
  const decision = snapshot.decisions.find((d) => d.version_id === versionId);
  if (!decision) return { findings: [], derivedEvidence: [], warnings: [`Unknown decision version "${versionId}".`] };
  return analyzeDecision(snapshot, decision);
}

/** Runs drift detection for the given decision versions (defaults to each decision's approved version). */
export function runDriftDetection(snapshot: ProjectSnapshot, versions?: EngineeringDecision[]): DriftAnalysis {
  const targets = versions ?? activeDecisions(snapshot.decisions);
  const out: DriftAnalysis = { findings: [], derivedEvidence: [], warnings: [] };
  const seen = new Map<string, Evidence>();
  for (const d of targets) {
    const a = analyzeDecision(snapshot, d);
    out.findings.push(...a.findings);
    out.warnings.push(...a.warnings);
    a.derivedEvidence.forEach((e) => seen.set(e.evidence_id, e));
  }
  out.derivedEvidence = [...seen.values()];
  return out;
}

export const hasAttention = (c: DriftClassification) => c !== 'no_detected_drift';
