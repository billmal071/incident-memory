# Teamwork Graph connector

Incident Memory writes its change records into the Teamwork Graph through a Forge `graph:connector` module. This page says what is built, what was checked, and what is still unverified. Checked against developer.atlassian.com on 2026-12-04.

## What it does

- Module: `graph:connector`, key `incident-memory-changes`, object type `atlassian:deployment`, `syncFidelity: upsert`, `replicatesPermissions: false`, no admin form.
- Mapping (`src/core/graph.ts`): each `deploy` or `config` change record becomes one deployment in the `PRODUCTION` environment. The pipeline is `<service>:deploy` or `<service>:config`. `deploymentSequenceNumber` is the change time in epoch seconds, so it rises over time and is unique per pipeline. A second change on the same pipeline in the same second is skipped and reported. The object URL is the record's own URL, or a Jira search for that service's incidents when it has none (the seed data has none).
- Links: each deployment carries an `issueIdOrKeys` association to every Jira incident it is a suspect for, computed with the same ranking as the `find-recent-changes` action (changes to the incident's service in the 240 minutes before it started, closest three).
- Not ingested: `commit` and `pr` records. `atlassian:commit` requires a repository container and a changed-file list with line counts, which the records do not have. These are reported as skipped instead of being sent with made-up values.
- Visibility: every object is readable by the whole site (`ATLASSIAN_WORKSPACE`), and that includes the incident keys in the links. Links are only built from what the signed-in admin can see, but an admin with access to a restricted issue would expose its key to the whole site, so run the demo loader on demo data only.
- When it runs: when an admin creates or updates the connection (`onConnectionChange`, runs as the app because there is no user; it sends deployments without incident links so restricted issue keys cannot leak into workspace-visible objects), and when demo data is loaded on the admin page while connected (runs as the admin, and adds the incident links the admin can see). Removing demo data deletes the demo deployments. When the connection is deleted, the app only forgets the connection id, because Atlassian deletes the connection's data itself.
- Batches: at most 100 objects per `setObjects` call, the limit in `@forge/teamwork-graph` 5.4.1 (`MAX_BULK_OBJECTS`). A failed batch is reported and the rest still go.

## Platform status (from the docs, 2026-12-04)

- Connectors: Atlassian announced Teamwork Graph connectors as generally available on 25 June 2026 (atlassian.com blog, "Building Teamwork Graph connectors on Forge"). The connector manifest reference and tutorial do not mention an allowlist or early access for connectors. Connectors only work for apps installed into Jira.
- Teamwork Graph API (reading): Preview since 15 October 2026, and calling it needs Atlassian to allowlist the app. Data ingested by connectors cannot be queried through that API yet. This app therefore does not read from the graph.
- SDK: `@forge/teamwork-graph` 5.4.1 (npm `latest` on 2026-12-04).

## Verified here

- `npm test`: unit tests for the mapping, linking and batching (`src/core/graph.test.ts`) and for the Forge adapter with the SDK, KVS and Jira mocked (`src/forge/graph.test.ts`).
- `forge lint` (CLI 15.1.0) accepts the module and the two new scopes: 0 errors, 0 warnings, 1 approval for the major version upgrade.
- `npm run bundle-check` bundles the app and exports `onConnectionChange`.

## Not verified (needs a live site)

- That `forge deploy` accepts the module and that the connector appears under Atlassian Administration > Apps > Connected apps (or wherever the admin connects it on the current UI).
- That the icons work. They are inline SVG data URIs because the manifest needs a URL and the app has no hosted assets. Swap them for hosted HTTPS URLs if Administration does not render them.
- That ingestion accepts the objects as sent. Two points conflict in Atlassian's own material: the docs list environment types in upper case (`PRODUCTION`), the SDK's TypeScript type uses lower case. The docs value is used. `schemaVersion` is `2.0`, as in the deployment example.
- That adding `read:object:jira` clears the live `HTTP 401: Unauthorized; scope does not match` that `setObjects` returned on 2026-12-12 with only `write:object:jira` and `delete:object:jira` (lint does not check these scopes; see SCOPES.md).
- The `onConnectionChange` payload shape (`action`, `connectionId`, `name` at the top level) is from the tutorial, not observed.
- The 25-second default function timeout: a full sync is one JQL search (up to 300 incidents), one server info call and one graph call per 100 changes. Fine for demo data; not measured.
- Whether deployments and their incident links show in Rovo Search or on the Jira work item. Not every connector object type is indexed for Rovo Search and Chat; the docs keep a separate list.

## Human steps

1. `forge deploy --non-interactive -e development`, then `forge install --non-interactive --upgrade ...` on the Jira site (scope change: major version, needs consent).
2. As an org admin, connect "Incident Memory changes" in Atlassian Administration. Its message reports how many deployments were sent, accepted, rejected and skipped.
3. Load demo data on the Incident Memory admin page. The result line now ends with the graph summary. The sync runs only on the call that finishes the load, so a load split over several calls syncs once.
4. Check a deployment such as CHG-301 in Search or on the live incident's work item, and take the screenshot for the bonus write-up.
5. Only if you also want the read direction: ask Atlassian to allowlist the app id for the Teamwork Graph API. The connector does not need this.
