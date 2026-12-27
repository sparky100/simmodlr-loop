import React, { Suspense } from 'react';

// Loads a screen's code the first time it is shown, so a visitor to a
// published model (or someone who never opens Design) does not download it.
// After a new deploy the old file names are gone; a failed load shows a plain
// "reload" message instead of a blank screen.
class ChunkErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { failed: false }; }
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return React.createElement('div', { style: { padding: 24, textAlign: 'center', fontFamily: 'inherit' } },
      'This part of Loop could not be loaded, probably because a new version was released. ',
      React.createElement('button', { type: 'button', onClick: () => window.location.reload() }, 'Reload'),
    );
  }
}

export function lazyScreen(importer, label = 'Loading…') {
  const Inner = React.lazy(importer);
  function LazyScreen(props) {
    return React.createElement(ChunkErrorBoundary, null,
      React.createElement(Suspense, { fallback: React.createElement('div', { style: { padding: 24, textAlign: 'center', opacity: 0.7 } }, label) },
        React.createElement(Inner, props)));
  }
  return LazyScreen;
}
