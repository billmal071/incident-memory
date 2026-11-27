import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChangeRecord } from '../core/types';
import { FakeKvs } from './fakes';

const store = vi.hoisted(() => ({ kvs: null as unknown }));

vi.mock('@forge/kvs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@forge/kvs')>();
  const proxy = new Proxy({}, { get: (_t, prop) => (store.kvs as Record<string | symbol, unknown>)[prop] });
  return { ...actual, kvs: proxy, default: proxy };
});

const { KvsChanges, KvsStore, changeKey, saveChanges } = await import('./storage');

const change = (id: string, service: string, at: string): ChangeRecord => ({ id, type: 'deploy', service, ref: id, title: `Release ${id}`, author: 'dev', at });

let kvs: FakeKvs;
beforeEach(() => {
  kvs = new FakeKvs();
  store.kvs = kvs;
});

describe('changeKey', () => {
  it('orders keys by service then time so one prefix query covers a service', () => {
    expect(changeKey(change('CHG-1', 'checkout-api', '2026-06-01T11:40:00.000Z'))).toBe('change:checkout-api:2026-06-01T11:40:00.000Z:CHG-1');
  });

  it('refuses ids or services with characters Forge storage keys do not allow', () => {
    expect(() => changeKey(change('CHG/1', 'checkout-api', '2026-06-01T11:40:00.000Z'))).toThrow('not a valid storage key');
  });
});

describe('KvsChanges', () => {
  const changes = [
    change('CHG-1', 'checkout-api', '2026-06-01T11:40:00.000Z'),
    change('CHG-2', 'checkout-api', '2026-06-01T09:00:00.000Z'),
    change('CHG-3', 'checkout-api', '2026-06-01T12:30:00.000Z'),
    change('CHG-4', 'payments-service', '2026-06-01T11:50:00.000Z'),
  ];

  it('returns the service changes inside the window, reading every page of a prefix query', async () => {
    await saveChanges(changes);
    const found = await new KvsChanges(2).query({ service: 'checkout-api', from: '2026-06-01T10:00:00.000Z', to: '2026-06-01T12:00:00.000Z' });
    expect(found.map((c) => c.id)).toEqual(['CHG-1']);
    expect(kvs.queries.map((q) => q.prefix)).toEqual(['change:checkout-api:', 'change:checkout-api:']);
  });

  it('returns an empty list when nothing is stored for the service', async () => {
    expect(await new KvsChanges().query({ service: 'search-service', from: '2026-06-01T10:00:00.000Z', to: '2026-06-01T12:00:00.000Z' })).toEqual([]);
  });

  it('propagates storage errors', async () => {
    kvs.failWith = new Error('storage unavailable');
    await expect(new KvsChanges().query({ service: 'checkout-api', from: '2026-06-01T10:00:00.000Z', to: '2026-06-01T12:00:00.000Z' })).rejects.toThrow('storage unavailable');
  });
});

describe('KvsStore', () => {
  it('gets, sets and deletes values through Forge storage', async () => {
    const s = new KvsStore();
    await s.set('investigation:INC-1', { mode: 'llm' });
    expect(await s.get('investigation:INC-1')).toEqual({ mode: 'llm' });
    await s.delete('investigation:INC-1');
    expect(await s.get('investigation:INC-1')).toBeUndefined();
  });
});
