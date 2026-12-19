/**
 * Integration contract between the intelligence/frontend layer and the Atlassian (Forge) layer.
 * The UI only talks to this interface. It never calls Jira, Confluence or Bitbucket directly.
 * See docs/INTEGRATION_CONTRACT.md for the payload each method must return.
 */
import { z } from 'zod';
import {
  DependencyNodeSchema,
  EngineeringDecisionSchema,
  EvidenceSchema,
  GraphRelationshipSchema,
  JiraIssueSchema,
  ProjectContextSchema,
  ProjectSnapshotSchema,
  PullRequestSchema,
  type DependencyNode,
  type EngineeringDecision,
  type Evidence,
  type GraphRelationship,
  type JiraIssue,
  type ProjectContext,
  type ProjectSnapshot,
  type PullRequest,
} from '../types/schemas';
import { atlasSnapshot, phoenixSnapshot } from '../data/mock/phoenix';

export interface AtlassianDataProvider {
  readonly id: 'mock' | 'forge';
  listProjects(): Promise<ProjectContext[]>;
  loadProjectContext(projectId: string): Promise<ProjectContext>;
  /** All versions of all decisions in the project. */
  loadDecisions(projectId: string): Promise<EngineeringDecision[]>;
  loadDecisionVersions(projectId: string, decisionId: string): Promise<EngineeringDecision[]>;
  loadJiraIssues(projectId: string): Promise<JiraIssue[]>;
  loadPullRequests(projectId: string): Promise<PullRequest[]>;
  loadDependencies(projectId: string): Promise<DependencyNode[]>;
  loadEvidence(projectId: string): Promise<Evidence[]>;
  loadGraphRelationships(projectId: string): Promise<GraphRelationship[]>;
}

/** Loads and validates a complete project snapshot through the provider contract. */
export async function loadSnapshot(provider: AtlassianDataProvider, projectId: string): Promise<ProjectSnapshot> {
  const [project, decisions, issues, pull_requests, dependencies, evidence, relationships] = await Promise.all([
    provider.loadProjectContext(projectId),
    provider.loadDecisions(projectId),
    provider.loadJiraIssues(projectId),
    provider.loadPullRequests(projectId),
    provider.loadDependencies(projectId),
    provider.loadEvidence(projectId),
    provider.loadGraphRelationships(projectId),
  ]);
  const parsed = ProjectSnapshotSchema.safeParse({ project, decisions, issues, pull_requests, dependencies, evidence, relationships });
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new Error(`Data from the integration layer is invalid at "${first.path.join('.')}": ${first.message}`);
  }
  return parsed.data;
}

const snapshots: Record<string, () => ProjectSnapshot> = { phoenix: phoenixSnapshot, atlas: atlasSnapshot };

/** Simulated provider backed by bundled fixtures. All data is fictional. */
export function createMockProvider(latencyMs = 0): AtlassianDataProvider {
  const get = async (id: string) => {
    if (latencyMs) await new Promise((r) => setTimeout(r, latencyMs));
    const make = snapshots[id];
    if (!make) throw new Error(`Unknown project "${id}".`);
    return make();
  };
  return {
    id: 'mock',
    listProjects: async () => Object.values(snapshots).map((m) => m().project),
    loadProjectContext: async (id) => (await get(id)).project,
    loadDecisions: async (id) => (await get(id)).decisions,
    loadDecisionVersions: async (id, d) => (await get(id)).decisions.filter((x) => x.decision_id === d),
    loadJiraIssues: async (id) => (await get(id)).issues,
    loadPullRequests: async (id) => (await get(id)).pull_requests,
    loadDependencies: async (id) => (await get(id)).dependencies,
    loadEvidence: async (id) => (await get(id)).evidence,
    loadGraphRelationships: async (id) => (await get(id)).relationships,
  };
}

/** Matches `invoke` from `@forge/bridge`. */
export type ForgeInvoke = (functionKey: string, payload?: Record<string, unknown>) => Promise<unknown>;

/**
 * Provider for Forge Custom UI. The partner registers resolver functions with the names below
 * (see docs/INTEGRATION_CONTRACT.md) and passes `invoke` from `@forge/bridge`:
 *
 *   import { invoke } from '@forge/bridge';
 *   registerProvider(createForgeProvider(invoke));
 *
 * Every response is validated, so malformed data produces a clear error instead of wrong analysis.
 */
export function createForgeProvider(invoke: ForgeInvoke): AtlassianDataProvider {
  const call = async <T>(fn: string, schema: z.ZodType<T>, payload?: Record<string, unknown>): Promise<T> => {
    const parsed = schema.safeParse(await invoke(fn, payload));
    if (!parsed.success) throw new Error(`Forge resolver "${fn}" returned invalid data: ${parsed.error.issues[0].message}`);
    return parsed.data;
  };
  return {
    id: 'forge',
    listProjects: () => call('shipsense.listProjects', z.array(ProjectContextSchema)),
    loadProjectContext: (projectId) => call('shipsense.getProjectContext', ProjectContextSchema, { projectId }),
    loadDecisions: (projectId) => call('shipsense.getDecisions', z.array(EngineeringDecisionSchema), { projectId }),
    loadDecisionVersions: (projectId, decisionId) => call('shipsense.getDecisionVersions', z.array(EngineeringDecisionSchema), { projectId, decisionId }),
    loadJiraIssues: (projectId) => call('shipsense.getJiraIssues', z.array(JiraIssueSchema), { projectId }),
    loadPullRequests: (projectId) => call('shipsense.getPullRequests', z.array(PullRequestSchema), { projectId }),
    loadDependencies: (projectId) => call('shipsense.getDependencies', z.array(DependencyNodeSchema), { projectId }),
    loadEvidence: (projectId) => call('shipsense.getEvidence', z.array(EvidenceSchema), { projectId }),
    loadGraphRelationships: (projectId) => call('shipsense.getRelationships', z.array(GraphRelationshipSchema), { projectId }),
  };
}

let registered: AtlassianDataProvider | null = null;
export const registerProvider = (p: AtlassianDataProvider) => {
  registered = p;
};
export function getProvider(): AtlassianDataProvider {
  if (registered) return registered;
  const source = (import.meta as any).env?.VITE_DATA_SOURCE ?? 'mock';
  if (source === 'forge') throw new Error('VITE_DATA_SOURCE=forge but no Forge provider was registered. Call registerProvider(createForgeProvider(invoke)) before rendering.');
  registered = createMockProvider();
  return registered;
}
