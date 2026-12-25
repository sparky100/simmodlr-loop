import { useState, useRef } from 'react';
import DocumentMenu from '../../shared/DocumentMenu.jsx';
import { safeFileStem } from '../../../reports/reportDownload.js';
import { buildModelDocumentation, modelDocumentationMarkdown, modelDocumentationHtml } from '../../../reports/modelDocumentation.js';
import { buildInterviewPictureReport, interviewPictureHtml, interviewPictureMarkdown } from '../../../reports/interviewPictureReport.js';
import { buildRunReport, runReportHtml, runReportMarkdown } from '../../../reports/reportGenerator.js';
import { documentationPackHtml, documentationPackMarkdown, pictureHasContent } from '../../../reports/documentationPack.js';
import { getInterviewSessions, getInterviewSession, getRuns, getRun } from '../../../db/models.js';

// "Documentation pack": the whole story of a model in one document, in
// reading order: the causal picture (from the Interview, optional), the
// model, then what the latest run showed. Each part is the existing
// report, so wording stays in one place. The picture is the one saved
// with the model's Interview session, so it is still there after the
// model has been built.

export default function DocumentationPackButton({ model, compact = false }) {
  const [available, setAvailable] = useState({ picture: null, run: null }); // null = not looked yet
  const [picked, setPicked] = useState({ picture: true, model: true, run: true });
  const loaded = useRef({ picture: null, run: null });
  const checked = useRef(false);

  async function look() {
    if (checked.current || !model?.id) return;
    checked.current = true;
    try {
      const { data: sessions } = await getInterviewSessions(model.id);
      if (sessions?.[0]) {
        const { data: full } = await getInterviewSession(sessions[0].id);
        if (full?.extracted_state && pictureHasContent(full.extracted_state)) loaded.current.picture = full.extracted_state;
      }
    } catch { /* no picture */ }
    try {
      const { data: runs } = await getRuns(model.id, { limit: 1 });
      if (runs?.[0]) {
        const { data: run } = await getRun(runs[0].id);
        if (run?.results) loaded.current.run = run;
      }
    } catch { /* no run */ }
    setAvailable({ picture: !!loaded.current.picture, run: !!loaded.current.run });
  }

  const dateStr = () => new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const title = model?.name || 'Model';
  const off = key => (key === 'picture' ? available.picture === false : key === 'run' ? available.run === false : false);
  const use = key => picked[key] && !off(key);

  async function build() {
    await look();
    const parts = [];
    if (use('picture') && loaded.current.picture) {
      const r = buildInterviewPictureReport(loaded.current.picture, { title, dateStr: dateStr() });
      parts.push({ key: 'picture', html: interviewPictureHtml(r), markdown: interviewPictureMarkdown(r) });
    }
    if (use('model')) {
      const doc = buildModelDocumentation(model);
      parts.push({ key: 'model', html: modelDocumentationHtml(doc), markdown: modelDocumentationMarkdown(doc) });
    }
    if (use('run') && loaded.current.run) {
      const run = loaded.current.run;
      const report = await buildRunReport(run.model_snapshot || model, run.results, run.experiment_config || {}, {
        runId: run.id, runLabel: run.run_label || 'Untitled run', engineVersion: run.engine_version, seed: run.base_seed,
        prnAlgorithm: run.prng_algorithm || 'mulberry32', runTimestamp: run.run_at,
        narrativeText: run.narrative_text, modelDescriptionText: run.model_description_text,
      });
      parts.push({ key: 'run', html: runReportHtml(report), markdown: runReportMarkdown(report) });
    }
    return { title, dateStr: dateStr(), parts };
  }

  const options = [
    { key: 'picture', label: 'Causal picture', checked: picked.picture, disabled: available.picture === false,
      note: available.picture === false ? 'no Interview picture saved' : undefined, onChange: v => setPicked(p => ({ ...p, picture: v })) },
    { key: 'model', label: 'Model documentation', checked: picked.model, onChange: v => setPicked(p => ({ ...p, model: v })) },
    { key: 'run', label: 'Latest run report', checked: picked.run, disabled: available.run === false,
      note: available.run === false ? 'no run yet' : undefined, onChange: v => setPicked(p => ({ ...p, run: v })) },
  ];

  return (
    <DocumentMenu
      label="Pack"
      compact={compact}
      onOpen={look}
      options={options}
      title="The documentation pack — the whole story in one document: the causal picture, the model and the latest run. Choose what to include."
      documentTitle={`${title} — Documentation pack`}
      fileStem={`${safeFileStem(model?.name)}-pack`}
      buildHtml={async () => documentationPackHtml(await build())}
      buildMarkdown={async () => documentationPackMarkdown(await build())}
    />
  );
}
