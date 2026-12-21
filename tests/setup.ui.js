// Shared jsdom environment for every test in the `ui` project.
//
// Before this file existed, dozens of test files each defined their own
// ResizeObserver / matchMedia / scrollIntoView stubs and cleared
// localStorage after every test. Centralising the boilerplate keeps tests
// focused on behaviour and means a new jsdom gap only has to be fixed once.
//
// Tests that need different behaviour (e.g. a phone viewport where
// matchMedia matches, or a spy on scrollIntoView) still override these
// per file and restore them in afterEach as before.
import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

if (typeof window !== 'undefined' && typeof window.matchMedia === 'undefined') {
  window.matchMedia = query => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent() { return false; },
  });
}

if (typeof Element !== 'undefined' && typeof Element.prototype.scrollIntoView !== 'function') {
  Element.prototype.scrollIntoView = function scrollIntoView() {};
}

// jsdom in this environment has no native PointerEvent constructor - without
// one, fireEvent.pointerDown/Move/Up fall back to a plain Event with no
// clientX. PointerEvent is a MouseEvent subtype and only clientX/clientY are
// needed; a MouseEvent-based stand-in is sufficient.
if (typeof window !== 'undefined' && typeof window.PointerEvent === 'undefined') {
  window.PointerEvent = window.MouseEvent;
}

afterEach(() => {
  cleanup();
  // Do NOT clear localStorage/sessionStorage here: several files seed view
  // preferences once in beforeAll and rely on them for every test in the
  // file (clearing here silently wiped them after the first test). Files
  // that need a clean store clear it in their own beforeEach/afterEach.
});
