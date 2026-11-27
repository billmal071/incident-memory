import type { IncidentRecord } from '../types.ts';
import { DAY_MINUTES, minutesAgo } from './time.ts';

interface SeedIncident {
  key: string;
  service: string;
  daysAgo: number;
  durationMinutes: number;
  summary: string;
  description: string;
  triage: string;
  rootCause: string;
  resolution: string;
  runbookIds: string[];
}

const SEED: SeedIncident[] = [
  {
    key: 'INC-101',
    service: 'auth-gateway',
    daysAgo: 160,
    durationMinutes: 95,
    summary: 'Login failures: TLS handshake errors on auth gateway',
    description: 'Mobile and web clients cannot log in. Gateway logs show "certificate has expired" during the TLS handshake. Error rate on /oauth/token at 100%.',
    triage: 'Paged at 02:10. All login attempts fail at the edge; backend pods healthy.',
    rootCause: 'The public certificate for auth.example-shop.test expired at 02:00. The cert-manager renewal job had been failing for three weeks because its DNS-01 challenge credentials were rotated and nobody updated the secret.',
    resolution: 'Issued a new certificate manually, reloaded the ingress controller, fixed the cert-manager secret and added an alert for certificates expiring within 14 days.',
    runbookIds: ['RB-204'],
  },
  {
    key: 'INC-102',
    service: 'checkout-api',
    daysAgo: 120,
    durationMinutes: 40,
    summary: 'Checkout returning HTTP 500 after v2.14 rollout',
    description: 'Immediately after the v2.14 checkout release, about 35% of POST /checkout requests return 500. Orders dropping on the dashboard.',
    triage: 'Errors started 4 minutes after the deploy finished. Stack traces point at PromoCodeService.',
    rootCause: 'The release introduced a null pointer exception in promo code handling for carts without a promo code. The new code path was not covered by tests.',
    resolution: 'Rolled back to v2.13 through the deploy pipeline; error rate returned to baseline within 3 minutes. Fix shipped next day behind a feature flag.',
    runbookIds: ['RB-203'],
  },
  {
    key: 'INC-103',
    service: 'payments-service',
    daysAgo: 95,
    durationMinutes: 70,
    summary: 'Payments API timeouts, connection pool exhausted',
    description: 'Payment authorisation calls time out after 30s. Application logs: "HikariPool-1 - Connection is not available, request timed out".',
    triage: 'Postgres shows 500 of 500 max_connections in use, most idle in transaction.',
    rootCause: 'A new reconciliation batch job opened a transaction per row and held connections for minutes, starving the API of database connections.',
    resolution: 'Killed the batch job, terminated idle-in-transaction sessions, moved the job to a separate connection pool with a cap of 10 and added idle_in_transaction_session_timeout.',
    runbookIds: ['RB-201'],
  },
  {
    key: 'INC-104',
    service: 'search-service',
    daysAgo: 80,
    durationMinutes: 55,
    summary: 'Search latency spike after cache flush',
    description: 'p99 search latency went from 120ms to 9s. Elasticsearch CPU pinned at 100% on all data nodes.',
    triage: 'Redis was flushed during a maintenance window 5 minutes before the spike.',
    rootCause: 'Cache stampede: with the cache empty, every request for popular queries went to Elasticsearch at once (thundering herd) and the cluster could not keep up.',
    resolution: 'Enabled request coalescing for cache misses, rate-limited the search endpoint and pre-warmed the top 1,000 queries. Maintenance procedure now warms the cache before switching traffic.',
    runbookIds: ['RB-202'],
  },
  {
    key: 'INC-105',
    service: 'payments-service',
    daysAgo: 70,
    durationMinutes: 120,
    summary: 'Payment provider callbacks rejected with SSL errors',
    description: 'The payment provider reports our webhook endpoint rejects their calls. Our side logs "x509: certificate has expired or is not yet valid" for the mutual TLS client certificate.',
    triage: 'Only provider callbacks are affected; card authorisations still succeed.',
    rootCause: 'The client certificate used for mutual TLS with the payment provider expired. It was issued manually two years ago and was not tracked in the certificate inventory.',
    resolution: 'Generated and uploaded a new client certificate in the provider portal, replayed missed callbacks, and added the certificate to the expiry monitor.',
    runbookIds: ['RB-204'],
  },
  {
    key: 'INC-106',
    service: 'checkout-api',
    daysAgo: 55,
    durationMinutes: 35,
    summary: 'Spike of 502s on checkout after deploying new payment SDK',
    description: 'Load balancer reports 502 Bad Gateway on checkout endpoints right after deployment of build 2.19.0. Pods restart in a crash loop.',
    triage: 'New pods fail readiness checks; old pods were already drained.',
    rootCause: 'The new release expected an environment variable PAYMENT_SDK_REGION that was not set in production, so the process crashed on start.',
    resolution: 'Rolled back to 2.18.3, then added the variable to the production config and redeployed. Added a startup config check to the pipeline.',
    runbookIds: ['RB-203'],
  },
  {
    key: 'INC-107',
    service: 'notifications-worker',
    daysAgo: 45,
    durationMinutes: 150,
    summary: 'Order confirmation emails delayed by 2 hours',
    description: 'Customers report missing order confirmation emails. SQS queue depth for order-events at 180k and growing.',
    triage: 'Worker pods are running but processing rate is near zero.',
    rootCause: 'A malformed message (poison message) made every consumer crash and retry the same message, so the queue backlog grew.',
    resolution: 'Moved the poison message to the dead letter queue, fixed the parser to reject bad payloads, scaled consumers from 4 to 16 to drain the backlog.',
    runbookIds: ['RB-205'],
  },
  {
    key: 'INC-108',
    service: 'inventory-service',
    daysAgo: 35,
    durationMinutes: 50,
    summary: 'Inventory reads failing: too many connections',
    description: 'Stock lookups return errors "FATAL: sorry, too many clients already" from the read replica during the flash sale.',
    triage: 'Traffic 6x normal. Replica connection count at its max_connections limit.',
    rootCause: 'PgBouncer was configured in session mode, so each app instance held its connections; autoscaling during the flash sale opened more connections than the replica allows.',
    resolution: 'Switched PgBouncer to transaction pooling, capped per-instance pool size, and added an alert at 80% of max_connections.',
    runbookIds: ['RB-201'],
  },
  {
    key: 'INC-109',
    service: 'platform-network',
    daysAgo: 25,
    durationMinutes: 65,
    summary: 'Intermittent "host not found" errors for internal services',
    description: 'Roughly 5% of service-to-service calls fail with NXDOMAIN for internal hostnames. Retries usually succeed.',
    triage: 'Failures spread across all services and nodes.',
    rootCause: 'A change to the CoreDNS config lowered the cache TTL and one upstream resolver was overloaded; queries to it timed out and returned NXDOMAIN.',
    resolution: 'Restored the previous TTL, removed the overloaded upstream resolver and added NodeLocal DNSCache.',
    runbookIds: [],
  },
  {
    key: 'INC-110',
    service: 'search-service',
    daysAgo: 18,
    durationMinutes: 45,
    summary: 'Partner search API unreachable: certificate not valid',
    description: 'Partners calling search-api.example-shop.test get "NET::ERR_CERT_DATE_INVALID". Partner traffic dropped to zero.',
    triage: 'Internal traffic unaffected because it bypasses the public load balancer.',
    rootCause: 'The certificate on the partner load balancer listener expired; it had been uploaded by hand and was outside automatic renewal.',
    resolution: 'Uploaded a renewed certificate, moved the listener to the managed certificate service with auto renewal, and checked all other listeners for manual certificates.',
    runbookIds: ['RB-204'],
  },
  {
    key: 'INC-111',
    service: 'payments-service',
    daysAgo: 10,
    durationMinutes: 30,
    summary: 'Elevated error rate on payments after release 5.2',
    description: 'Release 5.2 went out at 14:05. From 14:07 the payments error rate rose to 20% with 503 responses and lock wait timeouts.',
    triage: 'Errors line up with the start of a schema migration bundled in the release.',
    rootCause: 'The release ran a migration that added an index without CONCURRENTLY, locking the payments table for writes.',
    resolution: 'Rolled back the release, cancelled the migration, and re-ran it later with CREATE INDEX CONCURRENTLY. Migration linting added to CI.',
    runbookIds: ['RB-203'],
  },
  {
    key: 'INC-112',
    service: 'inventory-service',
    daysAgo: 5,
    durationMinutes: 85,
    summary: 'Disk full on inventory DB primary, writes failing',
    description: 'Inventory updates fail with "could not extend file: No space left on device". Primary data volume at 100%.',
    triage: 'pg_wal directory is 400 GB; archiving is far behind.',
    rootCause: 'WAL archiving to object storage was stuck on expired credentials, so WAL segments accumulated until the volume filled.',
    resolution: 'Failed over to the replica, fixed the archive credentials, cleared archived WAL and expanded the volume. Added a WAL archiving lag alert.',
    runbookIds: ['RB-201'],
  },
];

export function seedIncidents(now: string): IncidentRecord[] {
  return SEED.map((s) => {
    const startedMinutesAgo = s.daysAgo * DAY_MINUTES;
    const createdAt = minutesAgo(now, startedMinutesAgo);
    const resolvedAt = minutesAgo(now, startedMinutesAgo - s.durationMinutes);
    return {
      issueKey: s.key,
      summary: s.summary,
      description: s.description,
      service: s.service,
      createdAt,
      resolvedAt,
      comments: [
        { id: `${s.key}-c1`, author: 'oncall', createdAt, body: s.triage },
        { id: `${s.key}-c2`, author: 'oncall', createdAt: resolvedAt, body: `Root cause: ${s.rootCause}` },
        { id: `${s.key}-c3`, author: 'oncall', createdAt: resolvedAt, body: `Resolution: ${s.resolution}` },
      ],
      rootCause: s.rootCause,
      resolution: s.resolution,
      runbookIds: s.runbookIds,
      changeIds: [],
    };
  });
}
