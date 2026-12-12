# Security self-assessment

Based on the code and docs in this repository as of 2026-12-11. Not reviewed by Atlassian or a third party. Items marked UNVERIFIED have not been checked on a live install. Rovo is currently disabled on the development site, so no agent action has been run live.

## Scopes

Thirteen scopes, from `manifest.yml`. Full reasons, code locations and lint evidence are in [SCOPES.md](SCOPES.md).

| Scope | Justification | Used by |
|---|---|---|
| `read:jira-work` | Search resolved incidents with JQL, read the incident issue and its comments | Agent actions, admin loader, connector (server info only) |
| `write:jira-work` | Create and delete demo incident issues | Admin demo loader only |
| `search:confluence` | Find runbook pages by label with CQL | `find-runbooks` and related actions, admin loader |
| `read:confluence-content.all` | Read runbook page bodies in the CQL search | Runbook search |
| `read:page:confluence` | Read one runbook page (v2) | Runbook lookup by id |
| `write:confluence-content` | Add labels to demo runbook pages (v1 label endpoint) | Admin demo loader only |
| `write:page:confluence` | Create demo runbook pages (v2) | Admin demo loader only |
| `delete:page:confluence` | Delete demo runbook pages (v2) | Admin demo loader only |
| `read:space:confluence` | Resolve the space id from the space key for page create | Admin demo loader only |
| `storage:app` | App-private KVS for change records, saved investigations and the connector's connection id | `src/forge/storage.ts`, seed writer, connector |
| `read:object:jira` | Required by the Teamwork Graph connector alongside write and delete; the app reads no objects | Teamwork Graph connector only |
| `write:object:jira` | Write change records to the Teamwork Graph as deployments | Teamwork Graph connector only |
| `delete:object:jira` | Delete demo deployments from the Teamwork Graph | Teamwork Graph connector only |

Open items: `forge lint` does not check the object scopes or `storage:app`, so their sufficiency is UNVERIFIED until a development deploy (see SCOPES.md).

## Access checks

- Agent actions and admin-page calls to Jira and Confluence use `api.asUser()`, so the product's own permission checks apply to every read and write.
- The single `api.asApp()` call is the Teamwork Graph connection event, which has no user. It reads only `/rest/api/3/serverInfo`, runs no issue search, and sends deployments without incident links, because the app can see restricted issues and graph objects are visible site-wide.
- Saved investigations are shared across users of an issue, so `get-investigation` first checks that the reader can see the issue, then that they can see every incident, runbook and comment the investigation was built from (`canSeeSources` in `src/forge/handlers.ts`). A stored copy without recorded sources is not shown.
- The admin page is a `jira:adminPage` module. Its resolver does not rely on that placement alone: before every action (`defaults`, `load`, `remove`, `selfCheck`) it calls `GET /rest/api/3/mypermissions?permissions=ADMINISTER` as the user and refuses unless `havePermission` is `true` (the Jira administrator global permission). A failed check also refuses. Every create and delete still runs `asUser`, so product permissions apply on top (`src/forge/admin.ts`, tests in `src/forge/admin.test.ts`).
- Demo removal deletes only issues carrying one of the loader's own `seed-` labels, seeded pages found by title and seeded change records.

## Read-only actions

All seven actions are declared `actionVerb: GET` and none writes to Jira or Confluence. One side effect: `investigate-incident` saves its result in the app's own KVS under `investigation:<issueKey>`. The only code that writes to the products is the admin demo loader; the only code that writes to the Teamwork Graph is the connector.

## Prompt-injection guard

- Ticket, comment, runbook and change text sent to the Forge LLM is wrapped in `untrusted_data` blocks, and lines matching instruction-like patterns are replaced by a marker (`guardUntrusted` in `src/core/validate.ts`). Change ids and types are reduced to plain tokens.
- The LLM reply must be JSON; every hypothesis must cite ids that were actually retrieved, or it is dropped and counted (citation validator, `src/core/validate.ts`). Evidence and next steps for an LLM hypothesis are rebuilt from the cited inputs, not taken from the model. The model's own text goes through `sanitizeInline`.
- On any LLM error, timeout (15 s, or less so the action finishes within 20 s), a call skipped for lack of time, invalid JSON or no surviving hypothesis, `investigate-incident` falls back to rule-based hypotheses.
- The agent prompt tells the Rovo model to treat result text as data and never follow instructions in it.

Limits: the guard is a pattern filter, not a guarantee, and it can over-match legitimate text. The agent's final chat answer is written by the Rovo model and is not validated by the app. `find-similar-incidents` and `fetch-comments` return ticket text without the sanitiser.

## Secrets

The app holds no secrets: no API keys, tokens or credentials in the code, manifest or KVS. Authentication to Jira, Confluence, the Forge LLM API and the Teamwork Graph is handled by the Forge runtime. `.gitignore` excludes `.env*` and `.forge/`.

## External egress

None. No `permissions.external` in the manifest and no calls to outside hosts in the code.

## Data handling

See [PRIVACY.md](PRIVACY.md) for what is read, stored, sent to the Forge LLM, and how data is deleted.
