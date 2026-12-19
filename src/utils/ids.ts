export const decisionEvidenceId = (versionId: string) => `EV-DEC-${versionId}`;
export const issueEvidenceId = (key: string) => `EV-JIRA-${key}`;
export const prEvidenceId = (prId: string) => `EV-PR-${prId}`;
export const diffEvidenceId = (prId: string, file: string, line: number) => `EV-DIFF-${prId}:${file}:L${line}`;

/** Tokens like PAY-101, PR-2203, D-101 used to guard against fabricated references. */
export const REFERENCE_TOKEN = /\b[A-Z][A-Z0-9]*-\d+\b/g;
export const tokensIn = (text: string): Set<string> => new Set(text.match(REFERENCE_TOKEN) ?? []);
