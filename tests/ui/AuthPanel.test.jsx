import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { render, screen } from '@testing-library/react';

vi.mock('../../src/db/supabase.js', () => ({ supabase: { auth: {} } }));

import AuthPanel, { describeIncomingLink } from '../../src/ui/auth/AuthPanel.jsx';
import { ThemeProvider } from '../../src/ui/shared/ThemeContext.jsx';

describe('describeIncomingLink', () => {
  it('recognises an import link', () => {
    expect(describeIncomingLink({ hash: '#import?z=abc' })).toEqual({ kind: 'import' });
  });
  it('recognises a project link and points at the public simulator path', () => {
    expect(describeIncomingLink({ pathname: '/project/abc' })).toEqual({ kind: 'model', publicPath: '/s/abc' });
  });
  it('falls back to the stored model id', () => {
    expect(describeIncomingLink({ storedModelId: 'abc' })).toEqual({ kind: 'model', publicPath: '/s/abc' });
  });
  it('returns null for a plain visit', () => {
    expect(describeIncomingLink({})).toBeNull();
  });
});

describe('AuthPanel', () => {
  it('explains why an account is needed, cost, storage and next steps', () => {
    render(<ThemeProvider><AuthPanel onAuth={() => {}} /></ThemeProvider>);
    expect(screen.getByText(/why an account\?/i)).toBeTruthy();
    expect(screen.getByText(/what does it cost\?/i)).toBeTruthy();
    expect(screen.getByText(/what is stored, and who can see it\?/i)).toBeTruthy();
    expect(screen.queryByTestId('auth-incoming')).toBeNull();
  });
});
