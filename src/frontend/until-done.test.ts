import { describe, expect, it } from 'vitest';
import { failureText, untilDone } from './until-done';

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

  it('stops at the first error and returns it with the progress merged so far', async () => {
    const step = replies({ ok: true, result: { done: false, remaining: 5, issuesCreated: ['A-1'] } }, { ok: false, error: 'Jira create issue failed: 400' });
    expect(await untilDone(step.call)).toEqual({ ok: false, error: 'Jira create issue failed: 400', sofar: { done: false, remaining: 5, issuesCreated: ['A-1'] } });
    expect(step.calls()).toBe(2);
  });

  it('keeps the first live issue key when a later call reports none', async () => {
    const step = replies(
      { ok: true, result: { done: false, remaining: 3, liveIssueKey: null } },
      { ok: true, result: { done: false, remaining: 2, liveIssueKey: 'A-13' } },
      { ok: true, result: { done: true, remaining: 0, liveIssueKey: null } },
    );
    expect(await untilDone(step.call)).toMatchObject({ ok: true, result: { liveIssueKey: 'A-13' } });
  });

  it('returns a thrown call as a failure carrying the error and the progress so far', async () => {
    const timeout = new Error('Function timed out');
    let calls = 0;
    const call = async () => {
      calls += 1;
      if (calls === 2) throw timeout;
      return { ok: true as const, result: { done: false, remaining: 4, issuesCreated: ['A-1', 'A-2'] } };
    };
    expect(await untilDone(call)).toEqual({ ok: false, thrown: timeout, sofar: { done: false, remaining: 4, issuesCreated: ['A-1', 'A-2'] } });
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
    expect(reply).toEqual({
      ok: false,
      error: 'Stopped with 6 items left: three calls in a row made no progress. Click the button again to retry.',
      sofar: { done: false, remaining: 6 },
    });
    expect(step.calls()).toBe(5);
  });
});

describe('failureText', () => {
  const summarise = (x: { issuesCreated: string[] }) => `Created ${x.issuesCreated.length} issues.`;

  it('asks for approval when the call threw because the user has not consented', () => {
    expect(failureText({ ok: false, thrown: new Error('Authentication Required') }, summarise)).toBe('Approve the access request if one appeared, then click the button again.');
  });

  it('shows a returned error as it is, even when it mentions authentication', () => {
    expect(failureText({ ok: false, error: 'Jira search failed: Authentication required' }, summarise)).toBe('Jira search failed: Authentication required');
  });

  it('reports a thrown timeout as a failure to resume, with the progress kept', () => {
    const text = failureText({ ok: false, thrown: new Error('Function timed out'), sofar: { issuesCreated: ['A-1', 'A-2'] } }, summarise);
    expect(text).toBe('The request failed or timed out: Function timed out. Click the button again to carry on. Done before it stopped: Created 2 issues.');
  });

  it('shows a returned error with the progress kept', () => {
    expect(failureText({ ok: false, error: 'Jira create issue failed: 400', sofar: { issuesCreated: ['A-1'] } }, summarise)).toBe(
      'Jira create issue failed: 400 Done before it stopped: Created 1 issues.',
    );
  });

  it('shows the error alone when nothing was done yet', () => {
    expect(failureText({ ok: false, error: 'Jira create issue failed: 400' }, summarise)).toBe('Jira create issue failed: 400');
  });
});
