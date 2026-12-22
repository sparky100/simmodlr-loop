import { describe, test, expect } from 'vitest';
import { recordNameFromText, assumptionNameFromText } from '../../src/engine/recordName.js';

describe('recordNameFromText', () => {
  test('creates a readable name from assumption guess text', () => {
    expect(assumptionNameFromText('Population of 100,000 assumed')).toBe('Population of 100,000');
    expect(assumptionNameFromText('Contact rate 0.5 per day assumed')).toBe('Contact rate 0.5 per day');
    expect(assumptionNameFromText('10 initial infectious people assumed')).toBe('10 initial infectious people');
    expect(assumptionNameFromText('Closed population, no births or deaths')).toBe('Closed population, no births or deaths');
  });

  test('uses an explicit Name: detail phrase as the name', () => {
    expect(assumptionNameFromText('Contact rate: 0.5 per day assumed')).toBe('Contact rate');
    expect(recordNameFromText('Census counts: 2020 to 2025')).toBe('Census counts');
  });

  test('keeps a long sentence readable by truncating at a word boundary', () => {
    const name = assumptionNameFromText('Units added by the AI: pop: people; births: people/year; density: people');
    expect(name).toBe('Units added by the AI');
    const long = assumptionNameFromText('A very long assumption sentence that keeps going and going beyond the display limit for a card title without punctuation');
    expect(long.length).toBeLessThanOrEqual(65);
    expect(long.endsWith('…')).toBe(true);
  });

  test('falls back when there is no usable text', () => {
    expect(assumptionNameFromText('   ', 'Assumption 2')).toBe('Assumption 2');
    expect(recordNameFromText('', 'Record')).toBe('Record');
  });
});
