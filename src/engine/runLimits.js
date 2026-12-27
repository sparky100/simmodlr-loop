// The most steps one run may take. A run of two million steps takes about a
// second; far beyond this the tab runs out of memory with an unhelpful
// "Invalid array length". The Loop MCP server has its own, lower limit.
export const MAX_RUN_STEPS = 5_000_000;

export function runStepCount(startTime, stopTime, dt) {
  return Math.round((Number(stopTime) - Number(startTime)) / Number(dt));
}

// Plain-English reason a run is too long, or null.
export function tooManyStepsMessage(startTime, stopTime, dt) {
  const steps = runStepCount(startTime, stopTime, dt);
  if (!Number.isFinite(steps) || steps <= MAX_RUN_STEPS) return null;
  return `This run would take ${steps.toLocaleString('en-US')} steps (from ${startTime} to ${stopTime} in steps of ${dt}), more than the ${MAX_RUN_STEPS.toLocaleString('en-US')} Loop allows. Use a bigger step (DT) or a shorter run.`;
}
