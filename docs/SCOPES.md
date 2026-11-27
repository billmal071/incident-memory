# Scopes

Every scope is read-only or app-private. All Jira and Confluence reads run as the signed-in user (`api.asUser()`), so the user's product permissions always apply. The app never calls a product API as itself.

| Scope | Why the app needs it | Used by |
|---|---|---|
| `read:jira-work` | Reads the incident issue, searches resolved incidents with JQL (`POST /rest/api/3/search/jql`), and reads issue comments. | `src/forge/jira.ts`: all five actions |
| `search:confluence` | Finds runbook pages by label with CQL (`GET /wiki/rest/api/content/search`). | `src/forge/confluence.ts` `searchRunbooks`: find-runbooks |
| `read:confluence-content.all` | Reads runbook page bodies (`expand=body.storage`) and single pages (`GET /wiki/rest/api/content/{id}`) so runbooks match on their steps, not only their titles. | `src/forge/confluence.ts` |
| `storage:app` | Keeps change records and saved investigations in the app's own Forge key-value storage. Nothing leaves the app. | `src/forge/storage.ts`: find-recent-changes, get-investigation |

## Verification (forge lint, Forge CLI 15.1.0)

- `forge lint` rejects unknown scope names (`read:bogus-scope` failed with MANIFEST_INVALID_RULE), and it accepts all four names above.
- `forge lint` reported `search:confluence` as required for `GET /wiki/rest/api/content/search` (rule permission-scope-required).
- UNVERIFIED: lint did not flag a missing `storage:app` for `@forge/kvs`, or a missing `read:confluence-content.all` for `content/{id}` or the body expansion. Those two come from the Forge storage and Confluence REST docs, not from lint. Confirm them with a development deploy before the listing.
- Changing scopes triggers a major version upgrade (lint MAJOR_VERSION_RULE). Existing installs must be upgraded and the new scopes consented to.
