import type { DriftFinding, Evidence, Explanation, ProjectSnapshot } from '../../types/schemas';
import { ExplanationSchema } from '../../types/schemas';
import { tokensIn } from '../../utils/ids';

export interface ExplanationPayload {
  finding: DriftFinding;
  decision: { decision_id: string; version: number; statement: string; requirement: string | null };
  jira_issue: { key: string; summary: string; status: string; description: string } | null;
  pull_request: { pr_id: string; title: string; status: string; repository: string } | null;
  evidence: Pick<Evidence, 'evidence_id' | 'source_type' | 'source_id' | 'snippet' | 'line_reference'>[];
}

export type LlmCall = (payload: ExplanationPayload) => Promise<unknown>;

export interface ExplanationResult {
  explanation: Explanation;
  source: 'llm' | 'rule_based';
  /** Why the LLM output was not used (only set when a fallback happened after an attempt). */
  fallback_reason?: string;
}

export function buildExplanationPayload(snapshot: ProjectSnapshot, finding: DriftFinding, evidencePool: Evidence[]): ExplanationPayload | null {
  const decision = snapshot.decisions.find((d) => d.version_id === finding.decision_version_id);
  if (!decision) return null;
  const issue = snapshot.issues.find((i) => i.jira_issue_key === finding.affected_item_id) ?? null;
  const pr = snapshot.pull_requests.find((p) => p.pr_id === finding.pr_id) ?? null;
  const pool = new Map(evidencePool.map((e) => [e.evidence_id, e]));
  return {
    finding,
    decision: {
      decision_id: decision.decision_id,
      version: decision.version,
      statement: decision.statement,
      requirement: decision.requirements.find((r) => r.requirement_id === finding.requirement_id)?.text ?? null,
    },
    jira_issue: issue && { key: issue.jira_issue_key, summary: issue.summary, status: issue.status, description: issue.description },
    pull_request: pr && { pr_id: pr.pr_id, title: pr.title, status: pr.status, repository: pr.repository },
    evidence: finding.evidence_ids
      .map((id) => pool.get(id))
      .filter((e): e is Evidence => !!e)
      .map((e) => ({ evidence_id: e.evidence_id, source_type: e.source_type, source_id: e.source_id, snippet: e.snippet, line_reference: e.line_reference })),
  };
}

const IMPACT_TEXT: Record<DriftFinding['classification'], string> = {
  confirmed_mismatch: 'Shipped behaviour likely differs from the approved decision, which can cause inconsistent security or integration behaviour.',
  potential_drift: 'If the flagged reference is live, the change would diverge from the approved decision once merged.',
  needs_human_verification: 'The impact cannot be determined from the supplied evidence.',
  no_detected_drift: 'No impact is indicated by the supplied evidence.',
};

/** Deterministic explanation that only restates supplied data. Always available. */
export function buildFallbackExplanation(payload: ExplanationPayload): Explanation {
  const { finding, decision, jira_issue, pull_request, evidence } = payload;
  const code = evidence.filter((e) => e.source_type === 'bitbucket' && e.line_reference);
  const cited = code.length ? code.map((e) => `${e.line_reference}: "${e.snippet}"`).join('; ') : 'No code lines were cited for this finding.';
  return {
    original_decision: `${decision.decision_id} v${decision.version}: ${decision.statement}${decision.requirement ? ` Requirement: ${decision.requirement}` : ''}`,
    implementation_evidence: cited,
    related_jira_issue: jira_issue ? `${jira_issue.key} (${jira_issue.status}): ${jira_issue.summary}` : 'No Jira issue is attached to this finding.',
    related_pull_request: pull_request ? `${pull_request.pr_id} in ${pull_request.repository} (${pull_request.status}): ${pull_request.title}` : 'No pull request is attached to this finding.',
    conflict_reasoning: finding.explanation,
    technical_impact: IMPACT_TEXT[finding.classification],
    recommended_verification: finding.recommended_action,
    evidence_ids: finding.evidence_ids,
  };
}

/**
 * Accepts model output only if it passes the schema and does not reference evidence ids or
 * Jira/PR/decision identifiers that were not part of the supplied payload.
 */
export function validateGrounded(raw: unknown, payload: ExplanationPayload): { ok: true; value: Explanation } | { ok: false; reason: string } {
  const parsed = ExplanationSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, reason: 'Model output did not match the explanation schema.' };
  const allowedIds = new Set(payload.evidence.map((e) => e.evidence_id));
  const unknownEvidence = parsed.data.evidence_ids.filter((id) => !allowedIds.has(id));
  if (unknownEvidence.length) return { ok: false, reason: `Model cited evidence that was not supplied: ${unknownEvidence.join(', ')}.` };
  const allowedTokens = tokensIn(JSON.stringify(payload));
  const text = Object.values(parsed.data).filter((v): v is string => typeof v === 'string').join(' ');
  const invented = [...tokensIn(text)].filter((t) => !allowedTokens.has(t));
  if (invented.length) return { ok: false, reason: `Model referenced identifiers that were not supplied: ${invented.join(', ')}.` };
  return { ok: true, value: parsed.data };
}

export async function explainFinding(payload: ExplanationPayload, llm?: LlmCall): Promise<ExplanationResult> {
  const fallback = buildFallbackExplanation(payload);
  if (!llm) return { explanation: fallback, source: 'rule_based' };
  try {
    const checked = validateGrounded(await llm(payload), payload);
    if (checked.ok) return { explanation: checked.value, source: 'llm' };
    return { explanation: fallback, source: 'rule_based', fallback_reason: checked.reason };
  } catch (e) {
    return { explanation: fallback, source: 'rule_based', fallback_reason: e instanceof Error ? e.message : 'AI service unavailable.' };
  }
}
