import type { NewIncident } from '../types';

export { seedChanges } from './changes';
export { seedIncidents } from './incidents';
export { SEED_RUNBOOKS } from './runbooks';

export function simulatedIncident(now: string): NewIncident {
  return {
    issueKey: 'INC-SIM',
    summary: 'Checkout API 5xx spike after release',
    description: 'Checkout error rate jumped to 25% a few minutes ago. Customers cannot place orders.',
    service: 'checkout-api',
    startedAt: now,
  };
}
