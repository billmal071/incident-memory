import type { route } from '@forge/api';

type Route = ReturnType<typeof route>;

export interface RecordedRequest {
  path: string;
  method: string;
  body: unknown;
}

export type Responder = (request: RecordedRequest) => { status: number; body: unknown };

export function fakeProduct(respond: Responder) {
  const requests: RecordedRequest[] = [];
  const request = async (url: Route, init?: RequestInit) => {
    const recorded = { path: url.value, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined };
    requests.push(recorded);
    const { status, body } = respond(recorded);
    return {
      ok: status >= 200 && status < 300,
      status,
      statusText: `status ${status}`,
      json: async () => body,
      text: async () => JSON.stringify(body),
    };
  };
  return { request, requests };
}

export function adfDoc(...paragraphs: string[]) {
  return {
    type: 'doc',
    version: 1,
    content: paragraphs.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })),
  };
}

interface KvsQueryState {
  prefix?: string;
  cursor?: string;
  limit: number;
}

export class FakeKvs {
  readonly values = new Map<string, unknown>();
  readonly queries: KvsQueryState[] = [];
  failWith?: Error;

  async get<T>(key: string): Promise<T | undefined> {
    if (this.failWith) throw this.failWith;
    return this.values.get(key) as T | undefined;
  }

  async set<T>(key: string, value: T): Promise<void> {
    if (this.failWith) throw this.failWith;
    this.values.set(key, structuredClone(value));
  }

  async delete(key: string): Promise<void> {
    this.values.delete(key);
  }

  query() {
    const state: KvsQueryState = { limit: 10 };
    const builder = {
      where: (_property: 'key', condition: { condition: string; values: unknown[] }) => {
        if (condition.condition !== 'BEGINS_WITH') throw new Error(`FakeKvs only supports BEGINS_WITH, got ${condition.condition}`);
        state.prefix = String(condition.values[0]);
        return builder;
      },
      cursor: (cursor: string) => {
        state.cursor = cursor;
        return builder;
      },
      limit: (limit: number) => {
        state.limit = limit;
        return builder;
      },
      getMany: async () => {
        if (this.failWith) throw this.failWith;
        this.queries.push({ ...state });
        const keys = [...this.values.keys()].filter((k) => !state.prefix || k.startsWith(state.prefix)).sort();
        const start = state.cursor ? Number(state.cursor) : 0;
        const page = keys.slice(start, start + state.limit);
        const next = start + state.limit < keys.length ? String(start + state.limit) : undefined;
        return { results: page.map((key) => ({ key, value: this.values.get(key) })), ...(next ? { nextCursor: next } : {}) };
      },
    };
    return builder;
  }
}
