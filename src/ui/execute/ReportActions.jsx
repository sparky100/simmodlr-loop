import ReportButton from '../shared/ReportButton.jsx';

// The Report button on the Run tab and in Run History.
//
// It is the same Report button as on Interview and Design, opened on the
// run being looked at: the run report is ticked, and the causal picture and
// the model documentation can be ticked to make the full documentation
// pack. The run report is built from the run's own snapshot, so it states
// what that run did, not what the model is today; the model documentation
// part is the model as it is now.
//
// Nothing to report on until there is a result.

export default function ReportActions({ model, run }) {
  if (!run?.results) return null;
  return <ReportButton page="run" model={model} run={run} />;
}
