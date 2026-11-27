import type { NewIncident } from '../types.ts';

export { seedChanges } from './changes.ts';
export { seedIncidents } from './incidents.ts';
export { SEED_RUNBOOKS } from './runbooks.ts';

export function simulatedIncident(now: string): NewIncident {
  return {
    issueKey: 'INC-SIM',
    summary: 'Checkout API 5xx spike after release',
    description: 'Checkout error rate jumped to 25% a few minutes ago. Customers cannot place orders.',
    service: 'checkout-api',
    startedAt: now,
  };
}
