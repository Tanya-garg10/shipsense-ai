import { z } from 'zod';

/**
 * Normalized data model shared by the UI, the intelligence engines and the
 * Forge integration contract. Every payload crossing the integration boundary
 * is validated with these schemas.
 */

export const DataSourceSchema = z.enum(['simulated', 'forge']);

export const ProjectContextSchema = z.object({
  project_id: z.string(),
  key: z.string(),
  name: z.string(),
  description: z.string(),
  data_source: DataSourceSchema,
});

/** A single checkable statement inside a decision. IDs are stable across versions. */
export const RequirementSchema = z.object({
  requirement_id: z.string(),
  text: z.string(),
  /** Case-insensitive regex sources. Matching an added line is evidence the requirement is honoured. */
  required_patterns: z.array(z.string()),
  /** Case-insensitive regex sources. Matching an added line is evidence of a contradiction. */
  forbidden_patterns: z.array(z.string()),
});

export const DecisionStatusSchema = z.enum(['draft', 'proposed', 'approved', 'superseded']);

export const EngineeringDecisionSchema = z.object({
  /** Stable key shared by all versions, e.g. "D-101". */
  decision_id: z.string(),
  /** Unique per version, e.g. "D-101@v2". */
  version_id: z.string(),
  title: z.string(),
  statement: z.string(),
  status: DecisionStatusSchema,
  version: z.number().int().positive(),
  source_page_id: z.string(),
  source_url: z.string(),
  updated_at: z.string(),
  previous_version_id: z.string().nullable(),
  requirements: z.array(RequirementSchema),
});

export const IssueStatusSchema = z.enum(['To Do', 'In Progress', 'In Review', 'Done']);

export const JiraIssueSchema = z.object({
  jira_issue_key: z.string(),
  summary: z.string(),
  description: z.string(),
  status: IssueStatusSchema,
  decision_ids: z.array(z.string()),
  /** Keys of issues this issue depends on (upstream prerequisites). */
  dependencies: z.array(z.string()),
  source_url: z.string(),
});

export const PullRequestSchema = z.object({
  pr_id: z.string(),
  repository: z.string(),
  title: z.string(),
  description: z.string(),
  url: z.string(),
  jira_issue_keys: z.array(z.string()),
  diff_reference: z.string(),
  /** Unified diff text. Empty string means the diff is unavailable. */
  diff_content: z.string(),
  status: z.enum(['open', 'merged', 'declined']),
});

/** Non-Jira downstream work: a service, job or library that consumes an issue's output. */
export const DependencyNodeSchema = z.object({
  dependency_id: z.string(),
  name: z.string(),
  kind: z.enum(['service', 'job', 'library']),
  description: z.string(),
  source_url: z.string(),
});

export const EvidenceSchema = z.object({
  evidence_id: z.string(),
  source_type: z.enum(['confluence', 'jira', 'bitbucket']),
  source_id: z.string(),
  source_url: z.string(),
  snippet: z.string(),
  line_reference: z.string().nullable(),
  timestamp: z.string(),
  confidence: z.number().min(0).max(1),
  /** "provider" = supplied by the Atlassian integration; "derived" = extracted by an engine from supplied diffs. */
  origin: z.enum(['provider', 'derived']).optional(),
});

export const RelationTypeSchema = z.enum([
  'contains', // decision -> requirement
  'implemented_by', // requirement -> jira issue
  'implemented_in', // jira issue -> pull request
  'enables', // upstream jira issue -> dependent jira issue
  'feeds', // jira issue -> downstream dependency node
]);

export const VerificationStatusSchema = z.enum(['verified', 'inferred', 'unverified']);

export const GraphRelationshipSchema = z.object({
  from_id: z.string(),
  to_id: z.string(),
  relation_type: RelationTypeSchema,
  provenance: z.string(),
  confidence: z.number().min(0).max(1),
  verification_status: VerificationStatusSchema,
  evidence_ids: z.array(z.string()).optional(),
});

export const ConnectionCheckSchema = z.object({ ok: z.boolean(), message: z.string() });

/** Result of one real request to each integration, made as the signed-in user. */
export const ConnectionStatusSchema = z.object({
  jira: ConnectionCheckSchema,
  confluence: ConnectionCheckSchema,
  bitbucket: z.object({
    connected: z.boolean(),
    configured: z.boolean(),
    accountName: z.string().nullable(),
    workspace: z.string(),
    repositories: z.array(z.string()),
    message: z.string(),
  }),
  isAdmin: z.boolean(),
});

export const IntegrationSettingsSchema = z.object({
  bitbucket: z.object({ workspace: z.string(), repositories: z.array(z.string()) }),
});

export const LlmStatusSchema = z.object({
  available: z.boolean(),
  provider: z.string().nullable(),
  model: z.string().nullable(),
});

/** A person's decision about a finding. Distinct from the engine's own `verification_status`. */
export const ReviewStatusSchema = z.enum(['verified', 'dismissed', 'requires_review']);

export const FindingReviewSchema = z.object({
  finding_id: z.string(),
  status: ReviewStatusSchema,
  note: z.string(),
  /** Hash of the evidence the reviewer saw. A different value now means the review is stale. */
  fingerprint: z.string(),
  reviewed_by: z.string(),
  reviewed_at: z.string(),
});

export const DriftClassificationSchema = z.enum([
  'confirmed_mismatch',
  'potential_drift',
  'needs_human_verification',
  'no_detected_drift',
]);

export const DriftFindingSchema = z.object({
  finding_id: z.string(),
  decision_id: z.string(),
  decision_version_id: z.string(),
  affected_item_id: z.string(),
  pr_id: z.string().nullable(),
  requirement_id: z.string().nullable(),
  classification: DriftClassificationSchema,
  explanation: z.string(),
  confidence: z.number().min(0).max(1),
  evidence_ids: z.array(z.string()),
  recommended_action: z.string(),
  verification_status: z.enum(['rule_verified', 'unverified', 'insufficient_evidence']),
});

export const ImpactClassificationSchema = z.enum([
  'directly_affected',
  'potentially_affected',
  'requires_verification',
  'no_known_impact',
]);

export const ChangedRequirementSchema = z.object({
  requirement_id: z.string(),
  change_type: z.enum(['added', 'removed', 'modified']),
  previous_text: z.string().nullable(),
  current_text: z.string().nullable(),
  previous_required_patterns: z.array(z.string()),
  current_required_patterns: z.array(z.string()),
  current_forbidden_patterns: z.array(z.string()),
});

export const AffectedItemSchema = z.object({
  item_id: z.string(),
  item_type: z.enum(['jira_issue', 'pull_request', 'dependency']),
  summary: z.string(),
  current_status: z.string(),
  work_state: z.enum(['completed', 'active', 'not_started', 'not_applicable']),
  classification: ImpactClassificationSchema,
  relationship: z.string(),
  relationship_path: z.array(z.string()),
  relationship_verified: z.boolean(),
  evidence_ids: z.array(z.string()),
  reason: z.string(),
  recommended_action: z.string(),
  confidence: z.number().min(0).max(1),
});

export const ImpactReportSchema = z.object({
  report_id: z.string(),
  decision_id: z.string(),
  previous_version: z.number().int(),
  current_version: z.number().int(),
  statement_change: z.object({ previous: z.string(), current: z.string() }),
  changed_requirements: z.array(ChangedRequirementSchema),
  affected_items: z.array(AffectedItemSchema),
  summary: z.object({
    directly_affected: z.number(),
    potentially_affected: z.number(),
    requires_verification: z.number(),
    no_known_impact: z.number(),
    completed_needing_revalidation: z.number(),
    active_needing_changes: z.number(),
  }),
  warnings: z.array(z.string()),
  generated_at: z.string(),
});

/** Everything the intelligence layer needs for one project. This is the integration contract payload. */
export const ProjectSnapshotSchema = z.object({
  project: ProjectContextSchema,
  decisions: z.array(EngineeringDecisionSchema),
  issues: z.array(JiraIssueSchema),
  pull_requests: z.array(PullRequestSchema),
  dependencies: z.array(DependencyNodeSchema),
  evidence: z.array(EvidenceSchema),
  relationships: z.array(GraphRelationshipSchema),
});

export const ExplanationSchema = z.object({
  original_decision: z.string().min(1),
  implementation_evidence: z.string().min(1),
  related_jira_issue: z.string().min(1),
  related_pull_request: z.string().min(1),
  conflict_reasoning: z.string().min(1),
  technical_impact: z.string().min(1),
  recommended_verification: z.string().min(1),
  evidence_ids: z.array(z.string()),
});

export type DataSource = z.infer<typeof DataSourceSchema>;
export type ProjectContext = z.infer<typeof ProjectContextSchema>;
export type Requirement = z.infer<typeof RequirementSchema>;
export type EngineeringDecision = z.infer<typeof EngineeringDecisionSchema>;
export type JiraIssue = z.infer<typeof JiraIssueSchema>;
export type PullRequest = z.infer<typeof PullRequestSchema>;
export type DependencyNode = z.infer<typeof DependencyNodeSchema>;
export type Evidence = z.infer<typeof EvidenceSchema>;
export type GraphRelationship = z.infer<typeof GraphRelationshipSchema>;
export type RelationType = z.infer<typeof RelationTypeSchema>;
export type LlmStatus = z.infer<typeof LlmStatusSchema>;
export type ConnectionStatus = z.infer<typeof ConnectionStatusSchema>;
export type IntegrationSettings = z.infer<typeof IntegrationSettingsSchema>;
export type ReviewStatus = z.infer<typeof ReviewStatusSchema>;
export type FindingReview = z.infer<typeof FindingReviewSchema>;
export type DriftClassification = z.infer<typeof DriftClassificationSchema>;
export type DriftFinding = z.infer<typeof DriftFindingSchema>;
export type ImpactClassification = z.infer<typeof ImpactClassificationSchema>;
export type ChangedRequirement = z.infer<typeof ChangedRequirementSchema>;
export type AffectedItem = z.infer<typeof AffectedItemSchema>;
export type ImpactReport = z.infer<typeof ImpactReportSchema>;
export type ProjectSnapshot = z.infer<typeof ProjectSnapshotSchema>;
export type Explanation = z.infer<typeof ExplanationSchema>;
