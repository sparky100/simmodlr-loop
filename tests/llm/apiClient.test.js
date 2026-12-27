import { describe, test, expect, vi, beforeEach } from 'vitest';

vi.mock('../../src/db/supabase.js', () => ({
  supabase: {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: { access_token: 'test-token' } } }),
    },
  },
}));

import { callLLM, getLlmProxyStatus, streamNarrative, callModelBuilder, SIGN_IN_REQUIRED, AI_LIMIT_MESSAGE, AI_UNAVAILABLE_MESSAGE, proxyErrorMessage } from '../../src/llm/apiClient.js';
import { supabase } from '../../src/db/supabase.js';

function jsonResponse(body, ok = true, status = 200) {
  return { ok, status, json: () => Promise.resolve(body), text: () => Promise.resolve(JSON.stringify(body)) };
}

describe('callLLM', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  test('POSTs a request matching the modern llm-proxy contract, not the old {prompt, max_tokens} shape', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ content: [{ type: 'text', text: 'hello back' }] }));
    global.fetch = fetchMock;

    await callLLM('describe this model', 700);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, opts] = fetchMock.mock.calls[0];
    expect(url).toContain('/functions/v1/llm-proxy');
    expect(opts.method).toBe('POST');
    expect(opts.headers.Authorization).toBe('Bearer test-token');

    const body = JSON.parse(opts.body);
    expect(body.messages).toEqual([{ role: 'user', content: 'describe this model' }]);
    expect(body.maxTokens).toBe(700);
    expect(body.stream).toBe(false);
    expect(body.responseFormat).toBe('text');
    expect(body.kind).toBe('narrative');
    // The old broken shape must not be sent.
    expect(body.prompt).toBeUndefined();
    expect(body.max_tokens).toBeUndefined();
  });

  test('parses a non-streaming Anthropic Messages-shaped response', async () => {
    global.fetch = vi.fn().mockResolvedValue(jsonResponse({
      content: [{ type: 'text', text: 'part one ' }, { type: 'text', text: 'part two' }],
    }));
    const text = await callLLM('hi', 100);
    expect(text).toBe('part one part two');
  });

  test('falls back to a flat {text} response shape', async () => {
    global.fetch = vi.fn().mockResolvedValue(jsonResponse({ text: 'flat shape' }));
    expect(await callLLM('hi', 100)).toBe('flat shape');
  });

  test('falls back to a flat {completion} response shape', async () => {
    global.fetch = vi.fn().mockResolvedValue(jsonResponse({ completion: 'legacy completion shape' }));
    expect(await callLLM('hi', 100)).toBe('legacy completion shape');
  });

  test('throws with the proxy status and error text on a non-ok response', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false, status: 400, text: () => Promise.resolve('At least one LLM message is required'),
    });
    await expect(callLLM('hi', 100)).rejects.toThrow('LLM proxy returned 400: At least one LLM message is required');
  });
});

describe('friendly proxy errors', () => {
  beforeEach(() => { vi.clearAllMocks(); });
  const fail = (status, body) => { global.fetch = vi.fn().mockResolvedValue({ ok: false, status, text: () => Promise.resolve(body) }); };

  test('429 reads as a usage limit, not a status code', async () => {
    fail(429, 'Rate limit exceeded');
    await expect(callLLM('hi', 100)).rejects.toThrow(AI_LIMIT_MESSAGE);
  });
  test('uses the proxy\'s own plain-English message when it sends one', async () => {
    fail(429, JSON.stringify({ message: 'Daily AI allowance used. Resets at 00:00 UTC.' }));
    await expect(callLLM('hi', 100)).rejects.toThrow('Daily AI allowance used. Resets at 00:00 UTC.');
  });
  test('503 and 402 read as the AI being unavailable', async () => {
    fail(503, 'upstream');
    await expect(callLLM('hi', 100)).rejects.toThrow(AI_UNAVAILABLE_MESSAGE);
    fail(402, '');
    await expect(callLLM('hi', 100)).rejects.toThrow(AI_UNAVAILABLE_MESSAGE);
  });
  test('proxyErrorMessage keeps the technical form for other statuses', () => {
    expect(proxyErrorMessage(400, 'bad')).toBe('LLM proxy returned 400: bad');
    expect(proxyErrorMessage(500)).toBe('LLM proxy returned 500');
  });
});

describe('getLlmProxyStatus', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  test('GETs the proxy diagnostic endpoint and returns its JSON', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ provider: 'anthropic', hasApiKey: true }));
    global.fetch = fetchMock;
    const status = await getLlmProxyStatus();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, opts] = fetchMock.mock.calls[0];
    expect(url).toContain('/functions/v1/llm-proxy');
    expect(opts.method).toBe('GET');
    expect(status.hasApiKey).toBe(true);
  });
});

// 3B (CR-19): SSE events split across network chunks used to be silently
// dropped — consumeSseChunk was called per chunk with no carry-over
// buffer, so a `data:` line or JSON payload cut mid-chunk failed
// JSON.parse and its token vanished from the streamed answer.
describe('streamNarrative — SSE chunk-boundary handling (CR-19)', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  function streamingResponse(chunks) {
    const encoder = new TextEncoder();
    let i = 0;
    return {
      ok: true, status: 200,
      body: {
        getReader: () => ({
          read: async () => (i < chunks.length ? { done: false, value: encoder.encode(chunks[i++]) } : { done: true }),
        }),
      },
    };
  }

  async function collectTokens(chunks) {
    global.fetch = vi.fn().mockResolvedValue(streamingResponse(chunks));
    const tokens = [];
    let completed = false;
    await streamNarrative({ messages: [{ role: 'user', content: 'q' }] }, {
      onToken: t2 => tokens.push(t2),
      onComplete: () => { completed = true; },
      onError: e => { throw e; },
    });
    expect(completed).toBe(true);
    return tokens.join('');
  }

  test('a JSON payload split mid-string across two chunks is not dropped', async () => {
    const text = await collectTokens([
      'data: {"delta":{"text":"Hello wo',
      'rld"}}\n\ndata: [DONE]\n\n',
    ]);
    expect(text).toBe('Hello world');
  });

  test('an event split exactly at its \\n\\n separator still parses', async () => {
    const text = await collectTokens([
      'data: {"delta":{"text":"one "}}\n',
      '\ndata: {"delta":{"text":"two"}}\n\n',
    ]);
    expect(text).toBe('one two');
  });

  test('a complete single-chunk stream behaves exactly as before', async () => {
    const text = await collectTokens([
      'data: {"delta":{"text":"alpha "}}\n\ndata: {"delta":{"text":"beta"}}\n\ndata: [DONE]\n\n',
    ]);
    expect(text).toBe('alpha beta');
  });

  test('a trailing event with no final blank line is flushed at stream end', async () => {
    const text = await collectTokens([
      'data: {"delta":{"text":"tail"}}',
    ]);
    expect(text).toBe('tail');
  });
});

describe('callModelBuilder', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  test('streams a model_builder request with a 16K budget and returns the whole text', async () => {
    const encoder = new TextEncoder();
    const chunks = ['data: {"delta":{"type":"thinking_delta","thinking":"hmm"}}\n\n', 'data: {"delta":{"text":"{\\"name\\":"}}\n\n', 'data: {"delta":{"text":" \\"x\\"}"}}\n\n'];
    let i = 0;
    global.fetch = vi.fn().mockResolvedValue({
      ok: true, status: 200,
      body: { getReader: () => ({ read: async () => (i < chunks.length ? { done: false, value: encoder.encode(chunks[i++]) } : { done: true }) }) },
    });
    const text = await callModelBuilder('build me a model');
    expect(text).toBe('{"name": "x"}'); // thinking deltas are not part of the answer
    const body = JSON.parse(global.fetch.mock.calls[0][1].body);
    expect(body).toMatchObject({ kind: 'model_builder', maxTokens: 16000, stream: true });
  });

  test('rejects when the proxy returns an error', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 503, text: () => Promise.resolve('not configured') });
    await expect(callModelBuilder('x')).rejects.toThrow(/503/);
  });
});

// CR-27: with no session the header went out as "Bearer undefined" and the
// person got a raw 401. Now nothing is sent, and the message says what to do.
describe('callLLM without a session', () => {
  test('sends nothing and says to sign in', async () => {
    supabase.auth.getSession.mockResolvedValueOnce({ data: { session: null } });
    const fetchSpy = vi.fn();
    global.fetch = fetchSpy;
    await expect(callLLM('hello')).rejects.toThrow(SIGN_IN_REQUIRED);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('streamNarrative — errors and truncation inside the stream', () => {
  function stream(text) {
    const encoder = new TextEncoder();
    let sent = false;
    return {
      ok: true, status: 200,
      body: { getReader: () => ({ read: async () => (sent ? { done: true } : (sent = true, { done: false, value: encoder.encode(text) })) }) },
    };
  }

  test('an error event mid-stream is reported through onError, not onComplete', async () => {
    global.fetch = vi.fn().mockResolvedValue(stream(
      'data: {"delta":{"text":"Partial"}}\n\nevent: error\ndata: {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}\n\n',
    ));
    const onComplete = vi.fn(); const onError = vi.fn();
    await streamNarrative({ messages: [{ role: 'user', content: 'q' }] }, { onToken: () => {}, onComplete, onError });
    expect(onComplete).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0][0].message).toMatch(/Overloaded/);
  });

  test('a max_tokens stop is flagged as truncated', async () => {
    global.fetch = vi.fn().mockResolvedValue(stream(
      'data: {"delta":{"text":"Cut"}}\n\ndata: {"type":"message_delta","delta":{"stop_reason":"max_tokens"}}\n\n',
    ));
    const onComplete = vi.fn();
    await streamNarrative({ messages: [{ role: 'user', content: 'q' }] }, { onToken: () => {}, onComplete, onError: e => { throw e; } });
    expect(onComplete).toHaveBeenCalledWith({ truncated: true });
  });

  test('callModelBuilder rejects with a clear message when the reply was cut off', async () => {
    global.fetch = vi.fn().mockResolvedValue(stream(
      'data: {"delta":{"text":"{\\"a\\":"}}\n\ndata: {"type":"message_delta","delta":{"stop_reason":"max_tokens"}}\n\n',
    ));
    await expect(callModelBuilder('x')).rejects.toThrow(/cut off/);
  });
});
