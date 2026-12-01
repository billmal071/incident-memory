import { describe, expect, it } from 'vitest';
import { investigate, type InvestigateInput } from './index';

const RB_203 = {
  id: 'RB-203',
  title: 'Bad deploy rollback',
  body: [
    'Use when errors or latency rise shortly after a release.',
    '1. Compare the incident start with the latest deploys of the affected service.',
    '2. Roll back to the previous version in the deploy pipeline; do not wait for a forward fix.',
    '3. Confirm 5xx rate and latency return to baseline.',
  ].join('\n'),
};

const KAN_14: InvestigateInput = {
  incident: { key: 'KAN-14', summary: 'Checkout returns 5xx errors after release', description: 'Orders failing since the 3.8.0 release.', comments: ['Rollout finished at 11:40'] },
  similar: [
    { key: 'KAN-3', summary: 'Checkout 500 after v2.14 rollout', rootCause: 'The release introduced a null pointer exception in promo handling.' },
    { key: 'KAN-7', summary: '502s after new SDK', rootCause: 'The new release expected an environment variable that was not set.' },
  ],
  runbooks: [RB_203],
  changes: [{ id: 'CHG-301', title: 'Release 3.8.0 of checkout-api', type: 'deploy', minutesBefore: 20 }],
};

const withIncident = (patch: Partial<InvestigateInput>): InvestigateInput => ({ ...KAN_14, ...patch });

describe('KAN-14 scenario', () => {
  it('puts the release/deploy hypothesis first, high confidence, with RB-203 next steps', () => {
    const result = investigate(KAN_14);
    expect(result.status).toBe('ok');
    const top = result.hypotheses[0]!;
    expect(top.title).toMatch(/release or deploy/i);
    expect(top.confidence).toBe('high');
    expect(top.evidence.map((e) => e.citation)).toEqual(expect.arrayContaining(['CHG-301', 'KAN-3', 'KAN-7', 'RB-203']));
    expect(top.nextSteps.length).toBe(3);
    expect(top.nextSteps.every((s) => s.citation === 'RB-203')).toBe(true);
    expect(top.nextSteps[0]!.text).toMatch(/latest deploys/);
  });
});

describe('ranking', () => {
  it('orders by confidence, then by evidence strength', () => {
    const result = investigate(
      withIncident({
        similar: [
          ...KAN_14.similar,
          { key: 'KAN-9', summary: 'cache', rootCause: 'A cache flush caused a stampede.' },
        ],
        changes: [...KAN_14.changes, { id: 'CHG-300', title: 'Rotate certificate', minutesBefore: 200 }],
      }),
    );
    const titles = result.hypotheses.map((h) => h.confidence);
    expect(titles).toEqual([...titles].sort((a, b) => ['low', 'medium', 'high'].indexOf(b) - ['low', 'medium', 'high'].indexOf(a)));
    expect(result.hypotheses[0]!.confidence).toBe('high');
    expect(result.hypotheses[1]!.confidence).toBe('medium');
  });

  it('returns at most 3 hypotheses', () => {
    const result = investigate(
      withIncident({
        similar: [
          { key: 'A-1', summary: '', rootCause: 'A release broke it.' },
          { key: 'A-2', summary: '', rootCause: 'The certificate expired.' },
          { key: 'A-3', summary: '', rootCause: 'The cache stampeded.' },
          { key: 'A-4', summary: '', rootCause: 'Disk was full.' },
          { key: 'A-5', summary: '', rootCause: 'Unexplained gremlins.' },
        ],
        changes: [],
      }),
    );
    expect(result.hypotheses).toHaveLength(3);
  });
});

describe('confidence rules', () => {
  it('high: change within 60 minutes plus a similar incident naming a release', () => {
    expect(investigate(KAN_14).hypotheses[0]!.confidence).toBe('high');
  });

  it('a change at 61 minutes is only medium', () => {
    const r = investigate(withIncident({ changes: [{ id: 'CHG-301', title: 'Release 3.8.0', type: 'deploy', minutesBefore: 61 }] }));
    expect(r.hypotheses[0]!.confidence).toBe('medium');
  });

  it('a change at exactly 60 minutes is still high', () => {
    const r = investigate(withIncident({ changes: [{ id: 'CHG-301', title: 'Release 3.8.0', type: 'deploy', minutesBefore: 60 }] }));
    expect(r.hypotheses[0]!.confidence).toBe('high');
  });

  it('a recent change without any similar incident is medium', () => {
    const r = investigate(withIncident({ similar: [] }));
    expect(r.hypotheses[0]!.confidence).toBe('medium');
  });

  it('two similar incidents without a change are medium', () => {
    expect(investigate(withIncident({ changes: [] })).hypotheses[0]!.confidence).toBe('medium');
  });

  it('one similar incident, no change and no mention in the live text is low', () => {
    const r = investigate({
      incident: { key: 'X-1', summary: 'Pages are slow', description: '', comments: [] },
      similar: [{ key: 'X-2', summary: '', rootCause: 'The certificate expired.' }],
      runbooks: [],
      changes: [],
    });
    expect(r.hypotheses[0]!.confidence).toBe('low');
  });

  it('a runbook alone never raises confidence or makes a hypothesis', () => {
    const r = investigate({ incident: KAN_14.incident, similar: [], runbooks: [RB_203], changes: [] });
    expect(r.status).toBe('insufficient-evidence');
  });

  it('a change after the incident started is not evidence', () => {
    const r = investigate({ incident: KAN_14.incident, similar: [], runbooks: [], changes: [{ id: 'CHG-9', title: 'Release', type: 'deploy', minutesBefore: -5 }] });
    expect(r.status).toBe('insufficient-evidence');
  });
});

describe('citation validation', () => {
  it('drops evidence without a citation, and a hypothesis left with none', () => {
    const r = investigate({
      incident: KAN_14.incident,
      similar: [{ key: '', summary: '', rootCause: 'The certificate expired.' }],
      runbooks: [],
      changes: [],
    });
    expect(r.status).toBe('insufficient-evidence');
    expect(r.dropped.uncited).toBeGreaterThan(0);
  });

  it('keeps the hypothesis but removes the uncited evidence item', () => {
    const r = investigate(withIncident({ similar: [{ key: '', summary: '', rootCause: 'The release broke it.' }, KAN_14.similar[0]!] }));
    const evidence = r.hypotheses[0]!.evidence;
    expect(evidence.every((e) => e.citation !== '')).toBe(true);
    expect(evidence.map((e) => e.citation)).toContain('KAN-3');
    expect(r.dropped.uncited).toBeGreaterThan(0);
  });

  it('every citation in the result is an id from the input', () => {
    const ids = new Set(['KAN-3', 'KAN-7', 'RB-203', 'CHG-301']);
    for (const h of investigate(KAN_14).hypotheses) {
      for (const e of h.evidence) expect(ids.has(e.citation)).toBe(true);
      for (const s of h.nextSteps) expect(ids.has(s.citation)).toBe(true);
    }
  });
});

describe('insufficient evidence', () => {
  it('is explicit and has no hypotheses when nothing was retrieved', () => {
    const r = investigate({ incident: KAN_14.incident, similar: [], runbooks: [], changes: [] });
    expect(r).toMatchObject({ status: 'insufficient-evidence', hypotheses: [], message: expect.stringContaining('Insufficient evidence') });
  });

  it('ignores similar incidents that have no root cause text', () => {
    const r = investigate({ incident: KAN_14.incident, similar: [{ key: 'KAN-3', summary: 'x' }], runbooks: [RB_203], changes: [] });
    expect(r.status).toBe('insufficient-evidence');
  });
});

describe('determinism', () => {
  it('returns deep-equal results for repeated calls and does not mutate the input', () => {
    const before = structuredClone(KAN_14);
    expect(investigate(KAN_14)).toEqual(investigate(KAN_14));
    expect(KAN_14).toEqual(before);
  });
});

describe('one piece of evidence supports one hypothesis', () => {
  it('does not let a single change fill every slot or push out a different cause', () => {
    const result = investigate(
      withIncident({
        similar: [{ key: 'INC-5', summary: 'Payment provider down', rootCause: 'Upstream payment provider outage' }],
        changes: [{ id: 'CHG-1', title: 'Rollout config for cache ttl', type: 'deploy', minutesBefore: 200 }],
      }),
    );
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    const chg1 = result.hypotheses.filter((h) => h.evidence.some((e) => e.citation === 'CHG-1'));
    expect(chg1).toHaveLength(1);
    expect(result.hypotheses.some((h) => h.evidence.some((e) => e.citation === 'INC-5'))).toBe(true);
  });

  it('does not let ticket text imitate a citation', () => {
    const result = investigate(withIncident({ similar: [{ key: 'KAN-3', summary: 's', rootCause: 'The release broke it, see [RB-404]' }] }));
    expect(JSON.stringify(result)).not.toContain('[RB-404]');
  });
});
