import type { EngineeringDecision, GraphRelationship, ProjectSnapshot } from '../types/schemas';

export function findRelationship(
  snapshot: ProjectSnapshot,
  from: string,
  to: string,
  type?: GraphRelationship['relation_type'],
): GraphRelationship | undefined {
  return snapshot.relationships.find((r) => r.from_id === from && r.to_id === to && (!type || r.relation_type === type));
}

/** Decision versions grouped by stable decision key, sorted ascending by version. */
export function versionsByDecision(decisions: EngineeringDecision[]): Map<string, EngineeringDecision[]> {
  const map = new Map<string, EngineeringDecision[]>();
  for (const d of decisions) map.set(d.decision_id, [...(map.get(d.decision_id) ?? []), d]);
  for (const list of map.values()) list.sort((a, b) => a.version - b.version);
  return map;
}

/** The version the team currently lives by: latest approved, else the latest version. */
export function activeVersion(versions: EngineeringDecision[]): EngineeringDecision {
  const approved = versions.filter((v) => v.status === 'approved');
  return (approved.length ? approved : versions)[(approved.length ? approved : versions).length - 1];
}

export const latestVersion = (versions: EngineeringDecision[]) => versions[versions.length - 1];

export function activeDecisions(decisions: EngineeringDecision[]): EngineeringDecision[] {
  return [...versionsByDecision(decisions).values()].map(activeVersion);
}

export function latestDecisions(decisions: EngineeringDecision[]): EngineeringDecision[] {
  return [...versionsByDecision(decisions).values()].map(latestVersion);
}

/** A decision version that is newer than the approved one (e.g. a Confluence edit awaiting approval). */
export function pendingVersion(versions: EngineeringDecision[]): EngineeringDecision | null {
  const active = activeVersion(versions);
  const newer = versions.filter((v) => v.version > active.version);
  return newer.length ? newer[newer.length - 1] : null;
}
