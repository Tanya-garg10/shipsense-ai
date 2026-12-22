/**
 * Integration contract between the intelligence/frontend layer and the Atlassian (Forge) layer.
 * The UI only talks to this interface. It never calls Jira, Confluence or Bitbucket directly.
 * See docs/INTEGRATION_CONTRACT.md for the payload each method must return.
 */
import { z } from 'zod';
import {
  DependencyNodeSchema,
  EngineeringDecisionSchema,
  ConnectionStatusSchema,
  EvidenceSchema,
  FindingReviewSchema,
  IntegrationSettingsSchema,
  LlmStatusSchema,
  GraphRelationshipSchema,
  JiraIssueSchema,
  ProjectContextSchema,
  ProjectSnapshotSchema,
  PullRequestSchema,
  type DependencyNode,
  type EngineeringDecision,
  type ConnectionStatus,
  type Evidence,
  type FindingReview,
  type IntegrationSettings,
  type LlmStatus,
  type ReviewStatus,
  type GraphRelationship,
  type JiraIssue,
  type ProjectContext,
  type ProjectSnapshot,
  type PullRequest,
} from '../types/schemas';
import { atlasSnapshot, phoenixSnapshot } from '../data/mock/phoenix';
import type { ExplanationPayload } from '../intelligence/explanation-engine';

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
  /** Human reviews of findings. Optional: a provider without it simply cannot persist reviews. */
  loadReviews?(projectId: string): Promise<FindingReview[]>;
  saveReview?(projectId: string, input: ReviewInput): Promise<FindingReview>;
  /** Where reviews are kept, shown to the user so a session-only store is never mistaken for a saved one. */
  readonly reviewStorage?: 'session' | 'forge';
  /** Live-integration only. Absent for simulated data, which has no Atlassian connection to report on. */
  loadConnectionStatus?(): Promise<ConnectionStatus>;
  loadSettings?(): Promise<IntegrationSettings>;
  saveSettings?(settings: IntegrationSettings): Promise<IntegrationSettings>;
  /** Starts the Bitbucket OAuth consent flow for the signed-in user. */
  connectBitbucket?(): Promise<void>;
  /**
   * Optional AI explanations served by this provider (the Forge backend). When absent the app falls back to
   * the standalone FastAPI service (local development). Output is untrusted until the explanation engine validates it.
   */
  loadLlmStatus?(): Promise<LlmStatus>;
  requestExplanation?(payload: ExplanationPayload): Promise<unknown>;
  /** Human-readable notes about data that was skipped or could not be read (diagnostics). */
  loadWarnings?(projectId: string): Promise<string[]>;
}

export interface ReviewInput {
  findingId: string;
  status: ReviewStatus;
  note: string;
  fingerprint: string;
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
  const reviews = new Map<string, FindingReview>(); // session only: nothing is persisted for simulated data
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
    reviewStorage: 'session',
    loadReviews: async () => [...reviews.values()],
    saveReview: async (_id, input) => {
      const review: FindingReview = { finding_id: input.findingId, status: input.status, note: input.note, fingerprint: input.fingerprint, reviewed_by: 'demo-user', reviewed_at: new Date().toISOString() };
      reviews.set(review.finding_id, review);
      return review;
    },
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
    loadConnectionStatus: () => call('shipsense.getConnectionStatus', ConnectionStatusSchema),
    loadSettings: () => call('shipsense.getSettings', IntegrationSettingsSchema),
    saveSettings: (settings) => call('shipsense.saveSettings', IntegrationSettingsSchema, { ...settings }),
    connectBitbucket: async () => void (await invoke('shipsense.connectBitbucket')),
    loadLlmStatus: () => call('shipsense.getLlmStatus', LlmStatusSchema),
    requestExplanation: (payload) => invoke('shipsense.explainFinding', { payload: payload as unknown as Record<string, unknown> }),
    loadWarnings: (projectId) => call('shipsense.getProjectWarnings', z.array(z.string()), { projectId }),
    reviewStorage: 'forge',
    loadReviews: (projectId) => call('shipsense.getReviews', z.array(FindingReviewSchema), { projectId }),
    saveReview: (projectId, input) => call('shipsense.saveReview', FindingReviewSchema, { projectId, ...input }),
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
