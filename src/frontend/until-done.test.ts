import { describe, expect, it } from 'vitest';
import { untilDone } from './until-done';

type Reply = { ok: true; result: Record<string, unknown> } | { ok: false; error: string };

const replies = (...list: Reply[]) => {
  const queue = [...list];
  let calls = 0;
  return {
    call: async () => {
      calls += 1;
      return queue.shift()!;
    },
    calls: () => calls,
  };
};

describe('untilDone', () => {
  it('calls again until done, adding counts and lists, keeping the first "existing" count and the latest other values', async () => {
    const step = replies(
      { ok: true, result: { done: false, remaining: 9, issuesCreated: ['A-1', 'A-2'], issuesExisting: 1, pagesCreated: 0, liveIssueKey: null, graph: null } },
      { ok: true, result: { done: false, remaining: 4, issuesCreated: ['A-3'], issuesExisting: 3, pagesCreated: 2, liveIssueKey: 'A-3', graph: null } },
      { ok: true, result: { done: true, remaining: 0, issuesCreated: [], issuesExisting: 4, pagesCreated: 3, liveIssueKey: 'A-3', graph: 'Sent 10' } },
    );
    const progress: number[] = [];
    const reply = await untilDone(step.call, (sofar: { remaining: number }) => progress.push(sofar.remaining));
    expect(reply).toEqual({
      ok: true,
      result: { done: true, remaining: 0, issuesCreated: ['A-1', 'A-2', 'A-3'], issuesExisting: 1, pagesCreated: 5, liveIssueKey: 'A-3', graph: 'Sent 10' },
    });
    expect(progress).toEqual([9, 4]);
    expect(step.calls()).toBe(3);
  });

  it('stops at the first error and returns it', async () => {
    const step = replies({ ok: true, result: { done: false, remaining: 5 } }, { ok: false, error: 'Jira create issue failed: 400' });
    expect(await untilDone(step.call)).toEqual({ ok: false, error: 'Jira create issue failed: 400' });
    expect(step.calls()).toBe(2);
  });

  it('keeps going when calls without progress are separated by calls with progress', async () => {
    const left = (remaining: number) => ({ ok: true as const, result: { done: false, remaining } });
    const step = replies(left(9), left(9), left(8), left(8), left(7), left(7), { ok: true, result: { done: true, remaining: 0 } });
    expect(await untilDone(step.call)).toMatchObject({ ok: true, result: { done: true } });
    expect(step.calls()).toBe(7);
  });

  it('gives up after three calls in a row that make no progress', async () => {
    const stuck = { ok: true as const, result: { done: false, remaining: 6 } };
    const step = replies({ ok: true, result: { done: false, remaining: 7 } }, stuck, stuck, stuck, stuck);
    const reply = await untilDone(step.call);
    expect(reply).toEqual({ ok: false, error: 'Stopped with 6 items left: three calls in a row made no progress. Click the button again to retry.' });
    expect(step.calls()).toBe(5);
  });
});
