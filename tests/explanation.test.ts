import { describe, expect, it } from 'vitest';
import { phoenixSnapshot } from '../src/data/mock/phoenix';
import { runDriftDetection } from '../src/intelligence/drift-engine';
import { buildExplanationPayload, buildFallbackExplanation, explainFinding, validateGrounded } from '../src/intelligence/explanation-engine';
import { createForgeProvider, createMockProvider, loadSnapshot } from '../src/services/dataProvider';

const setup = () => {
  const snap = phoenixSnapshot();
  const drift = runDriftDetection(snap);
  const finding = drift.findings.find((f) => f.pr_id === 'PR-2203' && f.decision_id === 'D-101')!;
  const payload = buildExplanationPayload(snap, finding, [...snap.evidence, ...drift.derivedEvidence])!;
  return { payload, finding };
};

describe('explanations', () => {
  it('builds a complete rule-based explanation from supplied evidence only', () => {
    const { payload } = setup();
    const e = buildFallbackExplanation(payload);
    expect(e.original_decision).toContain('D-101');
    expect(e.implementation_evidence).toContain("import { LegacyAuthClient } from '../legacy/auth';");
    expect(e.related_jira_issue).toContain('PAY-103');
    expect(e.related_pull_request).toContain('PR-2203');
    expect(e.recommended_verification.length).toBeGreaterThan(10);
  });

  it('falls back when no LLM is configured, when it fails, or when output is invalid', async () => {
    const { payload } = setup();
    expect((await explainFinding(payload)).source).toBe('rule_based');
    const failed = await explainFinding(payload, async () => { throw new Error('503 unavailable'); });
    expect(failed).toMatchObject({ source: 'rule_based', fallback_reason: '503 unavailable' });
    const invalid = await explainFinding(payload, async () => ({ nope: true }));
    expect(invalid.source).toBe('rule_based');
    expect(invalid.fallback_reason).toMatch(/schema/);
  });

  it('accepts grounded model output and rejects invented evidence or identifiers', async () => {
    const { payload } = setup();
    const good = { ...buildFallbackExplanation(payload), conflict_reasoning: 'PAY-103 adds LegacyAuthClient although D-101 requires V2.' };
    expect((await explainFinding(payload, async () => good)).source).toBe('llm');
    const fakeEvidence = { ...good, evidence_ids: ['EV-DIFF-INVENTED'] };
    expect(validateGrounded(fakeEvidence, payload)).toMatchObject({ ok: false });
    const fakeIssue = { ...good, related_jira_issue: 'PAY-999 is also affected' };
    const r = validateGrounded(fakeIssue, payload);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toContain('PAY-999');
  });
});

describe('integration contract', () => {
  it('loads a validated snapshot through the mock provider', async () => {
    const s = await loadSnapshot(createMockProvider(), 'phoenix');
    expect(s.project.data_source).toBe('simulated');
    expect(s.decisions.length).toBeGreaterThanOrEqual(3);
    expect(s.issues.length).toBeGreaterThanOrEqual(5);
    expect(s.pull_requests.length).toBeGreaterThanOrEqual(4);
  });

  it('validates Forge resolver responses and reports bad data clearly', async () => {
    const snap = phoenixSnapshot();
    const answers: Record<string, unknown> = {
      'shipsense.listProjects': [snap.project],
      'shipsense.getProjectContext': snap.project,
      'shipsense.getDecisions': snap.decisions,
      'shipsense.getJiraIssues': snap.issues,
      'shipsense.getPullRequests': snap.pull_requests,
      'shipsense.getDependencies': snap.dependencies,
      'shipsense.getEvidence': snap.evidence,
      'shipsense.getRelationships': snap.relationships,
    };
    const ok = createForgeProvider(async (fn) => answers[fn]);
    expect((await loadSnapshot(ok, 'phoenix')).issues).toHaveLength(snap.issues.length);
    const bad = createForgeProvider(async (fn) => (fn === 'shipsense.getPullRequests' ? [{ pr_id: 1 }] : answers[fn]));
    await expect(loadSnapshot(bad, 'phoenix')).rejects.toThrow(/shipsense.getPullRequests/);
  });
});
