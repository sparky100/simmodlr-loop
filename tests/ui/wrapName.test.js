import { describe, test, expect } from 'vitest';
import { wrapName } from '../../src/ui/interview-designer/DraftMapPreview.jsx';

describe('wrapName', () => {
  test('keeps short names on one line and wraps long ones to two at a space', () => {
    expect(wrapName('Staff')).toEqual(['Staff']);
    expect(wrapName('Number of homes waiting')).toEqual(['Number of homes', 'waiting']);
  });
  test('never returns more than two lines', () => {
    expect(wrapName('a very long name that goes on and on and on and on and on').length).toBe(2);
  });
});
