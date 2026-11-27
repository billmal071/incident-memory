import type { ChangeRecord } from '../types.ts';
import { DAY_MINUTES, minutesAgo } from './time.ts';

type SeedChange = Omit<ChangeRecord, 'at'> & { minutesAgo: number };

const SEED: SeedChange[] = [
  {
    id: 'CHG-301',
    type: 'deploy',
    service: 'checkout-api',
    ref: 'checkout-api@3.8.0',
    title: 'Release checkout-api 3.8.0: new promotions engine',
    author: 'dana.dev',
    minutesAgo: 20,
    diffSummary: 'Replaces PromoCodeService with PromotionsEngine; 42 files changed.',
  },
  {
    id: 'CHG-302',
    type: 'config',
    service: 'checkout-api',
    ref: 'config#8812',
    title: 'Raise checkout HTTP client timeout to 10s',
    author: 'sam.sre',
    minutesAgo: 180,
    diffSummary: 'http.client.timeout: 5s -> 10s',
  },
  {
    id: 'CHG-303',
    type: 'commit',
    service: 'checkout-api',
    ref: 'a1b2c3d',
    title: 'Refactor cart serialization',
    author: 'lee.dev',
    minutesAgo: 2 * DAY_MINUTES + 120,
  },
  {
    id: 'CHG-304',
    type: 'deploy',
    service: 'payments-service',
    ref: 'payments-service@6.1.0',
    title: 'Release payments-service 6.1.0',
    author: 'kim.dev',
    minutesAgo: 15,
    diffSummary: 'Adds 3DS2 challenge flow; upgrades payment provider client.',
  },
  {
    id: 'CHG-305',
    type: 'config',
    service: 'payments-service',
    ref: 'config#8790',
    title: 'Lower payments DB pool max from 50 to 20',
    author: 'sam.sre',
    minutesAgo: 3 * DAY_MINUTES + 40,
    diffSummary: 'db.pool.max: 50 -> 20',
  },
  {
    id: 'CHG-306',
    type: 'commit',
    service: 'payments-service',
    ref: 'e4f5a6b',
    title: 'Add nightly settlement export job',
    author: 'kim.dev',
    minutesAgo: 6 * DAY_MINUTES,
  },
  {
    id: 'CHG-307',
    type: 'deploy',
    service: 'auth-gateway',
    ref: 'auth-gateway@2.4.1',
    title: 'Release auth-gateway 2.4.1: new session token format',
    author: 'ravi.dev',
    minutesAgo: DAY_MINUTES + 30,
  },
  {
    id: 'CHG-308',
    type: 'config',
    service: 'auth-gateway',
    ref: 'config#8701',
    title: 'Point ingress at rotated TLS secret',
    author: 'sam.sre',
    minutesAgo: 5 * DAY_MINUTES,
    diffSummary: 'ingress.tls.secretName: gw-tls-2025 -> gw-tls-2026',
  },
  {
    id: 'CHG-309',
    type: 'commit',
    service: 'auth-gateway',
    ref: 'c7d8e9f',
    title: 'Bump OAuth library to 9.0',
    author: 'ravi.dev',
    minutesAgo: 90,
  },
  {
    id: 'CHG-310',
    type: 'deploy',
    service: 'checkout-api',
    ref: 'checkout-api@3.7.2',
    title: 'Release checkout-api 3.7.2',
    author: 'dana.dev',
    minutesAgo: DAY_MINUTES + 10,
  },
];

export function seedChanges(now: string): ChangeRecord[] {
  return SEED.map(({ minutesAgo: ago, ...change }) => ({ ...change, at: minutesAgo(now, ago) }));
}
