import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Prompt } from '@forge/llm';

const mocks = vi.hoisted(() => ({ prompts: [] as unknown[] }));

vi.mock('@forge/llm', () => ({
  chat: async (prompt: unknown) => {
    mocks.prompts.push(prompt);
    return { choices: [{ finish_reason: 'end_turn', message: { role: 'assistant', content: '{"from":"forge"}' } }] };
  },
}));

const { DEFAULT_MODEL, ForgeLlm } = await import('./llm');

type ChatReply = { choices: { finish_reason: string; message: { role: 'assistant'; content: string | { type: 'text'; text: string }[] } }[] };

function fakeChat(reply: ChatReply | Error) {
  const prompts: Prompt[] = [];
  const chat = async (prompt: Prompt) => {
    prompts.push(prompt);
    if (reply instanceof Error) throw reply;
    return reply;
  };
  return { chat, prompts };
}

const answer = (content: string | { type: 'text'; text: string }[], finish_reason = 'end_turn'): ChatReply => ({
  choices: [{ finish_reason, message: { role: 'assistant', content } }],
});

beforeEach(() => {
  mocks.prompts = [];
});

describe('ForgeLlm.completeJson', () => {
  it('sends the system and user prompt to the chosen model without sampling parameters', async () => {
    const { chat, prompts } = fakeChat(answer('{"hypotheses":[]}'));
    const llm = new ForgeLlm(chat, 'claude-sonnet-5-5');
    expect(await llm.completeJson({ system: 'S', prompt: 'P' })).toBe('{"hypotheses":[]}');
    expect(llm.model).toBe('claude-sonnet-5-5');
    expect(prompts).toEqual([
      {
        model: 'claude-sonnet-5-5',
        messages: [
          { role: 'system', content: 'S' },
          { role: 'user', content: 'P' },
        ],
        max_completion_tokens: 1500,
      },
    ]);
  });

  it('joins text parts when the content is an array', async () => {
    const { chat } = fakeChat(answer([{ type: 'text', text: '{"a":' }, { type: 'text', text: '1}' }]));
    expect(await new ForgeLlm(chat).completeJson({ system: 'S', prompt: 'P' })).toBe('{"a":1}');
  });

  it('throws when the response has no text', async () => {
    await expect(new ForgeLlm(fakeChat({ choices: [] }).chat).completeJson({ system: 'S', prompt: 'P' })).rejects.toThrow('LLM returned no text');
    await expect(new ForgeLlm(fakeChat(answer('  ')).chat).completeJson({ system: 'S', prompt: 'P' })).rejects.toThrow('LLM returned no text');
  });

  it('throws when the reply was cut off at the token limit', async () => {
    const { chat } = fakeChat(answer('{"hypotheses":[{"te', 'max_tokens'));
    await expect(new ForgeLlm(chat).completeJson({ system: 'S', prompt: 'P' })).rejects.toThrow('LLM reply was truncated (max_tokens)');
  });

  it('passes a Forge LLM error through to the caller', async () => {
    const { chat } = fakeChat(new Error('quota exceeded'));
    await expect(new ForgeLlm(chat).completeJson({ system: 'S', prompt: 'P' })).rejects.toThrow('quota exceeded');
  });

  it('uses the @forge/llm chat function and the default model when none is given', async () => {
    const llm = new ForgeLlm();
    expect(await llm.completeJson({ system: 'S', prompt: 'P' })).toBe('{"from":"forge"}');
    expect(llm.model).toBe(DEFAULT_MODEL);
    expect(DEFAULT_MODEL).toBe('claude-haiku-5-5');
    expect(mocks.prompts).toMatchObject([{ model: 'claude-haiku-5-5' }]);
  });
});

describe('ForgeLlm.rerank', () => {
  it('returns the id and reason items the model gave, skipping malformed ones', async () => {
    const { chat, prompts } = fakeChat(answer('[{"id":"INC-2","reason":"same cache"},{"id":7},{"id":"INC-1","reason":"same service"}]'));
    const items = await new ForgeLlm(chat).rerank({ query: 'cache flush', candidates: [{ id: 'INC-1', text: 'a' }, { id: 'INC-2', text: 'b' }] });
    expect(items).toEqual([
      { id: 'INC-2', reason: 'same cache' },
      { id: 'INC-1', reason: 'same service' },
    ]);
    const user = (prompts[0]!.messages[1]!.content as string);
    expect(user).toContain('cache flush');
    expect(user).toContain('[INC-1]\na');
    expect(user).toContain('[INC-2]\nb');
  });

  it('throws when the reply is not a JSON array', async () => {
    await expect(new ForgeLlm(fakeChat(answer('{"id":"INC-1"}')).chat).rerank({ query: 'q', candidates: [] })).rejects.toThrow('rerank reply is not a JSON array');
    await expect(new ForgeLlm(fakeChat(answer('INC-1 first')).chat).rerank({ query: 'q', candidates: [] })).rejects.toThrow(/invalid JSON/);
  });
});
