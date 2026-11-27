import type { RunbookRecord } from '../types.ts';

export const SEED_RUNBOOKS: RunbookRecord[] = [
  {
    pageId: 'RB-201',
    title: 'Database failover and connection saturation',
    labels: ['runbook', 'database', 'postgres', 'failover'],
    body: [
      'Use when the primary database is unhealthy, out of disk, or clients cannot get connections.',
      '1. Check max_connections usage and idle-in-transaction sessions; terminate long idle sessions.',
      '2. Find the client holding the most connections (batch jobs, new deploys) and stop or throttle it.',
      '3. Check PgBouncer pool mode and pool size per instance.',
      '4. If the primary is out of disk or unresponsive, promote the replica and repoint the writer endpoint.',
      '5. After recovery, check WAL archiving lag and replication lag.',
    ].join('\n'),
  },
  {
    pageId: 'RB-202',
    title: 'Cache stampede and cold cache recovery',
    labels: ['runbook', 'cache', 'redis'],
    body: [
      'Use when a cache flush, restart or mass expiry sends a thundering herd of requests to the backing store.',
      '1. Rate-limit the affected endpoint to protect the backend.',
      '2. Turn on request coalescing so one request per key refills the cache.',
      '3. Pre-warm hot keys from the access log before reopening traffic.',
      '4. Add jitter to TTLs so keys do not expire together.',
    ].join('\n'),
  },
  {
    pageId: 'RB-203',
    title: 'Bad deploy rollback',
    labels: ['runbook', 'deploy', 'rollback'],
    body: [
      'Use when errors or latency rise shortly after a release.',
      '1. Compare the incident start with the latest deploys of the affected service.',
      '2. Roll back to the previous version in the deploy pipeline; do not wait for a forward fix.',
      '3. Confirm 5xx rate and latency return to baseline.',
      '4. If the release included a schema migration, check for table locks before rolling back.',
      '5. Freeze deploys for the service until a fix is reviewed.',
    ].join('\n'),
  },
  {
    pageId: 'RB-204',
    title: 'Expired certificate replacement',
    labels: ['runbook', 'certificate', 'tls'],
    body: [
      'Use when clients report handshake failures or "certificate has expired" errors.',
      '1. Check the certificate dates on the endpoint with openssl s_client.',
      '2. Renew or reissue the certificate (cert-manager, managed certificate service, or provider portal for client certificates).',
      '3. Reload the ingress or load balancer listener.',
      '4. Add the certificate to the expiry monitor with a 14 day warning.',
    ].join('\n'),
  },
  {
    pageId: 'RB-205',
    title: 'Queue backlog drain',
    labels: ['runbook', 'queue', 'messaging'],
    body: [
      'Use when a message queue depth keeps growing and consumers fall behind.',
      '1. Check consumer logs for a message that fails repeatedly (poison message) and move it to the dead letter queue.',
      '2. Scale consumers out to drain the backlog.',
      '3. Watch the oldest message age until it is back under the SLO.',
    ].join('\n'),
  },
];
