import { describe, expect, it } from 'vitest';
import { analyzeDecisionVersion, runDriftDetection } from '../src/intelligence/drift-engine';
import { phoenixSnapshot } from '../src/data/mock/phoenix';
import { validateSnapshotIntegrity } from '../src/intelligence/integrity';
import { ProjectSnapshotSchema } from '../src/types/schemas';
import { chain, decision, diffOf, issue, pr, snapshot } from './builders';

describe('fixture integrity', () => {
  it('Phoenix data validates against the Zod schema and is internally consistent', () => {
    expect(ProjectSnapshotSchema.safeParse(phoenixSnapshot()).success).toBe(true);
    expect(validateSnapshotIntegrity(phoenixSnapshot())).toEqual([]);
  });
});

describe('drift detection', () => {
  it('identifies a known contradiction (forbidden identifier on an added line)', () => {
    const s = chain(pr('PR-1', ['T-1'], diffOf('a.ts', ['const c = new LegacyAuth();']), { status: 'open' }));
    const f = analyzeDecisionVersion(s, 'D-1@v1').findings[0];
    expect(f.classification).toBe('potential_drift');
    expect(f.pr_id).toBe('PR-1');
    expect(f.explanation).toContain('a.ts:1');
  });

  it('does not report unrelated evidence as a mismatch', () => {
    const s = chain(pr('PR-1', ['T-1'], diffOf('metrics.ts', ['emit("count")'])));
    const f = analyzeDecisionVersion(s, 'D-1@v1').findings[0];
    expect(f.classification).toBe('no_detected_drift');
    expect(f.confidence).toBeLessThan(0.6);
    expect(f.verification_status).toBe('unverified');
  });

  it('handles missing evidence: no PR and no diff both need human verification', () => {
    const noPr = analyzeDecisionVersion(snapshot(), 'D-1@v1').findings[0];
    expect(noPr.classification).toBe('needs_human_verification');
    expect(noPr.pr_id).toBeNull();
    expect(noPr.verification_status).toBe('insufficient_evidence');
    const noDiff = analyzeDecisionVersion(chain(pr('PR-1', ['T-1'], '')), 'D-1@v1').findings[0];
    expect(noDiff.classification).toBe('needs_human_verification');
    expect(noDiff.explanation).toContain('unavailable');
  });

  it('handles unknown decision versions without guessing', () => {
    const r = analyzeDecisionVersion(snapshot(), 'D-9@v9');
    expect(r.findings).toEqual([]);
    expect(r.warnings[0]).toContain('Unknown decision version');
  });

  it('warns when a decision has no linked issues', () => {
    const r = analyzeDecisionVersion(snapshot({ issues: [issue('T-1', { decision_ids: [] })] }), 'D-1@v1');
    expect(r.findings).toEqual([]);
    expect(r.warnings[0]).toContain('no linked Jira issues');
  });

  it('preserves evidence references and extracts verbatim snippets only', () => {
    const s = chain(pr('PR-1', ['T-1'], diffOf('a.ts', ['import { LegacyAuth } from "x";'])), {
      evidence: [{ evidence_id: 'EV-DEC-D-1@v1', source_type: 'confluence', source_id: 'D-1', source_url: 'u', snippet: 'Use AuthV2', line_reference: null, timestamp: 't', confidence: 1 }],
    });
    const a = analyzeDecisionVersion(s, 'D-1@v1');
    const f = a.findings[0];
    expect(f.evidence_ids).toContain('EV-DEC-D-1@v1');
    const derived = a.derivedEvidence.find((e) => f.evidence_ids.includes(e.evidence_id))!;
    expect(derived.snippet).toBe('import { LegacyAuth } from "x";');
    expect(derived.line_reference).toBe('a.ts:1 (added)');
    expect(f.evidence_ids.every((id) => id === 'EV-DEC-D-1@v1' || a.derivedEvidence.some((e) => e.evidence_id === id))).toBe(true);
  });

  it('distinguishes confirmed mismatch from potential drift', () => {
    const forbidden = diffOf('a.ts', ['new LegacyAuth()']);
    expect(analyzeDecisionVersion(chain(pr('PR-1', ['T-1'], forbidden)), 'D-1@v1').findings[0].classification).toBe('confirmed_mismatch');
    // open PR -> still potential
    expect(analyzeDecisionVersion(chain(pr('PR-1', ['T-1'], forbidden, { status: 'open' })), 'D-1@v1').findings[0].classification).toBe('potential_drift');
    // compliant reference in the same file -> mixed usage, potential
    const mixed = diffOf('a.ts', ['new LegacyAuth()', 'new AuthV2()']);
    expect(analyzeDecisionVersion(chain(pr('PR-1', ['T-1'], mixed)), 'D-1@v1').findings[0].classification).toBe('potential_drift');
    // unverified decision link -> never confirmed
    const unverified = chain(pr('PR-1', ['T-1'], forbidden));
    unverified.relationships = unverified.relationships.map((r) => (r.relation_type === 'implemented_by' ? { ...r, verification_status: 'inferred' as const } : r));
    expect(analyzeDecisionVersion(unverified, 'D-1@v1').findings[0].classification).toBe('potential_drift');
  });

  it('treats a forbidden term in context lines or description only as needs verification', () => {
    const ctxOnly = chain(pr('PR-1', ['T-1'], diffOf('a.ts', ['new AuthV2()'], ['const old = LegacyAuth;'])));
    expect(analyzeDecisionVersion(ctxOnly, 'D-1@v1').findings[0].classification).toBe('needs_human_verification');
    const textOnly = chain(pr('PR-1', ['T-1'], diffOf('a.ts', ['x()']), { description: 'removes LegacyAuth' }));
    expect(analyzeDecisionVersion(textOnly, 'D-1@v1').findings[0].classification).toBe('needs_human_verification');
  });

  it('never labels anything confirmed in the Phoenix demo and flags PR-2203 as potential drift', () => {
    const s = phoenixSnapshot();
    const a = runDriftDetection(s);
    expect(a.findings.some((f) => f.classification === 'confirmed_mismatch')).toBe(false);
    const f = a.findings.find((x) => x.pr_id === 'PR-2203' && x.decision_id === 'D-101')!;
    expect(f.classification).toBe('potential_drift');
    const lines = a.derivedEvidence.filter((e) => f.evidence_ids.includes(e.evidence_id)).map((e) => e.snippet);
    expect(lines).toContain("import { LegacyAuthClient } from '../legacy/auth';");
    expect(a.findings.find((x) => x.pr_id === 'PR-2204' && x.decision_id === 'D-101')!.classification).toBe('needs_human_verification');
    expect(a.findings.find((x) => x.pr_id === 'PR-2201')!.classification).toBe('no_detected_drift');
  });

  it('evaluating against the proposed V3 version surfaces merged V2 usage as confirmed', () => {
    const s = phoenixSnapshot();
    const v2 = s.decisions.find((d) => d.version_id === 'D-101@v2')!;
    const a = runDriftDetection(s, [v2]);
    expect(a.findings.find((f) => f.pr_id === 'PR-2201')!.classification).toBe('confirmed_mismatch');
  });

  it('is deterministic and has unique finding ids', () => {
    const s = phoenixSnapshot();
    const ids = runDriftDetection(s).findings.map((f) => f.finding_id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(runDriftDetection(s)).toEqual(runDriftDetection(s));
    void decision;
  });
});
