# Privacy

This describes what Incident Memory reads, stores and sends, based on the code in this repository. It is not a legal privacy policy. Statements about Atlassian's platform are linked to their source; anything not confirmed is marked not verified.

## What the app reads

All reads of Jira and Confluence by agent actions and the admin page run as the signed-in user (`api.asUser()`), so the app sees only what that user can see.

- Jira: the incident issue (summary, description, service, created time), its comments, and resolved incidents found by JQL search (summary, root cause, resolution, linked runbooks). See `src/forge/jira.ts`.
- Confluence: pages labelled `runbook`, including their bodies. See `src/forge/confluence.ts`.
- The app's own key-value storage (KVS): change records and saved investigations. See `src/forge/storage.ts`.

One read runs as the app (`api.asApp()`): when an admin connects the Teamwork Graph connector there is no user, so it reads only the site's server info. It does not search issues.

## What the app stores

Only in the app's own Forge KVS (scope `storage:app`):

| Key | Contents | Written by | Deleted by the app |
|---|---|---|---|
| `change:...` | Change records (deploys, commits, config changes) | Admin demo loader | Admin "Remove" |
| `investigation:<issueKey>` | The latest `investigate-incident` result: hypotheses, cited evidence text, next steps, and the ids of the incidents, runbooks and comments it was built from | `investigate-incident` (overwrites the previous one) | Before uninstall (`preUninstall` trigger) |
| `graph:connection` | The Teamwork Graph connection id | Teamwork Graph connector | When the connection is removed, and before uninstall |

A saved investigation is returned by `get-investigation` only to a user who can still see the issue and every incident, runbook and comment it was built from (`canSeeSources` in `src/forge/handlers.ts`).

The app does not write any log lines containing ticket or page text (no `console` calls in `src/forge`).

## What is sent to the Forge LLM

`investigate-incident` sends one request to the Forge LLM API (`@forge/llm`, model `claude-haiku-5-5`, declared by the `llm` module). It contains:

- the incident's key, summary, description and comments;
- up to five similar past incidents: key, summary, root cause and resolution (each capped at 500 characters);
- up to three runbooks: id, title and the first 2,000 characters of the body;
- up to three suspect changes: id, title, type and minutes before the incident.

All ticket and page text goes in `untrusted_data` blocks after the injection guard (see [SECURITY-SELF-ASSESSMENT.md](SECURITY-SELF-ASSESSMENT.md)). No other action calls the LLM.

What Atlassian documents about this data:

- The models are Atlassian-hosted, and calling them "doesn't require data egress from the Atlassian Platform"; app data stays "contained within Atlassian cloud" ([Forge LLMs GA announcement](https://www.atlassian.com/blog/development/forge-llms-api-is-now-ga-heres-how-you-can-build-ai-native-apps-on-atlassian)).
- Requests go through the same moderation checks as Atlassian's first-party AI and Rovo features ([Forge LLMs API reference](https://developer.atlassian.com/platform/forge/runtime-reference/forge-llms-api/)).
- By using Forge LLMs the developer instructs Atlassian to apply moderation and to submit end-user queries to Forge LLMs for processing on the developer's behalf ([Forge Terms, section 7.3](https://developer.atlassian.com/platform/forge/developer-terms/)).

Not verified: how long Atlassian retains or logs prompts and replies, whether they are used for model training, and the processing region. The official pages above do not say. An Atlassian staff reply in the [RFC-117 community thread](https://community.developer.atlassian.com/t/rfc-117-forge-llms/96506?page=2) says prompts and outputs are not used for training and no data is stored out of region, and that logging details were "still being finalised"; that is not an official commitment.

## What is written to the Teamwork Graph

The connector writes change records as `atlassian:deployment` objects, visible to everyone on the site. When demo data is loaded by an admin, each deployment carries the keys of the incidents it is a suspect for. On the app-run connection event it sends deployments with no incident links. See [TEAMWORK-GRAPH.md](TEAMWORK-GRAPH.md).

## External egress

None. The code calls no outside hosts, and the manifest declares no `permissions.external`. The LLM call and the Teamwork Graph writes stay on the Atlassian platform.

## Deletion and retention

- Admin "Remove" deletes the demo issues, demo runbook pages, demo change records and demo graph deployments. It does not delete saved investigations.
- Before uninstall, a `preUninstall` trigger (`onPreUninstall` in `src/forge/lifecycle.ts`) deletes every `investigation:` key and the `graph:connection` key from KVS. It does not delete change records or Teamwork Graph deployments. Forge runs it only for an uninstall started from the UI or CLI, without a user, with a 55-second timeout; if it fails or times out the uninstall still goes ahead and anything not yet deleted falls under the retention below ([pre-uninstall trigger](https://developer.atlassian.com/platform/forge/manifest-reference/modules/pre-uninstall-trigger/)). Saved investigations are not deleted at any other time.
- On uninstall, Forge-hosted storage (KVS included) is soft-deleted and retained for 28 days. A recovery request must be made within 21 days. Reinstalling creates a new installation that does not automatically restore the old data. Sources: [Forge storage reference](https://developer.atlassian.com/platform/forge/runtime-reference/storage-api/), [Data lifecycle for Forge-hosted storage](https://developer.atlassian.com/platform/forge/storage-reference/hosted-storage-data-lifecycle/).
- Data residency: Forge storage keeps data in the location of the host Atlassian app ([Forge storage reference](https://developer.atlassian.com/platform/forge/runtime-reference/storage-api/)).
- Not verified: what happens to Teamwork Graph deployments written by the connector when the app is uninstalled.
