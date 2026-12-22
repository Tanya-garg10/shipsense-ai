# Connecting Bitbucket Cloud

ShipSense AI reads pull requests through Forge's external OAuth 2.0 support. Each user connects their own Bitbucket account, so the app only sees repositories that user can read. No Bitbucket credentials are stored in the code, the manifest or the browser.

## One-time setup (workspace admin)

1. In Bitbucket: **Workspace settings > OAuth consumers > Add consumer**.
   - Callback URL: `https://id.atlassian.com/outboundAuth/finish`
   - Permissions: **Repositories: Read**, **Pull requests: Read**. Nothing else.
2. Copy the consumer **Key** into `providers.auth[bitbucket].clientId` in `manifest.yml` (replace the placeholder).
3. Store the consumer **Secret** with the Forge CLI (it is not kept in the repo):
   ```
   forge providers configure bitbucket
   ```
4. `forge deploy`, then `forge install --upgrade` if the manifest permissions changed.

## In the app

- A Jira administrator sets the Bitbucket **workspace slug** and up to 5 **repository slugs** (`shipsense.saveSettings`, Settings page). Non-admins can read but not change them.
- Each user connects their account once (`shipsense.connectBitbucket`).

## How pull requests are linked and what is never claimed

- A PR is linked to a Jira issue when the issue key appears in the PR title, description or source branch name (for example `AUTH-101`). Keys that are not issues in the loaded project are dropped and reported as warnings.
- The 25 most recently updated PRs per repository are read, with their unified diffs (truncated at 200,000 characters).
- If Bitbucket is not connected, not configured, or a diff cannot be read, the PR or diff is reported as **unavailable** with a warning. Drift detection then says "needs human verification". Nothing is inferred or invented.
- The Forge `requestBitbucket` API is not used. It is meant for apps installed in a Bitbucket workspace.
