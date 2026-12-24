import { describe, test, expect, vi } from 'vitest';
import { spokenText, joinDictation, speechInputSupported, speechOutputSupported, listen, micErrorMessage } from '../../src/ui/interview-designer/speech.js';

describe('Interview voice helpers', () => {
  test('reads the restatement and question, not the rationale or markdown', () => {
    const msg = { role: 'assistant', restatement: 'So **stock** builds up.', question: 'What drains it?', rationale: 'To close the loop', content: 'x' };
    expect(spokenText(msg)).toBe('So stock builds up. What drains it?');
  });
  test('says nothing for system notes', () => {
    expect(spokenText({ role: 'assistant', system: true, content: 'Something went wrong' })).toBe('');
  });
  test('adds dictation after what was already typed', () => {
    expect(joinDictation('Sales rise', 'and then fall')).toBe('Sales rise and then fall');
    expect(joinDictation('', ' hello ')).toBe('hello');
    expect(joinDictation('typed', '')).toBe('typed');
  });
  test('detects support', () => {
    expect(speechInputSupported({})).toBe(false);
    expect(speechInputSupported({ webkitSpeechRecognition: function R() {} })).toBe(true);
    expect(speechOutputSupported({})).toBe(false);
    expect(speechOutputSupported({ speechSynthesis: {}, SpeechSynthesisUtterance: function U() {} })).toBe(true);
  });
  test('listen reports the words heard and the end', () => {
    let instance;
    function Rec() { instance = this; this.start = vi.fn(); this.stop = vi.fn(); }
    const onText = vi.fn(); const onEnd = vi.fn();
    listen({ onText, onEnd }, { webkitSpeechRecognition: Rec, navigator: { language: 'en-GB' } });
    expect(instance.start).toHaveBeenCalled();
    instance.onresult({ results: [[{ transcript: 'price goes up ' }], [{ transcript: 'demand falls' }]] });
    expect(onText).toHaveBeenCalledWith('price goes up demand falls');
    instance.onend();
    expect(onEnd).toHaveBeenCalled();
  });
  test('microphone errors are explained plainly', () => {
    expect(micErrorMessage('not-allowed')).toMatch(/blocked/);
    expect(micErrorMessage('aborted')).toBe('');
  });
});

describe('listening feedback', () => {
  test('reports how far it got and gives up with a message when no words arrive', () => {
    vi.useFakeTimers();
    let instance;
    function Rec() { instance = this; this.start = vi.fn(); this.stop = vi.fn(); this.abort = vi.fn(() => this.onend()); }
    const stages = []; const errors = []; const onEnd = vi.fn();
    listen({ onStage: s => stages.push(s), onError: e => errors.push(e), onEnd, waitMs: 5000 }, { webkitSpeechRecognition: Rec, navigator: {} });
    instance.onaudiostart();
    expect(stages).toEqual(['starting', 'hearing']);
    vi.advanceTimersByTime(5001);
    expect(errors).toContain('nothing-heard');
    expect(onEnd).toHaveBeenCalled();
    vi.useRealTimers();
  });
  test('words arriving cancel the wait', () => {
    vi.useFakeTimers();
    let instance;
    function Rec() { instance = this; this.start = vi.fn(); this.stop = vi.fn(); this.abort = vi.fn(); }
    const errors = [];
    listen({ onError: e => errors.push(e), waitMs: 5000 }, { webkitSpeechRecognition: Rec, navigator: {} });
    instance.onresult({ results: [[{ transcript: 'hello' }]] });
    vi.advanceTimersByTime(6000);
    expect(errors).toEqual([]);
    vi.useRealTimers();
  });
});
