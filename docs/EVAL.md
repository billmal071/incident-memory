# Retrieval eval

`npm run eval` scores retrieval against fictional seed data (`src/core/seed`). Use `-- --set tuning|validation|test|all` and `-- --per-case`.

## Case sets

| Set | Cases | Use |
|---|---|---|
| TUNING | E01-E10 (`cases.ts`) | The only set used while changing the ranker. |
| VALIDATION | E11-E20 (`cases.ts`) | Frozen. Written before any eval run, but its aggregate was visible to the first builder, so it is not fully blind. |
| TEST | T01-T20 (`test-cases.ts`) | Written and committed (14f321c) before any ranker change in this round, first scored once the ranker was frozen. Paraphrased symptoms, no 4-word overlap with seed text (enforced by `cases.test.ts`), hard negatives (auth deploy vs auth certificate, "connection not secure" vs DB connections, payment-provider deploy vs payment-provider certificate, DNS "connection errors" vs DB connections). |

Baselines: `keyword-any` (any shared term, newest first) and `keyword-overlap` (most distinct shared terms, then newest). Neither uses synonyms or phrase concepts.

## Similar-incident ranker (`src/core/similar.ts`)

score = 0.8 x BM25 text (normalised to the best candidate) + 0.1 x same service + 0.1 x recency (half-life 90 days).

- Query terms drop incident chatter (error, fail, customer, report, request, rate, minute, page, call...) and every word that appears in a service name, because the service is already scored separately.
- Tokeniser phrase concepts (`src/core/text.ts`): "new build / went live" -> deploy, "connection not private / secure connection / handshake" -> cert, "validity / no longer valid / lapsed" -> expire, "too many clients / client limit / connection slots" -> connlimit.
- Changed from 0.7 / 0.2 / 0.1: the 0.2 service prior pulled unrelated same-service incidents into the top 3.

## Results (ranker frozen at 01bbd40)

| Set | Method | Similar recall@3 | Runbook hit@1 | Suspect change hit@3 |
|---|---|---|---|---|
| tuning (n=10/10/6) | incident-memory | 0.87 | 1.00 | 1.00 |
| | keyword-any | 0.27 | 0.20 | 0.83 |
| | keyword-overlap | 0.67 | 0.80 | 0.83 |
| validation (n=10/9/2) | incident-memory | 0.90 | 1.00 | 1.00 |
| | keyword-any | 0.52 | 0.56 | 1.00 |
| | keyword-overlap | **0.93** | 0.89 | 1.00 |
| test (n=20/18/6) | incident-memory | 0.82 | 0.78 | 1.00 |
| | keyword-any | 0.35 | 0.39 | 1.00 |
| | keyword-overlap | 0.78 | **0.83** | 1.00 |

Claims NOT met (marked `it.fails` in `evaluate.test.ts`, so they turn red if they become true):
- validation similar recall@3: 0.90 vs keyword-overlap 0.93.
- test runbook hit@1: 0.78 vs keyword-overlap 0.83.

Any further ranker change needs a fresh held-out set: TEST has now been seen.
