// Single source of truth for the app/engine version string recorded on
// every sd_runs row (engine_version) and shown in the UI (About/Feedback).
// Previously hardcoded identically in three separate places
// (ExecutePanel.jsx, FeedbackModal.jsx, AboutModal.jsx) — centralized here
// so a bump only ever needs to happen once.
export const ENGINE_VERSION = typeof import.meta !== 'undefined' && import.meta.env
  ? (import.meta.env.VITE_ENGINE_VERSION || '0.7.1')
  : '0.7.1';
