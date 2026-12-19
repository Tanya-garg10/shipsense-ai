import type { DriftClassification, DriftFinding, ImpactReport, ProjectSnapshot } from '../../types/schemas';
import { versionsByDecision } from '../../intelligence/graph-utils';

export interface DashboardStats {
  totalDecisions: number;
  decisionsNeedingAttention: string[];
  driftFindings: number;
  findingsByClass: Record<DriftClassification, number>;
  impactedTasks: number;
  impactByState: { name: string; completed: number; active: number }[];
  recentChanges: { decision_id: string; version: number; title: string; updated_at: string; status: string; changed: number | null }[];
  healthScore: number | null;
  healthDetail: string;
}

/** Every number on the dashboard is derived here from supplied data and analysis output. */
export function computeDashboardStats(snapshot: ProjectSnapshot, findings: DriftFinding[], reports: ImpactReport[]): DashboardStats {
  const versions = versionsByDecision(snapshot.decisions);
  const findingsByClass: Record<DriftClassification, number> = { confirmed_mismatch: 0, potential_drift: 0, needs_human_verification: 0, no_detected_drift: 0 };
  findings.forEach((f) => findingsByClass[f.classification]++);
  const attentionFindings = findings.filter((f) => f.classification !== 'no_detected_drift');
  const attention = new Set(attentionFindings.map((f) => f.decision_id));
  const pending = new Set(reports.map((r) => r.decision_id));
  pending.forEach((d) => attention.add(d));

  const impactedIssues = new Set<string>();
  const states = { directly_affected: { completed: 0, active: 0 }, potentially_affected: { completed: 0, active: 0 }, requires_verification: { completed: 0, active: 0 } };
  for (const r of reports)
    for (const a of r.affected_items) {
      if (a.item_type !== 'jira_issue' || a.classification === 'no_known_impact') continue;
      impactedIssues.add(a.item_id);
      if (a.work_state === 'completed') states[a.classification].completed++;
      else if (a.work_state === 'active') states[a.classification].active++;
    }

  const recentChanges = snapshot.decisions
    .map((d) => {
      const rep = reports.find((r) => r.decision_id === d.decision_id && r.current_version === d.version);
      return { decision_id: d.decision_id, version: d.version, title: d.title, updated_at: d.updated_at, status: d.status, changed: rep ? rep.changed_requirements.length : null };
    })
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
    .slice(0, 5);

  const compared = findings.filter((f) => f.pr_id);
  const clean = compared.filter((f) => f.classification === 'no_detected_drift').length;
  return {
    totalDecisions: versions.size,
    decisionsNeedingAttention: [...attention],
    driftFindings: attentionFindings.length,
    findingsByClass,
    impactedTasks: impactedIssues.size,
    impactByState: [
      { name: 'Directly affected', ...states.directly_affected },
      { name: 'Potentially affected', ...states.potentially_affected },
      { name: 'Requires verification', ...states.requires_verification },
    ],
    recentChanges,
    healthScore: compared.length ? Math.round((clean / compared.length) * 100) : null,
    healthDetail: compared.length ? `${clean} of ${compared.length} issue and pull request pairs show no detected drift` : 'No issue and pull request pairs to compare yet',
  };
}
