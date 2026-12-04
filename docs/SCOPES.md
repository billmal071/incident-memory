# Scopes

The app declares nine scopes in `manifest.yml`. Agent actions and the admin page call Jira and Confluence as the signed-in user (`api.asUser()`), so the user's product permissions apply. The one call as the app (`api.asApp()`) is the Teamwork Graph connector's connection event, which has no user: it runs the incident JQL search and reads `/rest/api/3/serverInfo` under `read:jira-work`. Two scopes write to the products (`write:jira-work`, `write:confluence-content`), and only the admin seed loader uses them. Two scopes write to the Teamwork Graph (`write:object:jira`, `delete:object:jira`), and only the connector uses them. `storage:app` is app-private. `read:confluence-space.summary` is currently unused.

| Scope | Why the app needs it | Used by |
|---|---|---|
| `read:jira-work` | The agent actions search resolved incidents with JQL (`POST /rest/api/3/search/jql`) and read the incident issue and its comments. The admin seed loader also reads the project and finds demo issues. | `src/forge/jira.ts`: all five actions; `src/forge/seed-writer.ts`; `src/forge/admin.ts` |
| `write:jira-work` | The admin seed loader creates demo incident issues (with comments and a done transition) and deletes them on removal. | `src/forge/seed-writer.ts` `createIssue`, `deleteIssue` |
| `search:confluence` | The find-runbooks action finds runbook pages by label with CQL (`GET /wiki/rest/api/content/search`). The seed loader uses the same search to check whether a demo page already exists. | `src/forge/confluence.ts` `searchRunbooks`; `src/forge/seed-writer.ts` `findPage` |
| `read:confluence-content.all` | The find-runbooks action reads runbook page bodies (`expand=body.storage`) and single pages (`GET /wiki/rest/api/content/{id}`) so runbooks match on their steps, not only their titles. | `src/forge/confluence.ts` |
| `write:confluence-content` | The admin seed loader creates demo runbook pages (`POST /wiki/rest/api/content`) and deletes them on removal. | `src/forge/seed-writer.ts` `createPage`, `deletePage` |
| `read:confluence-space.summary` | Currently unused: no code calls a Confluence space endpoint. The seed loader only passes the space key in CQL and page creation. Planned for removal before the production deploy. | None |
| `storage:app` | Stores change records in the app's own Forge key-value storage (KVS). The find-recent-changes action reads them, get-investigation reads stored investigations, and the seed loader writes and deletes demo change records. The Teamwork Graph connector stores its connection id under `graph:connection` and reads all change records to ingest them. | `src/forge/storage.ts`: find-recent-changes, get-investigation, `listAllChanges`; `src/forge/seed-writer.ts` `saveChanges`, `deleteChangesById`; `src/forge/graph.ts` |
| `write:object:jira` | The Teamwork Graph connector writes change records as `atlassian:deployment` objects (`graph.setObjects` in `@forge/teamwork-graph`). | `src/forge/graph.ts` `ForgeGraph.setObjects` |
| `delete:object:jira` | Removing demo data on the admin page deletes the demo deployments from the graph (`graph.deleteObjectsByExternalId`). | `src/forge/graph.ts` `ForgeGraph.deleteObjects` |

## Verification (forge lint, Forge CLI 15.1.0)

- `forge lint` rejects unknown scope names (`read:bogus-scope` failed with MANIFEST_INVALID_RULE), and it accepted the four names then in the manifest (`read:jira-work`, `search:confluence`, `read:confluence-content.all`, `storage:app`). The three added since (`write:jira-work`, `write:confluence-content`, `read:confluence-space.summary`) have not been re-linted.
- `forge lint` reported `search:confluence` as required for `GET /wiki/rest/api/content/search` (rule permission-scope-required).
- UNVERIFIED: lint did not flag a missing `storage:app` for `@forge/kvs`, or a missing `read:confluence-content.all` for `content/{id}` or the body expansion. Those two come from the Forge storage and Confluence REST docs, not from lint. Confirm them with a development deploy before the listing.
- UNVERIFIED: the need for `write:jira-work` and `write:confluence-content` comes from the Jira and Confluence REST docs, not from lint.
- 2026-12-04, Forge CLI 15.1.0: with `write:object:jira`, `delete:object:jira` and the `graph:connector` module added, `forge lint` reports 0 errors and 0 warnings, plus one approval (MAJOR_VERSION_RULE, scope change).
- UNVERIFIED: lint does not check the object scopes. Removing `write:object:jira` still linted clean, so lint neither proves they are needed nor that they are enough. They come from the connector manifest reference and tutorial, which list `read:object:jira` as well. This app never reads objects, so `read:object:jira` is left out; if the first deploy or ingestion returns a scope error, add it.
- Changing scopes triggers a major version upgrade (lint MAJOR_VERSION_RULE). Existing installs must be upgraded and the new scopes consented to.
