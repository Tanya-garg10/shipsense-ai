/**
 * SIMULATED DATA - fictional project "Phoenix Payments".
 * Nothing in this file comes from live Atlassian systems. All URLs use the reserved
 * ".example" TLD and do not resolve. The app labels this data as simulated everywhere.
 */
import type {
  DependencyNode,
  EngineeringDecision,
  Evidence,
  GraphRelationship,
  JiraIssue,
  ProjectContext,
  ProjectSnapshot,
  PullRequest,
} from '../../types/schemas';
import { decisionEvidenceId, issueEvidenceId, prEvidenceId } from '../../utils/ids';

const WIKI = 'https://phoenix-payments.example.atlassian.net/wiki/spaces/ENG/pages';
const JIRA = 'https://phoenix-payments.example.atlassian.net/browse';
const BB = 'https://bitbucket.example.org/phoenix';

export const phoenixProject: ProjectContext = {
  project_id: 'phoenix',
  key: 'PAY',
  name: 'Phoenix Payments',
  description: 'Payments platform rebuild (simulated data)',
  data_source: 'simulated',
};

export const atlasProject: ProjectContext = {
  project_id: 'atlas',
  key: 'ATL',
  name: 'Atlas Mobile',
  description: 'Mobile app project with no connected decisions yet (simulated, empty)',
  data_source: 'simulated',
};

const authV2Required = ['AuthServiceV2', 'auth[-_ ]?service[-_ ]?v2', 'auth_v2'];
const authV3Required = ['AuthServiceV3', 'auth[-_ ]?service[-_ ]?v3', 'auth_v3'];

export const decisions: EngineeringDecision[] = [
  {
    decision_id: 'D-101',
    version_id: 'D-101@v1',
    title: 'Payment services authenticate with Authentication Service V2',
    statement: 'All payment services must use Authentication Service V2.',
    status: 'approved',
    version: 1,
    source_page_id: '1048577',
    source_url: `${WIKI}/1048577?version=1`,
    updated_at: '2026-09-02T09:30:00Z',
    previous_version_id: null,
    requirements: [
      {
        requirement_id: 'R-101-1',
        text: 'Payment services must authenticate service-to-service calls through Authentication Service V2.',
        required_patterns: authV2Required,
        forbidden_patterns: ['legacy[-_ ]?auth', 'auth[-_ ]?service[-_ ]?v1', 'auth_v1'],
      },
      {
        requirement_id: 'R-101-2',
        text: 'Every outbound payment call must send the x-service-token header.',
        required_patterns: ['x-service-token'],
        forbidden_patterns: [],
      },
    ],
  },
  {
    decision_id: 'D-101',
    version_id: 'D-101@v2',
    title: 'Payment services authenticate with Authentication Service V3',
    statement: 'All payment services must use Authentication Service V3.',
    status: 'proposed',
    version: 2,
    source_page_id: '1048577',
    source_url: `${WIKI}/1048577?version=2`,
    updated_at: '2026-12-10T14:05:00Z',
    previous_version_id: 'D-101@v1',
    requirements: [
      {
        requirement_id: 'R-101-1',
        text: 'Payment services must authenticate service-to-service calls through Authentication Service V3.',
        required_patterns: authV3Required,
        forbidden_patterns: ['legacy[-_ ]?auth', 'auth[-_ ]?service[-_ ]?v[12](?!\\d)', 'auth_v[12](?!\\d)'],
      },
      {
        requirement_id: 'R-101-2',
        text: 'Every outbound payment call must send the x-service-token header.',
        required_patterns: ['x-service-token'],
        forbidden_patterns: [],
      },
      {
        requirement_id: 'R-101-3',
        text: 'All Authentication Service V2 token clients must be decommissioned before the V3 cutover.',
        required_patterns: [],
        forbidden_patterns: ['auth[-_ ]?service[-_ ]?v2', 'auth_v2'],
      },
    ],
  },
  {
    decision_id: 'D-102',
    version_id: 'D-102@v1',
    title: 'Retries reuse the original idempotency key',
    statement: 'Payment retries must reuse the original Idempotency-Key header.',
    status: 'approved',
    version: 1,
    source_page_id: '1048921',
    source_url: `${WIKI}/1048921?version=1`,
    updated_at: '2026-09-15T11:00:00Z',
    previous_version_id: null,
    requirements: [
      {
        requirement_id: 'R-102-1',
        text: 'A retried payment request must send the Idempotency-Key of the original request.',
        required_patterns: ['idempotency[-_ ]?key'],
        forbidden_patterns: ['new_idempotency_key\\('],
      },
    ],
  },
  {
    decision_id: 'D-103',
    version_id: 'D-103@v1',
    title: 'Structured metrics through the observability SDK',
    statement: 'Every payment service must emit structured metrics through the observability SDK.',
    status: 'approved',
    version: 1,
    source_page_id: '1049310',
    source_url: `${WIKI}/1049310?version=1`,
    updated_at: '2026-09-20T16:45:00Z',
    previous_version_id: null,
    requirements: [
      {
        requirement_id: 'R-103-1',
        text: 'Metrics must be emitted with observability.emit and must not be printed to logs.',
        required_patterns: ['observability\\.emit'],
        forbidden_patterns: ['console\\.log\\(.*metric', 'print\\(.*metric'],
      },
    ],
  },
];

export const issues: JiraIssue[] = [
  {
    jira_issue_key: 'PAY-101',
    summary: 'Payment API integration',
    description: 'Integrate the payments API client. Authentication follows decision D-101 and every call sends x-service-token.',
    status: 'Done',
    decision_ids: ['D-101'],
    dependencies: [],
    source_url: `${JIRA}/PAY-101`,
  },
  {
    jira_issue_key: 'PAY-102',
    summary: 'Checkout authentication',
    description: 'Authenticate checkout sessions against the payments API using the service token flow from D-101.',
    status: 'Done',
    decision_ids: ['D-101'],
    dependencies: ['PAY-101'],
    source_url: `${JIRA}/PAY-102`,
  },
  {
    jira_issue_key: 'PAY-103',
    summary: 'Payment retry handling',
    description: 'Retry failed payment calls with backoff. Must follow D-101 (authentication) and D-102 (idempotency key reuse).',
    status: 'In Progress',
    decision_ids: ['D-101', 'D-102'],
    dependencies: ['PAY-101'],
    source_url: `${JIRA}/PAY-103`,
  },
  {
    jira_issue_key: 'PAY-104',
    summary: 'Refund service integration',
    description:
      'Wire refunds to the payments API. Follows decision D-101 (mentioned in this description; no formal Jira link to the Confluence page) and D-102.',
    status: 'In Review',
    decision_ids: ['D-101', 'D-102'],
    dependencies: ['PAY-101', 'PAY-102'],
    source_url: `${JIRA}/PAY-104`,
  },
  {
    jira_issue_key: 'PAY-105',
    summary: 'Payment monitoring',
    description: 'Emit retry and failure metrics for payment calls. Depends on retry handling from PAY-103. Governed by D-103.',
    status: 'In Progress',
    decision_ids: ['D-103'],
    dependencies: ['PAY-103'],
    source_url: `${JIRA}/PAY-105`,
  },
  {
    jira_issue_key: 'PAY-106',
    summary: 'Merchant payout reporting',
    description: 'Monthly payout report export for merchants. No authentication or retry changes.',
    status: 'Done',
    decision_ids: [],
    dependencies: [],
    source_url: `${JIRA}/PAY-106`,
  },
];

const diff = (lines: string[]) => lines.join('\n');

export const pullRequests: PullRequest[] = [
  {
    pr_id: 'PR-2201',
    repository: 'phoenix/payments-api',
    title: 'PAY-101: Payment API client with Auth Service V2',
    description: 'Adds the payment client and authenticates with Authentication Service V2 as per D-101.',
    url: `${BB}/payments-api/pull-requests/2201`,
    jira_issue_keys: ['PAY-101'],
    diff_reference: 'payments-api@a41c9e2',
    status: 'merged',
    diff_content: diff([
      'diff --git a/src/payments/client.ts b/src/payments/client.ts',
      '--- a/src/payments/client.ts',
      '+++ b/src/payments/client.ts',
      '@@ -1,5 +1,9 @@',
      " import { createHttpClient } from '../http';",
      "+import { AuthServiceV2 } from '@phoenix/auth-service-v2';",
      ' ',
      ' export function createPaymentClient(config: PaymentConfig) {',
      "+  const auth = new AuthServiceV2({ audience: 'payments-api' });",
      '   return createHttpClient({',
      '     baseUrl: config.baseUrl,',
      "+    headers: async () => ({ 'x-service-token': await auth.getServiceToken() }),",
      '   });',
      ' }',
    ]),
  },
  {
    pr_id: 'PR-2202',
    repository: 'phoenix/checkout-service',
    title: 'PAY-102: Authenticate checkout via AuthServiceV2 token exchange',
    description: 'Checkout sessions exchange for a service token using Authentication Service V2.',
    url: `${BB}/checkout-service/pull-requests/2202`,
    jira_issue_keys: ['PAY-102'],
    diff_reference: 'checkout-service@77be10d',
    status: 'merged',
    diff_content: diff([
      'diff --git a/src/checkout/authenticate.ts b/src/checkout/authenticate.ts',
      '--- a/src/checkout/authenticate.ts',
      '+++ b/src/checkout/authenticate.ts',
      '@@ -3,6 +3,11 @@',
      " import { getSession } from './session';",
      "+import { AuthServiceV2 } from '@phoenix/auth-service-v2';",
      ' ',
      ' export async function authenticate(sessionId: string) {',
      '   const session = await getSession(sessionId);',
      '+  const authV2 = new AuthServiceV2({ audience: "checkout" });',
      '+  const token = await authV2.exchange(session);',
      "+  return { 'x-service-token': token };",
      ' }',
    ]),
  },
  {
    pr_id: 'PR-2203',
    repository: 'phoenix/payments-api',
    title: 'PAY-103: Retry worker with exponential backoff',
    description: 'Adds the retry worker and scheduler. Reuses the original Idempotency-Key on every retry.',
    url: `${BB}/payments-api/pull-requests/2203`,
    jira_issue_keys: ['PAY-103'],
    diff_reference: 'payments-api@c93f5ab',
    status: 'open',
    diff_content: diff([
      'diff --git a/src/retry/worker.ts b/src/retry/worker.ts',
      '--- a/src/retry/worker.ts',
      '+++ b/src/retry/worker.ts',
      '@@ -1,4 +1,16 @@',
      " import { sleep } from '../util/sleep';",
      "+import { LegacyAuthClient } from '../legacy/auth';",
      ' ',
      ' export async function retryPayment(original: PaymentRequest, attempt: number) {',
      '+  const auth = new LegacyAuthClient(); // TODO: migrate token fetch',
      '+  const token = await auth.fetchToken();',
      '+  await sleep(2 ** attempt * 100);',
      '+  return send(original, {',
      "+    'Idempotency-Key': original.idempotencyKey,",
      "+    'x-service-token': token,",
      '+  });',
      ' }',
      'diff --git a/src/retry/scheduler.ts b/src/retry/scheduler.ts',
      '--- a/src/retry/scheduler.ts',
      '+++ b/src/retry/scheduler.ts',
      '@@ -1,3 +1,6 @@',
      "+import { AuthServiceV2 } from '@phoenix/auth-service-v2';",
      ' export function scheduleRetry(id: string) {',
      '+  return enqueue(id, { delayMs: 500 });',
      ' }',
    ]),
  },
  {
    pr_id: 'PR-2204',
    repository: 'phoenix/refund-service',
    title: 'PAY-104: Refund service calls payments API',
    description: 'Refund requests are sent to the payments API with the original Idempotency-Key.',
    url: `${BB}/refund-service/pull-requests/2204`,
    jira_issue_keys: ['PAY-104'],
    diff_reference: 'refund-service@5d20c7f',
    status: 'open',
    diff_content: diff([
      'diff --git a/src/refunds/service.ts b/src/refunds/service.ts',
      '--- a/src/refunds/service.ts',
      '+++ b/src/refunds/service.ts',
      '@@ -10,6 +10,12 @@',
      ' const shared = loadSharedConfig();',
      ' const legacyAuth = getLegacyAuthShim(); // exported by the shared library',
      ' ',
      '+export async function refund(paymentId: string, original: PaymentRequest) {',
      '+  const auth = new AuthServiceV2({ audience: "refunds" });',
      "+  const headers = { 'x-service-token': await auth.getServiceToken(), 'Idempotency-Key': original.idempotencyKey };",
      '+  return post(`/payments/${paymentId}/refund`, headers);',
      '+}',
    ]),
  },
  {
    pr_id: 'PR-2205',
    repository: 'phoenix/payments-api',
    title: 'PAY-105: Retry and failure metrics',
    description: 'Emits retry and failure counters through the observability SDK.',
    url: `${BB}/payments-api/pull-requests/2205`,
    jira_issue_keys: ['PAY-105'],
    diff_reference: 'payments-api@e18a0b3',
    status: 'merged',
    diff_content: diff([
      'diff --git a/src/metrics/payment-metrics.ts b/src/metrics/payment-metrics.ts',
      '--- a/src/metrics/payment-metrics.ts',
      '+++ b/src/metrics/payment-metrics.ts',
      '@@ -1,3 +1,8 @@',
      "+import { observability } from '@phoenix/obs';",
      ' export function recordRetry(count: number) {',
      "+  observability.emit('payment.retry.count', { value: count, tags: { auth: 'AuthServiceV2' } });",
      ' }',
    ]),
  },
  {
    pr_id: 'PR-2206',
    repository: 'phoenix/gateway-sdk',
    title: 'Hotfix: token cache TTL',
    description: 'Tunes the token cache TTL for AuthServiceV2 token lifetime. No Jira issue was linked.',
    url: `${BB}/gateway-sdk/pull-requests/2206`,
    jira_issue_keys: [],
    diff_reference: 'gateway-sdk@19ac4d8',
    status: 'merged',
    diff_content: diff([
      'diff --git a/packages/checkout-auth/cache.ts b/packages/checkout-auth/cache.ts',
      '--- a/packages/checkout-auth/cache.ts',
      '+++ b/packages/checkout-auth/cache.ts',
      '@@ -4,3 +4,4 @@',
      ' export const TTL_SECONDS = 3300;',
      '+// AuthServiceV2 tokens expire after 60 minutes, refresh at 55',
    ]),
  },
];

export const dependencies: DependencyNode[] = [
  {
    dependency_id: 'DEP-201',
    name: 'Ledger Reconciliation Job',
    kind: 'job',
    description: 'Nightly job that reconciles refunds against the ledger using refund service output.',
    source_url: `${WIKI}/1050001`,
  },
  {
    dependency_id: 'DEP-202',
    name: 'Merchant Webhook Gateway',
    kind: 'service',
    description: 'Delivers payment webhooks to merchants. Imports the checkout-auth package.',
    source_url: `${BB}/gateway-sdk`,
  },
];

const rel = (
  from_id: string,
  to_id: string,
  relation_type: GraphRelationship['relation_type'],
  provenance: string,
  confidence: number,
  verification_status: GraphRelationship['verification_status'] = 'verified',
  evidence_ids?: string[],
): GraphRelationship => ({ from_id, to_id, relation_type, provenance, confidence, verification_status, evidence_ids });

const confl = (d: string, v: number) => `Confluence decision page, version ${v}, requirement list of ${d}`;

export const relationships: GraphRelationship[] = [
  rel('D-101', 'R-101-1', 'contains', confl('D-101', 2), 1),
  rel('D-101', 'R-101-2', 'contains', confl('D-101', 2), 1),
  rel('D-101', 'R-101-3', 'contains', confl('D-101', 2), 1),
  rel('D-102', 'R-102-1', 'contains', confl('D-102', 1), 1),
  rel('D-103', 'R-103-1', 'contains', confl('D-103', 1), 1),

  rel('R-101-1', 'PAY-101', 'implemented_by', 'Jira issue link to Confluence page 1048577', 0.98, 'verified', ['EV-JIRA-PAY-101']),
  rel('R-101-1', 'PAY-102', 'implemented_by', 'Jira issue link to Confluence page 1048577', 0.98, 'verified', ['EV-JIRA-PAY-102']),
  rel('R-101-1', 'PAY-103', 'implemented_by', 'Jira issue link to Confluence page 1048577', 0.98, 'verified', ['EV-JIRA-PAY-103']),
  rel('R-101-1', 'PAY-104', 'implemented_by', 'Decision mentioned in Jira description only; no formal link', 0.7, 'inferred', ['EV-JIRA-PAY-104']),
  rel('R-101-2', 'PAY-101', 'implemented_by', 'Jira issue link to Confluence page 1048577', 0.95, 'verified', ['EV-JIRA-PAY-101']),
  rel('R-101-2', 'PAY-102', 'implemented_by', 'Jira issue link to Confluence page 1048577', 0.95, 'verified', ['EV-JIRA-PAY-102']),
  rel('R-101-3', 'PAY-101', 'implemented_by', 'Jira issue link to Confluence page 1048577', 0.9, 'verified', ['EV-JIRA-PAY-101']),
  rel('R-102-1', 'PAY-103', 'implemented_by', 'Jira issue link to Confluence page 1048921', 0.98, 'verified', ['EV-JIRA-PAY-103']),
  rel('R-102-1', 'PAY-104', 'implemented_by', 'Jira issue link to Confluence page 1048921', 0.95, 'verified', ['EV-JIRA-PAY-104']),
  rel('R-103-1', 'PAY-105', 'implemented_by', 'Jira issue link to Confluence page 1049310', 0.98, 'verified', ['EV-JIRA-PAY-105']),

  rel('PAY-101', 'PR-2201', 'implemented_in', 'Bitbucket PR linked to Jira issue key PAY-101', 1, 'verified', ['EV-PR-PR-2201']),
  rel('PAY-102', 'PR-2202', 'implemented_in', 'Bitbucket PR linked to Jira issue key PAY-102', 1, 'verified', ['EV-PR-PR-2202']),
  rel('PAY-103', 'PR-2203', 'implemented_in', 'Bitbucket PR linked to Jira issue key PAY-103', 1, 'verified', ['EV-PR-PR-2203']),
  rel('PAY-104', 'PR-2204', 'implemented_in', 'Bitbucket PR linked to Jira issue key PAY-104', 1, 'verified', ['EV-PR-PR-2204']),
  rel('PAY-105', 'PR-2205', 'implemented_in', 'Bitbucket PR linked to Jira issue key PAY-105', 1, 'verified', ['EV-PR-PR-2205']),

  rel('PAY-101', 'PAY-102', 'enables', 'Jira issue link: PAY-102 is blocked by PAY-101', 1),
  rel('PAY-101', 'PAY-103', 'enables', 'Jira issue link: PAY-103 is blocked by PAY-101', 1),
  rel('PAY-101', 'PAY-104', 'enables', 'Jira issue link: PAY-104 is blocked by PAY-101', 1),
  rel('PAY-102', 'PAY-104', 'enables', 'Jira issue link: PAY-104 is blocked by PAY-102', 1),
  rel('PAY-103', 'PAY-105', 'enables', 'Jira issue link: PAY-105 is blocked by PAY-103', 1),

  rel('PAY-104', 'DEP-201', 'feeds', 'Confluence architecture page lists refund service output as reconciliation input', 0.9, 'verified', ['EV-CONF-RECON-ARCH']),
  rel('PAY-102', 'DEP-202', 'feeds', 'Inferred from CODEOWNERS and package imports; not confirmed in Jira or Confluence', 0.5, 'inferred', ['EV-BB-CODEOWNERS']),
];

const evidenceTs: Record<string, string> = {
  'PR-2201': '2026-09-18T10:12:00Z',
  'PR-2202': '2026-09-24T15:40:00Z',
  'PR-2203': '2026-12-12T08:20:00Z',
  'PR-2204': '2026-12-14T13:05:00Z',
  'PR-2205': '2026-11-30T17:25:00Z',
  'PR-2206': '2026-11-02T09:00:00Z',
};

const providerEvidence = (): Evidence[] => [
  ...decisions.map<Evidence>((d) => ({
    evidence_id: decisionEvidenceId(d.version_id),
    source_type: 'confluence',
    source_id: `${d.decision_id} v${d.version} (page ${d.source_page_id})`,
    source_url: d.source_url,
    snippet: d.statement,
    line_reference: `version ${d.version}`,
    timestamp: d.updated_at,
    confidence: 1,
    origin: 'provider',
  })),
  ...issues.map<Evidence>((i) => ({
    evidence_id: issueEvidenceId(i.jira_issue_key),
    source_type: 'jira',
    source_id: i.jira_issue_key,
    source_url: i.source_url,
    snippet: i.description,
    line_reference: 'description',
    timestamp: '2026-12-01T00:00:00Z',
    confidence: 1,
    origin: 'provider',
  })),
  ...pullRequests.map<Evidence>((p) => ({
    evidence_id: prEvidenceId(p.pr_id),
    source_type: 'bitbucket',
    source_id: p.pr_id,
    source_url: p.url,
    snippet: `${p.title} - ${p.description}`,
    line_reference: 'title and description',
    timestamp: evidenceTs[p.pr_id] ?? '2026-12-01T00:00:00Z',
    confidence: 1,
    origin: 'provider',
  })),
  {
    evidence_id: 'EV-CONF-RECON-ARCH',
    source_type: 'confluence',
    source_id: 'Reconciliation architecture (page 1050001)',
    source_url: `${WIKI}/1050001`,
    snippet: 'Ledger Reconciliation Job consumes refund records emitted by the Refund Service every night at 02:00 UTC.',
    line_reference: 'section "Inputs"',
    timestamp: '2026-10-05T12:00:00Z',
    confidence: 0.9,
    origin: 'provider',
  },
  {
    evidence_id: 'EV-BB-CODEOWNERS',
    source_type: 'bitbucket',
    source_id: 'phoenix/gateway-sdk CODEOWNERS',
    source_url: `${BB}/gateway-sdk/src/main/CODEOWNERS`,
    snippet: '/packages/checkout-auth/  @phoenix/payments-team @phoenix/webhooks-team',
    line_reference: 'line 7',
    timestamp: '2026-08-14T09:00:00Z',
    confidence: 0.5,
    origin: 'provider',
  },
];

export const phoenixSnapshot = (): ProjectSnapshot => ({
  project: phoenixProject,
  decisions,
  issues,
  pull_requests: pullRequests,
  dependencies,
  evidence: providerEvidence(),
  relationships,
});

export const atlasSnapshot = (): ProjectSnapshot => ({
  project: atlasProject,
  decisions: [],
  issues: [],
  pull_requests: [],
  dependencies: [],
  evidence: [],
  relationships: [],
});
