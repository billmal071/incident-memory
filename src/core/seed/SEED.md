# Seed data is fictional

Everything in this folder is invented for demos, tests and the eval harness of Incident Memory.

- The incidents, runbooks, services, people, hostnames, versions and changes do not describe any real company, system or event.
- Hostnames use the reserved `.test` top-level domain. Author names are made up.
- Any resemblance to a real incident is coincidence: the patterns (expired certificates, connection pool exhaustion, bad deploys, cache stampedes, queue backlogs) are common industry failure modes.

Contents:

- `incidents.ts`: 12 resolved incidents. Repeat patterns: certificate expiry (INC-101, INC-105, INC-110), database connection exhaustion (INC-103, INC-108), bad deploy (INC-102, INC-106, INC-111). Others: cache stampede (INC-104), queue backlog (INC-107), DNS (INC-109), disk full on DB primary (INC-112).
- `runbooks.ts`: 5 runbooks (RB-201 DB failover, RB-202 cache stampede, RB-203 bad deploy rollback, RB-204 expired certificate, RB-205 queue backlog).
- `changes.ts`: 10 changes across checkout-api, payments-service and auth-gateway, timestamped relative to a `now` argument.
- `index.ts`: `simulatedIncident(now)`, "Checkout API 5xx spike after release", starting at `now`. CHG-301 (checkout-api 3.8.0 deploy) lands 20 minutes before it. Expected: similar = INC-102, INC-106, INC-111; runbook = RB-203; suspect change = CHG-301.
