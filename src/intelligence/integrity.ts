import type { ProjectSnapshot } from '../types/schemas';

/** Checks that supplied data is internally consistent. Used in tests and surfaced for partner integration debugging. */
export function validateSnapshotIntegrity(s: ProjectSnapshot): string[] {
  const problems: string[] = [];
  const issueKeys = new Set(s.issues.map((i) => i.jira_issue_key));
  const prIds = new Set(s.pull_requests.map((p) => p.pr_id));
  const depIds = new Set(s.dependencies.map((d) => d.dependency_id));
  const decisionKeys = new Set(s.decisions.map((d) => d.decision_id));
  const reqIds = new Set(s.decisions.flatMap((d) => d.requirements.map((r) => r.requirement_id)));
  const evidenceIds = new Set(s.evidence.map((e) => e.evidence_id));
  const versionIds = new Set(s.decisions.map((d) => d.version_id));
  const known = new Set([...issueKeys, ...prIds, ...depIds, ...decisionKeys, ...reqIds]);

  for (const d of s.decisions) {
    if (d.previous_version_id && !versionIds.has(d.previous_version_id)) problems.push(`${d.version_id}: unknown previous_version_id ${d.previous_version_id}`);
    if (d.version_id !== `${d.decision_id}@v${d.version}`) problems.push(`${d.version_id}: version_id must equal decision_id@vVERSION`);
  }
  for (const i of s.issues) {
    for (const k of i.decision_ids) if (!decisionKeys.has(k)) problems.push(`${i.jira_issue_key}: unknown decision ${k}`);
    for (const k of i.dependencies) if (!issueKeys.has(k)) problems.push(`${i.jira_issue_key}: unknown dependency ${k}`);
  }
  for (const p of s.pull_requests) for (const k of p.jira_issue_keys) if (!issueKeys.has(k)) problems.push(`${p.pr_id}: unknown Jira issue ${k}`);
  for (const r of s.relationships) {
    if (!known.has(r.from_id)) problems.push(`relationship ${r.from_id}->${r.to_id}: unknown from_id`);
    if (!known.has(r.to_id)) problems.push(`relationship ${r.from_id}->${r.to_id}: unknown to_id`);
    for (const e of r.evidence_ids ?? []) if (!evidenceIds.has(e)) problems.push(`relationship ${r.from_id}->${r.to_id}: unknown evidence ${e}`);
  }
  // Jira dependencies must be mirrored by an 'enables' edge, and PR links by 'implemented_in'.
  for (const i of s.issues)
    for (const up of i.dependencies)
      if (!s.relationships.some((r) => r.relation_type === 'enables' && r.from_id === up && r.to_id === i.jira_issue_key))
        problems.push(`${i.jira_issue_key} depends on ${up} but no 'enables' relationship exists`);
  for (const p of s.pull_requests)
    for (const k of p.jira_issue_keys)
      if (!s.relationships.some((r) => r.relation_type === 'implemented_in' && r.from_id === k && r.to_id === p.pr_id))
        problems.push(`${p.pr_id} links ${k} but no 'implemented_in' relationship exists`);
  return problems;
}
