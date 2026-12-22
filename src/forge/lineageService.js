// Builds the decision lineage graph (relationships + Jira evidence) from retrieved Atlassian data.
// Pure functions: no network access, so every edge can be traced to the input that produced it.
//
// Verification rules (docs/INTEGRATION_CONTRACT.md): an edge is `verified` only when it comes from an
// explicit link (Jira label `decision-D-101`, Jira issue link, PR-to-issue key). A decision key that is
// merely mentioned in issue text is `inferred` with lower confidence.

const INFERRED_CONFIDENCE = 0.7;

const edge = (from_id, to_id, relation_type, provenance, confidence, verification_status, evidence_ids) => ({
  from_id,
  to_id,
  relation_type,
  provenance,
  confidence,
  verification_status,
  ...(evidence_ids?.length ? { evidence_ids } : {}),
});

/** EV-JIRA-<key>: the issue text a link or finding can cite. */
export function jiraEvidence(records) {
  return records.map(({ issue, updatedAt }) => ({
    evidence_id: `EV-JIRA-${issue.jira_issue_key}`,
    source_type: 'jira',
    source_id: issue.jira_issue_key,
    source_url: issue.source_url,
    snippet: issue.description || issue.summary,
    line_reference: null,
    timestamp: updatedAt,
    confidence: 1,
    origin: 'provider',
  }));
}

/**
 * @param {{decisions: any[], issueRecords: any[], pullRequests?: any[]}} input
 * @returns {{issues: any[], pullRequests: any[], relationships: any[], evidence: any[], dependencies: any[], warnings: string[]}}
 */
export function buildLineage({ decisions, issueRecords, pullRequests = [] }) {
  const warnings = [];
  const knownDecisions = new Set(decisions.map((d) => d.decision_id));
  const issueKeys = new Set(issueRecords.map((r) => r.issue.jira_issue_key));

  // Requirement ids are stable across versions, so use the union. Remember the newest version that has each.
  const reqsByDecision = new Map();
  const latestVersionFor = new Map();
  for (const d of [...decisions].sort((a, b) => a.version - b.version)) {
    const reqs = reqsByDecision.get(d.decision_id) ?? new Map();
    for (const r of d.requirements) {
      reqs.set(r.requirement_id, d);
      latestVersionFor.set(r.requirement_id, d);
    }
    reqsByDecision.set(d.decision_id, reqs);
  }

  const relationships = [];

  for (const [decisionId, reqs] of reqsByDecision) {
    for (const [reqId, d] of reqs) {
      relationships.push(edge(decisionId, reqId, 'contains', `Requirement ${reqId} on Confluence page ${d.source_page_id}`, 1, 'verified', [`EV-DEC-${d.version_id}`]));
    }
  }

  const issues = [];
  for (const { issue, explicitDecisionIds } of issueRecords) {
    const key = issue.jira_issue_key;
    const decisionIds = [];
    for (const decisionId of issue.decision_ids) {
      if (!knownDecisions.has(decisionId)) {
        warnings.push(`${key} references ${decisionId}, which is not a decision page ShipSense can read; link ignored.`);
        continue;
      }
      decisionIds.push(decisionId);
      const explicit = explicitDecisionIds.includes(decisionId);
      const provenance = explicit ? `Jira label decision-${decisionId} on ${key}` : `${decisionId} mentioned in the text of ${key}; no formal link`;
      const from = [...(reqsByDecision.get(decisionId)?.keys() ?? [])];
      // A decision with no parsed requirements links at decision level so the issue is still traced.
      for (const f of from.length ? from : [decisionId]) {
        relationships.push(edge(f, key, 'implemented_by', provenance, explicit ? 1 : INFERRED_CONFIDENCE, explicit ? 'verified' : 'inferred', [`EV-JIRA-${key}`]));
      }
    }

    const dependencies = issue.dependencies.filter((up) => {
      if (issueKeys.has(up)) return true;
      warnings.push(`${key} is blocked by ${up}, which is outside the loaded project; dependency ignored.`);
      return false;
    });
    for (const up of dependencies) relationships.push(edge(up, key, 'enables', `Jira issue link: ${key} is blocked by ${up}`, 1, 'verified'));

    issues.push({ ...issue, decision_ids: decisionIds, dependencies });
  }

  const cleanPullRequests = [];
  for (const pr of pullRequests) {
    const linked = [];
    for (const key of pr.jira_issue_keys) {
      if (!issueKeys.has(key)) {
        warnings.push(`${pr.pr_id} references ${key}, which is outside the loaded project; link ignored.`);
        continue;
      }
      linked.push(key);
      relationships.push(edge(key, pr.pr_id, 'implemented_in', `Pull request ${pr.pr_id} references Jira issue key ${key}`, 1, 'verified', [`EV-PR-${pr.pr_id}`]));
    }
    cleanPullRequests.push({ ...pr, jira_issue_keys: linked });
  }

  // No integration supplies non-Jira downstream nodes yet, so none are reported (nothing is invented).
  return { issues, pullRequests: cleanPullRequests, relationships, evidence: jiraEvidence(issueRecords), dependencies: [], warnings: [...new Set(warnings)] };
}
