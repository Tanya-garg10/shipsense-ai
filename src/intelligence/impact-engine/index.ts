import type {
  AffectedItem,
  ChangedRequirement,
  EngineeringDecision,
  GraphRelationship,
  ImpactClassification,
  ImpactReport,
  ProjectSnapshot,
  Requirement,
} from '../../types/schemas';
import { compilePatterns, matchPattern, parseUnifiedDiff } from '../../utils/diff';
import { diffEvidenceId, issueEvidenceId, prEvidenceId } from '../../utils/ids';

export class ImpactReplayError extends Error {
  constructor(public code: 'UNKNOWN_VERSION' | 'SAME_VERSION', message: string) {
    super(message);
  }
}

export interface RequirementComparison {
  requirement_id: string;
  change_type: 'added' | 'removed' | 'modified' | 'unchanged';
  previous: Requirement | null;
  current: Requirement | null;
}

const PRECEDENCE: Record<ImpactClassification, number> = {
  directly_affected: 4,
  potentially_affected: 3,
  requires_verification: 2,
  no_known_impact: 1,
};

const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Compares two decision versions requirement by requirement (stable requirement ids). */
export function compareDecisionVersions(previous: EngineeringDecision, current: EngineeringDecision): RequirementComparison[] {
  const prev = new Map(previous.requirements.map((r) => [r.requirement_id, r]));
  const curr = new Map(current.requirements.map((r) => [r.requirement_id, r]));
  const ids = [...new Set([...prev.keys(), ...curr.keys()])];
  return ids.map((id) => {
    const p = prev.get(id) ?? null;
    const c = curr.get(id) ?? null;
    let change_type: RequirementComparison['change_type'] = 'unchanged';
    if (!p) change_type = 'added';
    else if (!c) change_type = 'removed';
    else if (
      p.text !== c.text ||
      !sameList(p.required_patterns, c.required_patterns) ||
      !sameList(p.forbidden_patterns, c.forbidden_patterns)
    )
      change_type = 'modified';
    return { requirement_id: id, change_type, previous: p, current: c };
  });
}

function workState(status: string): AffectedItem['work_state'] {
  if (status === 'Done' || status === 'merged') return 'completed';
  if (status === 'In Progress' || status === 'In Review' || status === 'open') return 'active';
  if (status === 'To Do') return 'not_started';
  return 'not_applicable';
}

function actionFor(c: ImpactClassification, ws: AffectedItem['work_state'], d: EngineeringDecision, via?: string): string {
  const ref = `${d.decision_id} v${d.version}`;
  if (c === 'directly_affected') {
    if (ws === 'completed') return `Revalidate the completed work against ${ref}; plan a change if it still follows the previous version.`;
    if (ws === 'active') return `Update the in-flight work to match ${ref} before it is merged or released.`;
    return `Update scope and acceptance criteria to ${ref} before work starts.`;
  }
  if (c === 'potentially_affected')
    return `Check whether the change in ${via ?? 'the upstream item'} alters inputs, interfaces or behaviour this item relies on.`;
  if (c === 'requires_verification') return `Verify manually. The relationship to ${ref} is not confirmed, so do not assume this item is broken.`;
  return 'No action. No known relationship to the changed requirements.';
}

interface Candidate extends AffectedItem {}

function upsert(map: Map<string, Candidate>, item: Candidate) {
  const existing = map.get(item.item_id);
  if (!existing) {
    map.set(item.item_id, item);
    return;
  }
  const [winner, loser] = PRECEDENCE[item.classification] > PRECEDENCE[existing.classification] ? [item, existing] : [existing, item];
  map.set(item.item_id, {
    ...winner,
    evidence_ids: [...new Set([...winner.evidence_ids, ...loser.evidence_ids])],
    reason: winner.reason === loser.reason ? winner.reason : `${winner.reason} Also: ${loser.reason}`,
    confidence: Math.max(winner.confidence, loser.confidence),
  });
}

export function runImpactReplay(
  snapshot: ProjectSnapshot,
  decisionId: string,
  previousVersion: number,
  currentVersion: number,
  now: string = new Date().toISOString(),
): ImpactReport {
  const find = (v: number) => snapshot.decisions.find((d) => d.decision_id === decisionId && d.version === v);
  const prev = find(previousVersion);
  const curr = find(currentVersion);
  if (!prev || !curr) throw new ImpactReplayError('UNKNOWN_VERSION', `Decision ${decisionId} has no version ${!prev ? previousVersion : currentVersion}.`);
  if (prev.version === curr.version) throw new ImpactReplayError('SAME_VERSION', 'Choose two different versions to compare.');

  const warnings: string[] = [];
  const comparison = compareDecisionVersions(prev, curr);
  const changed: ChangedRequirement[] = comparison
    .filter((c) => c.change_type !== 'unchanged')
    .map((c) => ({
      requirement_id: c.requirement_id,
      change_type: c.change_type as ChangedRequirement['change_type'],
      previous_text: c.previous?.text ?? null,
      current_text: c.current?.text ?? null,
      previous_required_patterns: c.previous?.required_patterns ?? [],
      current_required_patterns: c.current?.required_patterns ?? [],
      current_forbidden_patterns: c.current?.forbidden_patterns ?? [],
    }));

  const items = new Map<string, Candidate>();
  const issueByKey = new Map(snapshot.issues.map((i) => [i.jira_issue_key, i]));
  const depById = new Map(snapshot.dependencies.map((d) => [d.dependency_id, d]));
  const prById = new Map(snapshot.pull_requests.map((p) => [p.pr_id, p]));
  const reqIdsChanged = new Set(changed.map((c) => c.requirement_id));
  const relEvidence = (r: GraphRelationship) => (r.evidence_ids ?? []).filter((id) => snapshot.evidence.some((e) => e.evidence_id === id));

  // 1) Direct links: changed requirement -> implemented_by -> Jira issue.
  const direct = new Map<string, { rel: GraphRelationship; reqId: string }>();
  for (const r of snapshot.relationships) {
    if (r.relation_type !== 'implemented_by' || !reqIdsChanged.has(r.from_id)) continue;
    if (!issueByKey.has(r.to_id)) {
      warnings.push(`Relationship ${r.from_id} -> ${r.to_id} points to an issue that was not supplied and was ignored.`);
      continue;
    }
    const known = direct.get(r.to_id);
    if (!known || (known.rel.verification_status !== 'verified' && r.verification_status === 'verified')) direct.set(r.to_id, { rel: r, reqId: r.from_id });
  }
  for (const c of changed) {
    if (!snapshot.relationships.some((r) => r.relation_type === 'implemented_by' && r.from_id === c.requirement_id))
      warnings.push(`Changed requirement ${c.requirement_id} has no linked Jira issues. Its impact cannot be traced.`);
  }

  // Issues linked only at decision level (no requirement edge) are surfaced for verification, not asserted.
  for (const i of snapshot.issues) {
    if (direct.has(i.jira_issue_key) || !i.decision_ids.includes(decisionId)) continue;
    const hasRequirementEdge = snapshot.relationships.some((r) => r.relation_type === 'implemented_by' && r.to_id === i.jira_issue_key);
    if (hasRequirementEdge) continue; // linked to requirements that did not change
    items.set(i.jira_issue_key, {
      item_id: i.jira_issue_key,
      item_type: 'jira_issue',
      summary: i.summary,
      current_status: i.status,
      work_state: workState(i.status),
      classification: 'requires_verification',
      relationship: `Linked to ${decisionId} at decision level only`,
      relationship_path: [decisionId, i.jira_issue_key],
      relationship_verified: false,
      evidence_ids: [issueEvidenceId(i.jira_issue_key)].filter((id) => snapshot.evidence.some((e) => e.evidence_id === id)),
      reason: `${i.jira_issue_key} references ${decisionId} but no requirement-level link exists.`,
      recommended_action: actionFor('requires_verification', workState(i.status), curr),
      confidence: 0.4,
    });
  }

  const reqLabel = (id: string) => changed.find((c) => c.requirement_id === id)?.change_type ?? 'changed';
  const queue: { id: string; depth: number; path: string[]; verified: boolean; conf: number }[] = [];
  for (const [key, { rel, reqId }] of direct) {
    const issue = issueByKey.get(key)!;
    const verified = rel.verification_status === 'verified';
    const ws = workState(issue.status);
    const cls: ImpactClassification = verified ? 'directly_affected' : 'requires_verification';
    upsert(items, {
      item_id: key,
      item_type: 'jira_issue',
      summary: issue.summary,
      current_status: issue.status,
      work_state: ws,
      classification: cls,
      relationship: `${reqId} (${reqLabel(reqId)}) is implemented by ${key}`,
      relationship_path: [decisionId, reqId, key],
      relationship_verified: verified,
      evidence_ids: [...new Set([...relEvidence(rel), issueEvidenceId(key)].filter((id) => snapshot.evidence.some((e) => e.evidence_id === id)))],
      reason: verified
        ? `${key} implements requirement ${reqId}, which was ${reqLabel(reqId)} between v${prev.version} and v${curr.version}. Link source: ${rel.provenance}.`
        : `${key} may implement ${reqId}, but the link is ${rel.verification_status} (${rel.provenance}).`,
      recommended_action: actionFor(cls, ws, curr),
      confidence: rel.confidence,
    });
    queue.push({ id: key, depth: 0, path: [decisionId, reqId, key], verified, conf: rel.confidence });
  }

  // 2) Downstream traversal over known dependency edges (multi-source BFS, cycle-safe).
  const visited = new Set(queue.map((q) => q.id));
  while (queue.length) {
    const cur = queue.shift()!;
    for (const r of snapshot.relationships.filter((x) => (x.relation_type === 'enables' || x.relation_type === 'feeds') && x.from_id === cur.id)) {
      if (visited.has(r.to_id)) continue;
      const issue = issueByKey.get(r.to_id);
      const dep = depById.get(r.to_id);
      if (!issue && !dep) {
        warnings.push(`Dependency edge ${r.from_id} -> ${r.to_id} points to an unknown item and was ignored.`);
        continue;
      }
      visited.add(r.to_id);
      const verified = cur.verified && r.verification_status === 'verified';
      const conf = Number((cur.conf * r.confidence).toFixed(2));
      const cls: ImpactClassification = verified && conf >= 0.6 ? 'potentially_affected' : 'requires_verification';
      const path = [...cur.path, r.to_id];
      const status = issue ? issue.status : dep!.kind;
      const ws = issue ? workState(issue.status) : 'not_applicable';
      upsert(items, {
        item_id: r.to_id,
        item_type: issue ? 'jira_issue' : 'dependency',
        summary: issue ? issue.summary : dep!.name,
        current_status: status,
        work_state: ws,
        classification: cls,
        relationship: `${r.from_id} ${r.relation_type === 'feeds' ? 'feeds' : 'enables'} ${r.to_id}`,
        relationship_path: path,
        relationship_verified: verified,
        evidence_ids: [...new Set([...relEvidence(r), ...(issue ? [issueEvidenceId(r.to_id)] : [])].filter((id) => snapshot.evidence.some((e) => e.evidence_id === id)))],
        reason: `Downstream of ${cur.id} (${cur.path.length >= 2 ? 'affected' : ''} work) through: ${r.provenance}. ${verified ? 'Every link on the path is verified, but the item is only potentially affected.' : 'At least one link on the path is not verified.'}`.replace('( work)', ''),
        recommended_action: actionFor(cls, ws, curr, cur.id),
        confidence: conf,
      });
      queue.push({ id: r.to_id, depth: cur.depth + 1, path, verified, conf });
    }
  }

  // 3) Pull requests: textual evidence of the previous approach makes a PR directly affected.
  const stale = compilePatterns([
    ...new Set(changed.flatMap((c) => [...c.previous_required_patterns.filter(() => c.change_type !== 'added'), ...c.current_forbidden_patterns])),
  ]);
  const prIdsLinked = new Set<string>();
  for (const [id, item] of [...items]) {
    if (item.item_type !== 'jira_issue') continue;
    for (const r of snapshot.relationships.filter((x) => x.relation_type === 'implemented_in' && x.from_id === id)) {
      const pr = prById.get(r.to_id);
      if (!pr) {
        warnings.push(`Pull request ${r.to_id} linked to ${id} was not supplied and was ignored.`);
        continue;
      }
      prIdsLinked.add(pr.pr_id);
      const hits = parseUnifiedDiff(pr.diff_content).filter((l) => l.kind !== 'del' && matchPattern(l.text, stale));
      const evidence = hits.map((l) => diffEvidenceId(pr.pr_id, l.file, l.line));
      const ws = workState(pr.status);
      const cls: ImpactClassification = hits.length ? 'directly_affected' : 'requires_verification';
      upsert(items, {
        item_id: pr.pr_id,
        item_type: 'pull_request',
        summary: pr.title,
        current_status: pr.status,
        work_state: ws,
        classification: cls,
        relationship: `${id} is implemented in ${pr.pr_id}`,
        relationship_path: [...item.relationship_path, pr.pr_id],
        relationship_verified: item.relationship_verified && r.verification_status === 'verified',
        evidence_ids: [...new Set([...evidence, prEvidenceId(pr.pr_id)].filter((e) => evidence.includes(e) || snapshot.evidence.some((x) => x.evidence_id === e)))],
        reason: hits.length
          ? `The diff contains ${hits.length} line(s) written against the previous approach (for example ${hits[0].file}:${hits[0].line}).`
          : `${pr.pr_id} implements ${id}, but no identifiers from the previous approach appear in its diff.`,
        recommended_action: hits.length
          ? ws === 'completed'
            ? `Re-review the merged diff against ${curr.decision_id} v${curr.version} and schedule a follow-up change.`
            : `Update this open pull request to ${curr.decision_id} v${curr.version} before merge.`
          : actionFor('requires_verification', ws, curr),
        confidence: hits.length ? 0.9 : 0.4,
      });
    }
  }

  // 4) Unlinked PRs that match the previous approach: surfaced as unverified text matches only.
  for (const pr of snapshot.pull_requests) {
    if (prIdsLinked.has(pr.pr_id) || items.has(pr.pr_id)) continue;
    const lines = parseUnifiedDiff(pr.diff_content).filter((l) => l.kind === 'add' && matchPattern(l.text, stale));
    if (!lines.length || snapshot.relationships.some((r) => r.to_id === pr.pr_id)) continue;
    upsert(items, {
      item_id: pr.pr_id,
      item_type: 'pull_request',
      summary: pr.title,
      current_status: pr.status,
      work_state: workState(pr.status),
      classification: 'requires_verification',
      relationship: 'Text match only; no Jira or Confluence link connects this pull request to the decision',
      relationship_path: [pr.pr_id],
      relationship_verified: false,
      evidence_ids: lines.map((l) => diffEvidenceId(pr.pr_id, l.file, l.line)),
      reason: `An added line mentions the previous approach (${lines[0].file}:${lines[0].line}), but nothing links ${pr.pr_id} to ${decisionId}.`,
      recommended_action: actionFor('requires_verification', workState(pr.status), curr),
      confidence: 0.45,
    });
  }

  // 5) Everything else in the project has no known impact.
  for (const i of snapshot.issues) {
    if (items.has(i.jira_issue_key)) continue;
    upsert(items, {
      item_id: i.jira_issue_key,
      item_type: 'jira_issue',
      summary: i.summary,
      current_status: i.status,
      work_state: workState(i.status),
      classification: 'no_known_impact',
      relationship: 'No known relationship to the changed requirements',
      relationship_path: [],
      relationship_verified: false,
      evidence_ids: [],
      reason: `No supplied relationship connects ${i.jira_issue_key} to ${decisionId}.`,
      recommended_action: actionFor('no_known_impact', workState(i.status), curr),
      confidence: 0.5,
    });
  }
  for (const d of snapshot.dependencies) {
    if (items.has(d.dependency_id)) continue;
    upsert(items, {
      item_id: d.dependency_id,
      item_type: 'dependency',
      summary: d.name,
      current_status: d.kind,
      work_state: 'not_applicable',
      classification: 'no_known_impact',
      relationship: 'No known relationship to the changed requirements',
      relationship_path: [],
      relationship_verified: false,
      evidence_ids: [],
      reason: `No supplied relationship connects ${d.dependency_id} to ${decisionId}.`,
      recommended_action: actionFor('no_known_impact', 'not_applicable', curr),
      confidence: 0.5,
    });
  }

  const affected = [...items.values()].sort(
    (a, b) => PRECEDENCE[b.classification] - PRECEDENCE[a.classification] || a.item_id.localeCompare(b.item_id),
  );
  const count = (c: ImpactClassification) => affected.filter((a) => a.classification === c).length;
  const issuesOnly = affected.filter((a) => a.item_type === 'jira_issue');
  const impacted = (a: AffectedItem) => a.classification !== 'no_known_impact';

  return {
    report_id: `IR-${decisionId}-v${prev.version}-v${curr.version}`,
    decision_id: decisionId,
    previous_version: prev.version,
    current_version: curr.version,
    statement_change: { previous: prev.statement, current: curr.statement },
    changed_requirements: changed,
    affected_items: affected,
    summary: {
      directly_affected: count('directly_affected'),
      potentially_affected: count('potentially_affected'),
      requires_verification: count('requires_verification'),
      no_known_impact: count('no_known_impact'),
      completed_needing_revalidation: issuesOnly.filter((a) => impacted(a) && a.work_state === 'completed').length,
      active_needing_changes: issuesOnly.filter((a) => impacted(a) && a.work_state === 'active').length,
    },
    warnings: [...new Set(warnings)],
    generated_at: now,
  };
}

export function impactReportToMarkdown(r: ImpactReport): string {
  const lines = [
    `# Impact report ${r.report_id}`,
    `Generated ${r.generated_at} from simulated or supplied project data.`,
    '',
    `**Decision ${r.decision_id}**, v${r.previous_version} to v${r.current_version}`,
    `- Before: ${r.statement_change.previous}`,
    `- After: ${r.statement_change.current}`,
    '',
    '## Changed requirements',
    ...r.changed_requirements.map((c) => `- ${c.requirement_id} (${c.change_type}): ${c.current_text ?? c.previous_text}`),
    '',
    '## Affected work',
  ];
  for (const a of r.affected_items.filter((x) => x.classification !== 'no_known_impact')) {
    lines.push(`- **${a.item_id}** [${a.classification.replace(/_/g, ' ')}, ${a.current_status}] ${a.summary}`);
    lines.push(`  - Why: ${a.reason}`);
    lines.push(`  - Action: ${a.recommended_action}`);
    lines.push(`  - Evidence: ${a.evidence_ids.join(', ') || 'none'}`);
  }
  if (r.warnings.length) lines.push('', '## Warnings', ...r.warnings.map((w) => `- ${w}`));
  return lines.join('\n');
}
