# Scopes

The app declares seven scopes in `manifest.yml`. All Jira and Confluence calls run as the signed-in user (`api.asUser()`), so the user's product permissions always apply. The app never calls a product API as itself. Two scopes write to the products (`write:jira-work`, `write:confluence-content`), and only the admin seed loader uses them. `storage:app` is app-private. `read:confluence-space.summary` is currently unused.

| Scope | Why the app needs it | Used by |
|---|---|---|
| `read:jira-work` | The agent actions search resolved incidents with JQL (`POST /rest/api/3/search/jql`) and read the incident issue and its comments. The admin seed loader also reads the project and finds demo issues. | `src/forge/jira.ts`: all five actions; `src/forge/seed-writer.ts`; `src/forge/admin.ts` |
| `write:jira-work` | The admin seed loader creates demo incident issues (with comments and a done transition) and deletes them on removal. | `src/forge/seed-writer.ts` `createIssue`, `deleteIssue` |
| `search:confluence` | The find-runbooks action finds runbook pages by label with CQL (`GET /wiki/rest/api/content/search`). The seed loader uses the same search to check whether a demo page already exists. | `src/forge/confluence.ts` `searchRunbooks`; `src/forge/seed-writer.ts` `findPage` |
| `read:confluence-content.all` | The find-runbooks action reads runbook page bodies (`expand=body.storage`) and single pages (`GET /wiki/rest/api/content/{id}`) so runbooks match on their steps, not only their titles. | `src/forge/confluence.ts` |
| `write:confluence-content` | The admin seed loader creates demo runbook pages (`POST /wiki/rest/api/content`) and deletes them on removal. | `src/forge/seed-writer.ts` `createPage`, `deletePage` |
| `read:confluence-space.summary` | Currently unused: no code calls a Confluence space endpoint. The seed loader only passes the space key in CQL and page creation. Planned for removal before the production deploy. | None |
| `storage:app` | Stores change records in the app's own Forge key-value storage (KVS). The find-recent-changes action reads them, investigate-incident saves its result under `investigation:<issueKey>` and get-investigation reads it back, and the seed loader writes and deletes demo change records. Nothing leaves the app. | `src/forge/storage.ts`: find-recent-changes, investigate-incident, get-investigation; `src/forge/seed-writer.ts` `saveChanges`, `deleteChangesById` |

## Verification (forge lint, Forge CLI 15.1.0)

- `forge lint` rejects unknown scope names (`read:bogus-scope` failed with MANIFEST_INVALID_RULE), and it accepted the four names then in the manifest (`read:jira-work`, `search:confluence`, `read:confluence-content.all`, `storage:app`). The three added since (`write:jira-work`, `write:confluence-content`, `read:confluence-space.summary`) have not been re-linted.
- `forge lint` reported `search:confluence` as required for `GET /wiki/rest/api/content/search` (rule permission-scope-required).
- UNVERIFIED: lint did not flag a missing `storage:app` for `@forge/kvs`, or a missing `read:confluence-content.all` for `content/{id}` or the body expansion. Those two come from the Forge storage and Confluence REST docs, not from lint. Confirm them with a development deploy before the listing.
- UNVERIFIED: the need for `write:jira-work` and `write:confluence-content` comes from the Jira and Confluence REST docs, not from lint.
- Changing scopes triggers a major version upgrade (lint MAJOR_VERSION_RULE). Existing installs must be upgraded and the new scopes consented to.
