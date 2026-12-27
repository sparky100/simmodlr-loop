import { describe, test, expect } from 'vitest';
import { buildLlmRequest } from '../../src/llm/contracts.js';
import { STRATEGIES } from '../../src/llm/interview/controller.js';
import { emptyExtractedState } from '../../src/llm/interview/strategyInterface.js';
import { transcriptToChat } from '../../src/llm/interview/turnMessages.js';

const state = (transcript, extra = {}) => ({ transcript, extractedState: emptyExtractedState(), recentDeltaSizes: [], ...extra });

describe('Interview turn as cacheable messages', () => {
  test('every strategy: system first, fixed instructions only there, state and answer in the last user message', () => {
    for (const s of Object.values(STRATEGIES)) {
      const { messages, cache } = s.buildTurnMessages(state([]), 'Sales are falling.');
      expect(cache).toBe('prefix');
      expect(messages[0].role).toBe('system');
      expect(messages[0].content).toContain('RESPONSE FORMAT');
      expect(messages[0].content).not.toContain('Extracted so far:');
      const last = messages[messages.length - 1];
      expect(last.role).toBe('user');
      expect(last.content).toContain('Extracted so far:');
      expect(last.content).toContain('User: Sales are falling.');
      expect(last.content).not.toContain('RESPONSE FORMAT');
    }
  });

  test('the system message is identical from turn to turn, so it can be cached', () => {
    const s = STRATEGIES[Object.keys(STRATEGIES)[0]];
    const t1 = [{ role: 'assistant', content: 'What worries you?' }, { role: 'user', content: 'Sales.' }, { role: 'assistant', content: 'Since when?' }];
    const a = s.buildTurnMessages(state([]), 'hi').messages;
    const b = s.buildTurnMessages(state(t1, { extractedState: { ...emptyExtractedState(), purpose: 'x' } }), 'two years').messages;
    expect(b[0].content).toBe(a[0].content);
    // the earlier messages are an unchanged prefix of the next turn's
    const t2 = [...t1, { role: 'user', content: 'two years' }, { role: 'assistant', content: 'Why?' }];
    const c = s.buildTurnMessages(state(t2), 'because').messages;
    expect(c.slice(0, b.length - 1)).toEqual(b.slice(0, b.length - 1));
  });

  test('roles alternate, start with the user, and app error notices are left out', () => {
    const chat = transcriptToChat([
      { role: 'assistant', content: 'Q1' }, { role: 'user', content: 'A1' },
      { role: 'assistant', content: 'Something went wrong', system: true },
      { role: 'user', content: 'A1 again' }, { role: 'assistant', content: 'Q2' },
    ]);
    expect(chat.map(m => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
    expect(chat[2].content).toBe('A1\n\nA1 again');
  });

  test('the cache hint is sent only when asked for', () => {
    const m = [{ role: 'user', content: 'x' }];
    expect(buildLlmRequest({ messages: m })).not.toHaveProperty('cache');
    expect(buildLlmRequest({ messages: m, cache: 'prefix' }).cache).toBe('prefix');
    expect(buildLlmRequest({ messages: m, cache: 'bogus' })).not.toHaveProperty('cache');
  });
});
