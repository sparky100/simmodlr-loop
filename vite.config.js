import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { execSync } from 'node:child_process'
import { visualizer } from 'rollup-plugin-visualizer'

// Baked into the client bundle at build time so the About dialog can show
// exactly which deploy is running — the app has no other way to tell you
// that, and "is this the latest version?" has come up more than once when
// checking a bug report against production. Falls back gracefully if the
// build environment doesn't have git (e.g. a source tarball deploy).
function getBuildSha() {
  try {
    return execSync('git rev-parse --short HEAD').toString().trim();
  } catch {
    return 'unknown';
  }
}

export default defineConfig({
  // `npm run analyze` writes dist/stats.html and dist/stats.json: which files
  // make up each downloaded chunk. Off in normal builds.
  plugins: [
    react(),
    ...(process.env.ANALYZE
      ? [visualizer({ filename: 'dist/stats.html', template: 'treemap', gzipSize: true }),
         visualizer({ filename: 'dist/stats.json', template: 'raw-data', gzipSize: true })]
      : []),
  ],
  server: {
    port: 5173,
  },
  define: {
    __BUILD_SHA__: JSON.stringify(getBuildSha()),
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
})
