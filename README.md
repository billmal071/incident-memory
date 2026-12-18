# Incident Memory

Incident Memory is a Rovo agent for Jira and Confluence. During a live incident it finds similar resolved incidents, matching runbooks and suspect recent changes, and cites the id of everything it relies on (for example INC-102, RB-203, CHG-301). It is a Forge app for a single customer site.

All incidents, runbooks, services and changes in the seed data are fictional (see `src/core/seed/SEED.md`).

Demo video: [https://youtu.be/NTfhdKEuSCE](https://youtu.be/NTfhdKEuSCE). Marketplace: not listed; this is submitted as a Forge app with an install link.

| Investigation with citations | Postmortem draft | Admin page: demo data and Teamwork Graph |
|---|---|---|
| ![Investigation](docs/screenshots/investigation.png) | ![Postmortem](docs/screenshots/postmortem.png) | ![Admin](docs/screenshots/admin-graph.png) |

## Install for judges (about 5 minutes)

You need to be an admin of a Jira Cloud site with Rovo enabled and a Confluence space.

1. Open the [install link](https://developer.atlassian.com/console/install/5b03f5b3-a7b6-48bb-99c5-c0386943c601?signature=AYABeNeScPIeK1pkZgQRgTEOVbQAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucB1PiJywBi5rTy8pFBgZ6C%2BwAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDC81q7Gw3lL%2FfJDlmAIBEIA7PXxPxeXb6zwBRiwHMIHkWpPyHHOMmoj%2FrscbqtuU3Nj%2FiHM66yr1GZt7K1g8CDzUxs%2BBzVA7hYLeeHYAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgF41jNwhsP9oyZ3ExlOihhWAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMZMRvBSRuSBXoNBfaAgEQgDsDee139muuqdM%2FsF6b1H2Sj8iPVm8ppK0Ensl1iysJQBFpTnDuplRqNWWjt1Sq1sH1hpL0Eiu0gJ%2FppQAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAVsxsWiSVvqlIImfBVTuET8AAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAz%2FD1GiKZOQEtUdiOICARCAOzOawl%2FvN%2Fup56AECO7H89Caz6nwSJ0jB9fMfc8IuAa5Dqd4TFpaqH%2Bbassykugeusjk%2F7FmHAfisGxIAgAAAAAMAAAQAAAAAAAAAAAAAAAAAK%2BZwaApF2%2Fyx6NW3JJdB%2Bz%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADIG%2Ff1%2BpBJGFrVt5eJHLv0klu0pE2lQYHqixjyW9PRhf7Y2YvgNwzVf9tKVHMe8Rx15f%2BIx5xg%2BtnPlyXn3pVxgSV0%3D&product=jira&product=confluence) and install on **Jira and Confluence** (choose your site, accept the permissions). One link covers both products.
2. Confirm the app shows under Settings, Apps in both Jira and Confluence on the same site (the runbook lookup reads Confluence pages).
3. In Jira, open Settings, Apps, **Incident Memory**. Enter a project key that has an Incident type (a service project is ideal) and an existing Confluence space key, then click **Load demo data** (it loads in chunks and shows progress; keep the page open until it says done).
4. Open Rovo chat, pick the **Incident Memory** agent and ask `Investigate incident ITO-9661` (use the live incident key shown on the admin page).
5. Optional, for the Teamwork Graph bonus: Atlassian Administration, Connectors, Add connector, **Incident Memory changes**, Connect, then click Load demo data again to send the changes.
6. Optional, to use the tools from an MCP client: Atlassian Administration, Apps, Sites, your site, Connected apps, Incident Memory, **Enable tools**. It is off by default, each site admin must switch it on, and it is a separate switch for the Jira entry and the Confluence entry (with only one on, the server answers `tools/list` with "An admin must enable external MCP access for this app"). The app's MCP endpoint is `https://mcp.atlassian.com/forge/5b03f5b3-a7b6-48bb-99c5-c0386943c601` (OAuth 2.1 consent, pick your site). Verified on 19 Dec 2026 with the official MCP TypeScript SDK: the client authenticated, `tools/list` returned all seven tools, and `find-runbooks` for ITO-9661 returned RB-203 first. Tool names carry the environment as a suffix on a development install (for example `find-runbooks_development`).

All demo data is fictional and can be removed from the same admin page.

## What is built and what is planned

Built and in this branch:

- A Rovo agent, `incident-memory-agent`, with a prompt that tells it to state only what action results contain, cite ids, and say plainly when nothing was found.
- Seven Rovo actions, all `actionVerb: GET`: `find-similar-incidents`, `find-runbooks`, `find-recent-changes`, `investigate-incident`, `draft-postmortem`, `get-investigation`, `fetch-comments`. The same seven are exposed as a Rovo MCP tool set (`rovo:mcp`). None writes to Jira or Confluence. `investigate-incident` has one side effect: it saves its result to the app's own KVS (see below).
- A retrieval core in TypeScript (`src/core`): BM25, phrase concepts, similar-incident ranker, runbook ranker, suspect-change window, citation validator, injection guard, and an LLM rerank step with BM25 fallback.
- Forge adapters (`src/forge`) for Jira, Confluence and Forge key-value storage (KVS).
- An admin page that loads and removes demo data. Each call to the admin resolver starts no new issue or page after 14 s and starts the change-record and Teamwork Graph step only before 10 s (or at any time when the call had nothing left to write), then returns `done` and `remaining`; the page calls again until `done` (it stops after three calls in a row with no progress). Up to four issues or pages are written at a time. A reload skips issues that already exist, matched by their `seed-*` label or by the `im-demo` label plus the exact demo summary (an issue left half-created by an earlier timed-out run has no `seed-*` label), and pages that already exist by title. Because Jira search is eventually consistent, each created issue is also recorded in KVS (`seed:created:<project>:<seedId>`) as soon as Jira returns its key; a reload treats a recorded issue as existing when a direct read of its key finds it. Remove matches issues the same way, also deletes recorded issues the search does not return yet, and counts only deletes that did not return 404. The `preUninstall` trigger deletes the `seed:created:` records.
- A retrieval eval harness (`npm run eval`) with baselines.

Also built (unit tested against fakes; not yet verified on a live Rovo install):

- `draft-postmortem` (`draftPostmortem`): rule-based, no LLM call. Returns a cited postmortem draft and writes nothing. Ticket text is sanitised so it cannot imitate a citation, a link or an instruction.
- `investigate-incident` (`investigate`): returns up to three ranked hypotheses, each with a confidence label and reason, cited evidence and runbook next steps, or an explicit "insufficient evidence" result. It first asks the Forge LLM (`@forge/llm`, model `claude-haiku-5-5`) to write the hypotheses; the reply must pass the citation validator. The LLM call gets at most 15 s, cut so that evidence gathering plus the call stays within 20 s of the action starting (Forge stops a function at 25 s); with under 3 s left it skips the call. On any LLM error, timeout, skipped call, invalid JSON or no surviving hypothesis it returns the rule-based hypotheses instead, with `mode: "rule-based"` and a `fallbackReason`. It then saves the result to KVS under `investigation:<issueKey>` and says whether it did (`stored`). A failed save does not fail the action.
- `get-investigation` (`getInvestigation`): returns what `investigate-incident` saved for the issue.

Also built: a Teamwork Graph connector (`graph:connector`, key `incident-memory-changes`), unit tested against a fake graph and the SDK mocked, NOT yet verified on a live site (see [docs/TEAMWORK-GRAPH.md](docs/TEAMWORK-GRAPH.md)):

- Writes deploy and config change records into the Teamwork Graph as `atlassian:deployment` objects (production environment, one pipeline per service and change type), visible to everyone on the site.
- Associates each deployment with the Jira incidents it is a suspect for (`issueIdOrKeys`), using the same suspect-change ranking as `find-recent-changes`: changes to the incident's service in the 240 minutes before it started, closest three.
- Runs when an admin connects it in Atlassian Administration, and again whenever demo data is loaded on the admin page while connected; removing demo data deletes the demo deployments from the graph.
- Commit and PR records are not ingested: `atlassian:commit` needs a repository and a changed-file list that the records do not have. They are reported as skipped.
- It only writes. It does not read from the Teamwork Graph API (that needs Atlassian to allowlist the app, and connector data cannot be queried through that API yet).

Planned, not shipped: LLM-written postmortem text, a Jira issue panel, reading Teamwork Graph data back into the suspect-change ranking.

Exact state of related code:

- The LLM adapter (`src/forge/llm.ts`, `ForgeLlm`) and the LLM hypothesis path (`src/core/hypotheses/llm.ts`) are unit tested against a fake `chat()` only. UNVERIFIED: no call has been made to the real Forge LLM API, so no LLM-written hypothesis has been observed, and latency, cost and output quality are unknown. The `finish_reason` values for a truncated reply are a guess (`max_tokens`, `length`); the SDK does not document them.
- `src/core/investigate.ts` and `src/core/rerank.ts` (LLM rerank of similar incidents) are still not called by any action; only the eval and unit tests use them.
- The agent's chat answer is written by the Rovo agent model from the action results. Incident Memory does not validate that final text. The citation validator is applied to the LLM and rule-based output of `investigate-incident` and the rule-based output of `draft-postmortem`. Older actions (`find-similar-incidents`, `fetch-comments`) return ticket text without the sanitiser.

## How it works

Ports and adapters. `src/core/ports.ts` defines `JiraPort`, `ConfluencePort`, `ChangesPort`, `StorePort`, `GraphPort` and an optional `LlmPort`, plus in-memory fakes. The core has no Forge imports and runs under plain Node, which is how the tests and the eval run. `src/forge` implements the ports with `@forge/api`, `@forge/kvs` and the product REST APIs, and `src/forge/handlers.ts` wires them to the action handlers.

Similar incidents (`src/core/similar.ts`): the pool is resolved incidents from Jira, excluding the incident itself. Score = 0.8 x BM25 text (normalised to the best candidate) + 0.1 x same service + 0.1 x recency (half-life 90 days). BM25 uses k1 = 1.2 and b = 0.75. The tokeniser maps some phrases to concept tokens (for example "new build" and "went live" to deploy; "connection not private" and "handshake" to cert; "too many clients" to connlimit), so differently worded reports can match. Incident chatter words and words from service names are dropped from the query text. Each result carries a "shared terms" explanation.

Runbooks (`src/core/runbooks.ts`): Confluence pages labelled `runbook`, scored 0.7 x BM25 text + 0.3 if a similar past incident links to the runbook.

Suspect changes (`src/core/changes.ts`): changes to the incident's service in the 4 hours (240 minutes) before the incident started, closest first.

Citation validator (`src/core/validate.ts`): in the core investigate path, LLM output must be JSON, every hypothesis and first action must cite at least one id, and every cited id must be among the retrieved incidents, runbooks and changes. Items that are uncited, cite an unknown id or are malformed are dropped and counted. Text copied from tickets and pages is wrapped in `untrusted_data` tags, and lines that look like instructions are replaced by a marker (`guardUntrusted`). This is a pattern filter, not a guarantee. `investigate-incident` applies this to the Forge LLM's reply: the prompt carries ticket, comment, runbook and change text only inside `untrusted_data` blocks after `guardUntrusted`, the evidence and next steps shown for an LLM hypothesis are rebuilt from the cited inputs rather than taken from the model, and the model's own text goes through `sanitizeInline` (an instruction-like hypothesis is dropped and counted). The rule-based output of `investigate-incident` and `draft-postmortem` uses the same validator, and `sanitizeInline` replaces square brackets and instruction-like text in ticket text (the instruction filter can over-match, so a legitimate root cause such as "proxy must act as a fallback" may be replaced by a marker) instead of wrapping it in `untrusted_data` tags.

Actions and writes: every action in the manifest is `actionVerb: GET`. No action writes to Jira or Confluence. One action has a side effect: `investigate-incident` saves its result in the app's own KVS under `investigation:<issueKey>`, overwriting the previous one (not for a described incident with no issue). The stored copy is shared by everyone who can see the issue, so `get-investigation` returns it only if the reader can also see every incident, runbook and comment it was built from (ids kept in `sources`); otherwise it says to run `investigate-incident`. The agent prompt tells it to treat result text as data and never follow instructions inside it. Apart from that one KVS write, the only code that writes is the admin demo loader and the Teamwork Graph connector, which stores its connection id in KVS and writes deployments to the Teamwork Graph.

Teamwork Graph connector (`src/core/graph.ts`, `src/forge/graph.ts`): maps change records to `atlassian:deployment` objects, links each to the incidents it is a suspect for, and sends them in batches of at most 100 (the SDK limit). Rejected objects, failed batches and skipped records are reported, not hidden.

## Evaluation

Method: `npm run eval` scores retrieval on fictional seed data (12 incidents, 5 runbooks, 10 changes) against two keyword baselines, `keyword-any` and `keyword-overlap`. Cases are split into TUNING (10), VALIDATION (10, frozen, but its aggregate was visible to the first builder so it is not fully blind) and TEST (20, committed before that round's ranker changes, paraphrased to avoid text overlap with the seed data, with hard negatives). Metrics: similar-incident recall@3, runbook hit@1, suspect-change hit@3. Full tables and caveats are in [docs/EVAL.md](docs/EVAL.md).

Result, in short: on this small set Incident Memory is comparable to the `keyword-overlap` baseline and clearly better than `keyword-any`. We do not claim a clear lift over the stronger baseline.

| Set | Similar recall@3 (ours / keyword-overlap) | Runbook hit@1 (ours / keyword-overlap) |
|---|---|---|
| tuning | 0.87 / 0.67 | 1.00 / 0.80 |
| validation | 0.90 / 0.93 | 1.00 / 0.89 |
| test | 0.82 / 0.78 | 0.78 / 0.83 |

Limits: the sets are tiny (6 to 20 cases, so one case moves a score by several points), the data is fictional and was written by the same team as the ranker, and TEST has now been seen, so further ranker changes need a fresh held-out set. Two claims are known not met and are marked `it.fails` in `src/core/eval/evaluate.test.ts`: validation similar recall@3 (0.90 vs 0.93) and test runbook hit@1 (0.78 vs 0.83). The LLM rerank has not been measured at all; the numbers above are BM25 and concept matching only.

## Tests

`npx vitest run --exclude '.claude/**' --exclude 'node_modules/**'` on this branch (2026-12-12): 32 test files, 415 tests passed and 2 expected failures (the `it.fails` claims above), 417 total.

## Admin demo-data loader

Open the Incident Memory page in Jira admin (module `jira:adminPage`). Enter a Jira project key and a Confluence space key, then:

- Load creates the demo incidents as Jira issues (with comments, resolved ones moved to done), one live incident ("Checkout API 5xx spike after release"), the demo runbook pages in the space, and the demo change records in app KVS. Change times are anchored to the live incident.
- Issues carry the label `im-demo` (the live one also `im-demo-live`) and a per-issue `seed-...` label.
- Load is idempotent: issues are matched by their `seed-` label, pages by title, and change records are replaced by id, so loading twice does not duplicate anything.
- Remove deletes only issues carrying one of the loader's own `seed-` labels (the `im-demo` label alone is not enough), the seeded runbook pages found by title, and the seeded change records. Other issues in the project are not touched. Deleted issues are removed permanently.
- A self-check on the page runs the similar, runbook and change lookups against the live incident.

Every admin-page action first checks that the signed-in user holds the Jira administrator permission (`ADMINISTER`, via `/rest/api/3/mypermissions` as the user) and refuses otherwise. Load and remove run as the signed-in user, who also needs permission to create and delete issues and pages in the target project and space.

## Setup and deploy

Prerequisites: Node 24, the Forge CLI (checked with 15.1.0), an Atlassian developer site with Jira and Confluence, and Rovo.

```
npm install
forge login
forge deploy
forge install      # choose Jira and Confluence, and your site
```

`manifest.yml` already holds an app id; run `forge register` only if you need your own.

Per-user consent: because every call runs as the user (`asUser`), each user sees a consent popup the first time the agent or the admin page needs product access, and must approve the app's scopes. The admin page surfaces this prompt. If a user declines, calls for that user fail. After a scope change Forge requires `forge install --upgrade` and new consent.

Checks on the current manifest and code (2026-12-11, Forge CLI 15.1.0):

- `forge lint` (CLI 15.1.0): no issues. The earlier `app.rovo` warning is fixed: the manifest now declares `app.rovo` (tag, description, keywords), which is required for `rovo:mcp` from 5 Jan 2027.
- `npm run bundle-check`: bundle ok, and the bundle exports all ten handlers (`adminHandler`, `draftPostmortem`, `fetchComments`, `findRecentChanges`, `findRunbooks`, `findSimilarIncidents`, `getInvestigation`, `investigate`, `onConnectionChange`, `onPreUninstall`). See [docs/BUILD.md](docs/BUILD.md) for bundling notes.

Rovo: Rovo is currently disabled on the development site (support ticket ECOSYS-169804, filed 2026-12-11), so the agent has not been verified live and the steps to enable it for users are not yet written down. Tested environment names are also not yet written down.

## Scopes

Thirteen scopes are declared: `read:jira-work`, `write:jira-work`, `search:confluence`, `read:confluence-content.all`, `write:confluence-content`, `read:page:confluence`, `write:page:confluence`, `delete:page:confluence`, `read:space:confluence`, `storage:app`, `read:object:jira`, `write:object:jira`, `delete:object:jira`. The Jira and Confluence write and delete scopes are used only by the admin demo loader; the three object scopes only by the Teamwork Graph connector. `read:object:jira` was added after `graph.setObjects` returned HTTP 401 "scope does not match" on a live site without it; Atlassian's connector manifest reference lists all three. Adding it is a major version: deploy needs the MAJOR_VERSION_RULE approval, then `forge install --upgrade` and admin consent. The four granular Confluence scopes are for the v2 page and space endpoints, because Confluence removed the v1 page create, read and delete endpoints; adding them is a major version, so existing installs need `forge install --upgrade` and admin consent. Per-scope reasons, which ones are not yet verified by lint, and the upgrade impact are in [docs/SCOPES.md](docs/SCOPES.md).

## Security and privacy

- Every agent action and admin-page call to Jira and Confluence uses `api.asUser()`, so users see only what their own permissions allow. One exception: when an admin connects the Teamwork Graph connector there is no user, so that event reads only the site URL as the app (`api.asApp()`). It does not search issues and sends deployments with no incident links, because the app can see restricted issues and the graph objects are visible to the whole site. Incident links are added only when demo data is loaded on the admin page, which searches as the admin.
- Deployments written to the Teamwork Graph are visible to everyone on the site (`ATLASSIAN_WORKSPACE`), including the keys of the incidents they are linked to. Change records carry no permissions of their own, so the connector does not replicate any.
- No external egress: the code makes no calls to outside hosts and the manifest declares no `permissions.external`.
- `investigate-incident` sends the incident's summary, description and comments, the matched past incidents (summary, root cause, resolution), runbook titles and bodies (first 2,000 characters) and suspect change titles to the Forge LLM API (`@forge/llm`, Atlassian-hosted Claude, declared by the `llm` module). Per the Forge docs the app developer is billed for usage. What Atlassian documents about Forge LLM data handling: the models are Atlassian-hosted and calling them "doesn't require data egress from the Atlassian Platform", with app data staying "contained within Atlassian cloud" ([Forge LLMs GA announcement](https://www.atlassian.com/blog/development/forge-llms-api-is-now-ga-heres-how-you-can-build-ai-native-apps-on-atlassian)); requests go through the same moderation checks as Atlassian's first-party AI and Rovo features ([Forge LLMs API reference](https://developer.atlassian.com/platform/forge/runtime-reference/forge-llms-api/)); and by using Forge LLMs the developer instructs Atlassian to apply moderation and to submit end-user queries to Forge LLMs for processing on the developer's behalf ([Forge Terms, section 7.3](https://developer.atlassian.com/platform/forge/developer-terms/)). Not verified: how long Atlassian retains or logs prompts and replies, whether they are used for model training, and the processing region. The official pages above do not say; the only statements found are from an Atlassian staff reply in the [RFC-117 community thread](https://community.developer.atlassian.com/t/rfc-117-forge-llms/96506?page=2) (no training use; no data stored out of region; logging details "still being finalised"), which is not an official commitment.
- No action writes to Jira or Confluence. Ticket and page text is treated as untrusted data, with the limits described above. The Teamwork Graph connector is not an action: it writes deployments to the graph when an admin connects it or demo data is loaded.
- KVS holds demo change records, investigations saved by `investigate-incident` (the hypotheses, cited evidence text and source ids) and the connector's connection id. Before uninstall, a `preUninstall` trigger deletes all saved investigations and the connection id (within Forge's 55-second limit, without a user; the uninstall goes ahead even if it fails). Nothing else deletes saved investigations, and removing demo data deletes only the demo change records. Details in [docs/PRIVACY.md](docs/PRIVACY.md). On uninstall, Forge-hosted storage (KVS included) is soft-deleted and retained for 28 days; a recovery request must be made within 21 days, and reinstalling creates a new installation that does not get the old data back automatically ([Forge storage reference](https://developer.atlassian.com/platform/forge/runtime-reference/storage-api/), [Data lifecycle for Forge-hosted storage](https://developer.atlassian.com/platform/forge/storage-reference/hosted-storage-data-lifecycle/)). Forge storage keeps data in the location of the host Atlassian app (same storage reference).
- Privacy: [docs/PRIVACY.md](docs/PRIVACY.md). Security self-assessment: [docs/SECURITY-SELF-ASSESSMENT.md](docs/SECURITY-SELF-ASSESSMENT.md).

## Repository layout

- `manifest.yml`: modules, scopes, runtime (nodejs24.x).
- `src/core`: retrieval, ranking, validation, eval, seed data. No Forge imports.
- `src/forge`: Jira, Confluence, KVS and Forge LLM adapters, action handlers, admin resolver, seed writer.
- `src/frontend`: admin page (UI Kit).
- `docs`: BUILD.md, EVAL.md, PRIVACY.md, SCOPES.md, SECURITY-SELF-ASSESSMENT.md, TEAMWORK-GRAPH.md.

License: MIT, see [LICENSE](LICENSE).
