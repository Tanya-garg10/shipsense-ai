# Writing decision pages ShipSense AI can read

ShipSense AI reads Confluence as the signed-in user. A page is treated as an engineering decision when it follows these rules. Pages that don't are skipped and reported as warnings (resolver `shipsense.getDecisionWarnings`), never guessed at.

1. **Label** the page `engineering-decision`.
2. **Title** starts with the decision key: `D-101: Payment services use Auth V2`.
3. **Requirements** are one line each in the body, with a stable number:
   ```
   R1: Payment services must authenticate through Authentication Service V2. | require: AuthV2, auth_v2 | forbid: AuthV1
   R2: Every outbound payment call must send the x-service-token header. | require: x-service-token
   ```
   - `R<n>` becomes requirement `R-<decision number>-<n>` (`R-101-1`). Keep the number stable across edits; it is how changes are detected.
   - `require:` / `forbid:` are comma-separated **literal** terms matched case-insensitively against added code lines. They are escaped, not regular expressions. Omit them and drift detection reports "needs human verification" for that requirement.
   - Other body text becomes the decision statement.
4. **Approval:** add the label `approved-v<N>` to mark page version N as approved. Versions before N are `superseded`; versions after N are `proposed`, which is what Impact Replay treats as a pending change. Edit the page after approving to create the change you want to replay. Without the label, every version is a `draft`.

Limits: the 50 most recent labelled pages, and the latest 10 versions of each. Decisions are site-wide; the Jira project selection does not filter them.

## Linking Jira issues to decisions

- **Verified link:** add the Jira label `decision-D-101` to the issue. Only verified links can produce a "confirmed mismatch" or "directly affected" result.
- **Inferred link:** a decision key such as `D-101` written in the issue summary or description is accepted as an inferred link (confidence 0.7) and is labelled that way everywhere.
- **Dependencies:** a Jira "Blocks" link. The blocked issue depends on the blocking one.
- Links to decisions or issues ShipSense can't read (for example a blocker in another project) are dropped and listed by `shipsense.getProjectWarnings`.
