import { describe, test, expect } from 'vitest';
import { LLM_CONTRACT_VERSION, LLM_TASKS, LLM_RESPONSE_FORMATS, buildLlmRequest } from '../../src/llm/contracts.js';

describe('buildLlmRequest', () => {
  test('produces the exact shape the deployed llm-proxy contract expects', () => {
    const req = buildLlmRequest({
      kind: LLM_TASKS.NARRATIVE,
      messages: [{ role: 'user', content: 'hello' }],
      maxTokens: 450,
      stream: false,
      responseFormat: LLM_RESPONSE_FORMATS.TEXT,
    });
    expect(req).toEqual({
      version: LLM_CONTRACT_VERSION,
      app: 'loop',
      kind: 'narrative',
      messages: [{ role: 'user', content: 'hello' }],
      maxTokens: 450,
      stream: false,
      responseFormat: 'text',
    });
  });

  test('defaults kind/stream/responseFormat/maxTokens when omitted', () => {
    const req = buildLlmRequest({ messages: [{ role: 'user', content: 'hi' }] });
    expect(req.kind).toBe('narrative');
    expect(req.stream).toBe(true);
    expect(req.responseFormat).toBe('text');
    expect(req.maxTokens).toBe(450);
  });

  test('falls back to narrative for an unrecognized kind rather than passing it through', () => {
    const req = buildLlmRequest({ kind: 'not_a_real_task', messages: [{ role: 'user', content: 'hi' }] });
    expect(req.kind).toBe('narrative');
  });

  test('falls back to text for an unrecognized responseFormat', () => {
    const req = buildLlmRequest({ messages: [{ role: 'user', content: 'hi' }], responseFormat: 'yaml' });
    expect(req.responseFormat).toBe('text');
  });

  test('clamps maxTokens into [1, 16000]', () => {
    // maxTokens: 0 is falsy, so `Number(maxTokens) || 450` falls back to the
    // 450 default rather than clamping to 1 -- matches DES Studio's own
    // buildLlmRequest exactly, documented here rather than "fixed" since
    // this file exists specifically to match that deployed contract.
    expect(buildLlmRequest({ messages: [{ role: 'user', content: 'hi' }], maxTokens: 0 }).maxTokens).toBe(450);
    expect(buildLlmRequest({ messages: [{ role: 'user', content: 'hi' }], maxTokens: -50 }).maxTokens).toBe(1);
    expect(buildLlmRequest({ messages: [{ role: 'user', content: 'hi' }], maxTokens: 999999 }).maxTokens).toBe(16000);
    expect(buildLlmRequest({ messages: [{ role: 'user', content: 'hi' }], maxTokens: 'not a number' }).maxTokens).toBe(450);
  });

  test('normalizes message roles and drops blank-content messages', () => {
    const req = buildLlmRequest({
      messages: [
        { role: 'system', content: 'be terse' },
        { role: 'assistant-confirm', content: 'ok' },
        { role: 'weird-role', content: 'treated as user' },
        { role: 'user', content: '   ' },
        {},
      ],
    });
    expect(req.messages).toEqual([
      { role: 'system', content: 'be terse' },
      { role: 'assistant', content: 'ok' },
      { role: 'user', content: 'treated as user' },
    ]);
  });

  test('never leaks a provider or model field into the request', () => {
    const req = buildLlmRequest({ messages: [{ role: 'user', content: 'hi' }] });
    expect(req.provider).toBeUndefined();
    expect(req.model).toBeUndefined();
  });
});

describe('buildLlmRequest feature tag', () => {
  const messages = [{ role: 'user', content: 'hi' }];
  test('keeps a known feature id and drops an unknown one', () => {
    expect(buildLlmRequest({ messages, feature: 'help' }).feature).toBe('help');
    expect(buildLlmRequest({ messages, feature: 'nope' })).not.toHaveProperty('feature');
    expect(buildLlmRequest({ messages })).not.toHaveProperty('feature');
  });
});
