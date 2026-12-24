import { describe, test, expect } from 'vitest';
import { extractJson } from '../../src/llm/extractJson.js';
import { parseModelJson } from '../../src/ui/ai-designer/describeHelpers.js';
import { parseTurnJson } from '../../src/ui/interview-designer/interviewHelpers.js';

describe('extractJson', () => {
  test('reads a bare object, a fenced one, and one with a sentence before it', () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 });
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('Here you go:\n{"a":1}')).toEqual({ a: 1 });
  });

  test('braces in the prose around the JSON do not break it', () => {
    expect(extractJson('Sure {as asked}. {"a":1}')).toEqual({ a: 1 });
    expect(extractJson('{"a":1}\n\nNote: wrap names in {braces} if you export.')).toEqual({ a: 1 });
    expect(extractJson('```json\n{"a":{"b":[1,2]}}\n```\nUse {x} and {y}.')).toEqual({ a: { b: [1, 2] } });
  });

  test('braces and quotes inside strings are not counted', () => {
    expect(extractJson('{"eq":"IF_THEN_ELSE(a > 0, \\"}\\", \\"{\\")","n":2} trailing }')).toEqual({ eq: 'IF_THEN_ELSE(a > 0, "}", "{")', n: 2 });
  });

  test('reads arrays when asked to', () => {
    expect(extractJson('Ideas: ["a","b"] hope that helps [sic]', { open: '[' })).toEqual(['a', 'b']);
  });

  test('a reply cut off mid-JSON, or with no JSON, is a SyntaxError so callers retry', () => {
    expect(() => extractJson('{"stocks":[{"name":"A"')).toThrow(SyntaxError);
    expect(() => extractJson('I could not do that.')).toThrow(SyntaxError);
    expect(() => extractJson('')).toThrow(SyntaxError);
    expect(() => extractJson(undefined)).toThrow(SyntaxError);
  });

  test('Describe and Interview use it', () => {
    const reply = 'Model below {for you}:\n```json\n{"stocks":[{"id":"s1","name":"A"}]}\n```\nIf {unsure} ask.';
    expect(parseModelJson(reply)).toEqual({ stocks: [{ id: 's1', name: 'A' }] });
    expect(parseTurnJson('Sure {ok}. {"question":"Why?"}')).toEqual({ question: 'Why?' });
  });
});
