import { describe, expect, it } from 'vitest';
import { changeWindow, findSuspectChanges } from './changes.ts';
import type { ChangeRecord } from './types.ts';

const START = '2026-06-01T12:00:00.000Z';
const minutesBefore = (m: number) => new Date(Date.parse(START) - m * 60_000).toISOString();

function change(id: string, service: string, at: string, type: ChangeRecord['type'] = 'deploy'): ChangeRecord {
  return { id, type, service, ref: id, title: `Change ${id}`, author: 'dev', at };
}

const incident = { service: 'checkout-api', startedAt: START };

describe('findSuspectChanges', () => {
  it('ranks same-service changes in the window by how close they landed before the start', () => {
    const results = findSuspectChanges(incident, [
      change('FAR', 'checkout-api', minutesBefore(180)),
      change('NEAR', 'checkout-api', minutesBefore(20)),
      change('MID', 'checkout-api', minutesBefore(60), 'config'),
    ]);
    expect(results.map((r) => r.id)).toEqual(['NEAR', 'MID', 'FAR']);
  });

  it('ignores other services, changes after the start and changes older than the window', () => {
    const results = findSuspectChanges(
      incident,
      [
        change('OTHER', 'payments-service', minutesBefore(5)),
        change('AFTER', 'checkout-api', minutesBefore(-5)),
        change('OLD', 'checkout-api', minutesBefore(61)),
        change('EDGE', 'checkout-api', minutesBefore(60)),
      ],
      { windowMinutes: 60 },
    );
    expect(results.map((r) => r.id)).toEqual(['EDGE']);
  });

  it('explains each suspect with type, service and lead time', () => {
    const [top] = findSuspectChanges(incident, [change('NEAR', 'checkout-api', minutesBefore(20))]);
    expect(top).toEqual({ id: 'NEAR', title: 'Change NEAR', minutesBefore: 20, why: 'deploy to checkout-api 20 min before the incident started' });
  });

  it('returns at most `limit` suspects', () => {
    const many = [1, 2, 3, 4].map((m) => change(`C${m}`, 'checkout-api', minutesBefore(m)));
    expect(findSuspectChanges(incident, many, { limit: 2 }).map((r) => r.id)).toEqual(['C1', 'C2']);
  });
});

describe('changeWindow', () => {
  it('builds the port query for the service and window ending at the start', () => {
    expect(changeWindow(incident, 90)).toEqual({ service: 'checkout-api', from: minutesBefore(90), to: START });
  });
});
