import { useState, useRef } from 'react';
import DocumentMenu from './DocumentMenu.jsx';
import { safeFileStem } from '../../reports/reportDownload.js';
import { buildModelDocumentation, modelDocumentationMarkdown, modelDocumentationHtml } from '../../reports/modelDocumentation.js';
import { buildInterviewPictureReport, interviewPictureHtml, interviewPictureMarkdown } from '../../reports/interviewPictureReport.js';
import { buildRunReport, runReportHtml, runReportMarkdown } from '../../reports/reportGenerator.js';
import { documentationPackHtml, documentationPackMarkdown, pictureHasContent } from '../../reports/documentationPack.js';
import { getInterviewSessions, getInterviewSession, getRuns, getRun } from '../../db/models.js';

// The one Report button, on Interview, Design and Run.
//
// It opens the same menu everywhere: Causal picture, Model documentation,
// Run report. The part for the page you are on is ticked, so one report is
// still one tap; tick more and the parts come as one documentation pack, in
// the order of the story (question, picture, model, results). A part with
// nothing behind it is greyed.
//
// Sources: the picture is the live Interview draft when the page has one
// (`pictureState`), else the latest saved Interview session of the model,
// so it is still there after the model is built. The run is the run being
// looked at (`run`), else the model's latest.

const PAGE_PART = { interview: 'picture', design: 'model', run: 'run' };
const LABEL = { picture: 'Causal picture', model: 'Model documentation', run: 'Run report' };
const STEM = { picture: 'interview-picture', model: 'documentation', run: 'report' };
const TITLE = { picture: 'Interview picture report', model: 'Model Documentation', run: 'Simulation Report' };

const hasStructure = m => ['stocks', 'flows', 'auxiliaries', 'constants'].some(k => (m?.[k] || []).length > 0);

export default function ReportButton({ model, page = 'design', pictureState = null, run = null, compact = false }) {
  const own = PAGE_PART[page] || 'model';
  const [picked, setPicked] = useState({ picture: false, model: false, run: false, [own]: true });
  const [found, setFound] = useState({ picture: null, run: null }); // null = not looked yet
  const loaded = useRef({ picture: null, run: null });
  const looked = useRef(false);

  const liveRun = run?.results ? run : null;
  const livePicture = pictureState && pictureHasContent(pictureState) ? pictureState : null;

  async function look() {
    if (looked.current) return;
    looked.current = true;
    if (!livePicture && model?.id) {
      try {
        const { data: sessions } = await getInterviewSessions(model.id);
        if (sessions?.[0]) {
          const { data: full } = await getInterviewSession(sessions[0].id);
          if (full?.extracted_state && pictureHasContent(full.extracted_state)) loaded.current.picture = full.extracted_state;
        }
      } catch { /* no picture */ }
    }
    if (!liveRun && model?.id) {
      try {
        const { data: runs } = await getRuns(model.id, { limit: 1 });
        if (runs?.[0]) {
          const { data: latest } = await getRun(runs[0].id);
          if (latest?.results) loaded.current.run = latest;
        }
      } catch { /* no run */ }
    }
    setFound({ picture: !!(livePicture || loaded.current.picture), run: !!(liveRun || loaded.current.run) });
  }

  const title = model?.name || 'Model';
  const dateStr = () => new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const exists = key => (key === 'picture' ? (livePicture ? true : found.picture) : key === 'run' ? (liveRun ? true : found.run) : hasStructure(model));
  const missing = key => exists(key) === false;
  const use = key => picked[key] && !missing(key);
  const chosen = () => ['picture', 'model', 'run'].filter(use);

  async function buildParts() {
    await look();
    const parts = [];
    const pictureSource = livePicture || loaded.current.picture;
    if (use('picture') && pictureSource) {
      const r = buildInterviewPictureReport(pictureSource, { title, dateStr: dateStr() });
      parts.push({ key: 'picture', html: interviewPictureHtml(r), markdown: interviewPictureMarkdown(r) });
    }
    if (use('model')) {
      const doc = buildModelDocumentation(model);
      parts.push({ key: 'model', html: modelDocumentationHtml(doc), markdown: modelDocumentationMarkdown(doc) });
    }
    const runSource = liveRun || loaded.current.run;
    if (use('run') && runSource) {
      const report = await buildRunReport(runSource.model_snapshot || model, runSource.results, runSource.experiment_config || {}, {
        runId: runSource.id, runLabel: runSource.run_label || 'Untitled run', engineVersion: runSource.engine_version, seed: runSource.base_seed,
        prnAlgorithm: runSource.prng_algorithm || 'mulberry32', runTimestamp: runSource.run_at,
        narrativeText: runSource.narrative_text, modelDescriptionText: runSource.model_description_text,
      });
      parts.push({ key: 'run', html: runReportHtml(report), markdown: runReportMarkdown(report) });
    }
    return parts;
  }

  // One part is that report on its own; more than one is the pack.
  async function buildHtml() {
    const parts = await buildParts();
    if (parts.length === 1) return parts[0].html;
    return documentationPackHtml({ title, dateStr: dateStr(), parts });
  }
  async function buildMarkdown() {
    const parts = await buildParts();
    if (parts.length === 1) return parts[0].markdown;
    return documentationPackMarkdown({ title, dateStr: dateStr(), parts });
  }

  const keys = chosen();
  const single = keys.length === 1 ? keys[0] : null;
  const option = (key, note) => ({
    key, label: LABEL[key], checked: picked[key], disabled: missing(key),
    note: missing(key) ? note : undefined, onChange: v => setPicked(p => ({ ...p, [key]: v })),
  });
  const options = [
    option('picture', 'no Interview picture saved'),
    option('model', 'nothing in the model yet'),
    option('run', 'no run yet'),
  ];

  return (
    <DocumentMenu
      label="Report"
      compact={compact}
      onOpen={look}
      options={options}
      title="Make a report. Tick the parts you want: the causal picture, the model documentation and a run report. One part is that report on its own; more come together as one documentation pack."
      documentTitle={single ? `${title} — ${TITLE[single]}` : `${title} — Documentation pack`}
      fileStem={`${safeFileStem(model?.name)}-${single ? STEM[single] : 'pack'}`}
      buildHtml={buildHtml}
      buildMarkdown={buildMarkdown}
    />
  );
}
