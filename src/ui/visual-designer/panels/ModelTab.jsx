import { refreshArrowPolarities } from '../../shared/equationCausalLinks.js';
import { useMemo, useRef, useState, useEffect } from 'react';
import { validateModel } from '../../../engine/validator.js';
import ModelHealthPanel, { summariseHealth } from './ModelHealthPanel.jsx';
import EvidenceCoveragePanel, { hasCoverageItems, unbackedCount } from './EvidenceCoveragePanel.jsx';
import ReadabilitySection from './ReadabilitySection.jsx';
import AIProvenanceSection from './AIProvenanceSection.jsx';
import LayoutHubsSection from './LayoutHubsSection.jsx';
import { readabilityFindings } from '../../../engine/formulaShape.js';
import { aiProvenanceSummary, markProvenanceReviewed } from '../../../engine/provenance.js';
import CollapsibleSection from './CollapsibleSection.jsx';
import LinksSection from './LinksSection.jsx';
import LoopsSection from './LoopsSection.jsx';
import RelationshipFocus from '../RelationshipFocus.jsx';
import FormsEditor from '../../editors/FormsEditor.jsx';
import t from '../../shared/tokens.js';
import { useTheme } from '../../shared/ThemeContext.jsx';
import { legacyGhosts } from '../ghosts.js';

// The Model tab's body — RightPanel.jsx's "model-level diagnostics" side of
// the unified right panel. Health and Coverage always show, as stacked
// collapsible sections; Links and Loops are inserted ABOVE Health, but only
// while `showCausalLinks` is on (Step 4, design-panel-consolidation sprint)
// — gated by the overlay itself, not by canvas view, so the panel's data
// stays in lockstep with whether the arrows they describe are even visible
// on canvas (see CLAUDE.md's Active Sprint Notes: "gated by view" was
// corrected to "gated by the overlay"). Each is just a thin wrapper around
// content that used to be its own floating overlay — no pill, no
// independent open state of its own kind — the containing RightPanel is the
// single scroll container for all of them.
// The former "Patterns" (archetype hints) and "Leverage points" sections are
// gone: both restated loops/coverage/health under borrowed names and read as
// noise (ADR-018's October 2026 amendment). Their panel components were deleted
// with them. The engines remain — leveragePoints.js still feeds the AI's
// grounding, and archetypes.js waits on a one-line caption in the loop
// inspector. Read that amendment before remounting anything here.
// `focusHealth` (Step 5) is a one-shot signal (a changing counter, not a
// boolean — see ModelDetail.jsx's own comment on why) from the model-
// health banner's "review in Model panel" link: forces Health open and
// scrolls it into view. Every other section here keeps its plain
// uncontrolled CollapsibleSection default.
export default function ModelTab({
  model, onChange, onSelect, onReveal,
  showCausalLinks, allLoops = [], causalLinks = [], variables = [],
  onHoverLoop, onSelectLoop, selectedLoopId, nameOf, onDeleteLink,
  focusHealth,
  focusProvenance = 0,
  onAskAboutModel,
  validation,
  fixedConflicts = [],
  subModelConflicts = [],
  onSwitchToForms,
  onShowInExplorer = null,
  onAddGhost = null,
  hiddenIds = null,
  onToggleHidden = null,
}) {
  const { C: d } = useTheme();
  const [focus, setFocus] = useState(null);
  const panelRef = useRef(null);
  function explore(id, kind, section) {
    const scroll = [];
    for (let element = panelRef.current; element; element = element.parentElement) {
      scroll.push([element, element.scrollTop, element.scrollLeft]);
    }
    setFocus({ id, kind, section, trigger: document.activeElement, scroll });
  }
  function returnToPanel() {
    setFocus(null);
    for (const [element, top, left] of focus.scroll) {
      element.scrollTop = top;
      element.scrollLeft = left;
    }
  }

  // ModelDetail.jsx already validates the model (its own validationResult,
  // also used by the warnings banner), and VisualDesigner forwards it here.
  // Reusing it avoids a second full validateModel pass — the 50-300ms cost
  // that made opening Design slow on large models. The useMemo fallback
  // keeps ModelTab usable on its own (a caller that omits the prop), and
  // is skipped whenever the prop is supplied.
  const resolvedValidation = useMemo(
    () => validation || validateModel(model),
    [validation, model],
  );
  const { errors, warningCount } = summariseHealth(resolvedValidation);
  const healthWarningCount = warningCount + legacyGhosts(model).length + fixedConflicts.length + subModelConflicts.length;

  // Health is the one section that needs to be forced open + scrolled to
  // on demand (the model-health banner's "review in Model panel" link,
  // Step 5) — lifted out of CollapsibleSection's own uncontrolled default
  // for just this section; every other section here stays uncontrolled.
  const [healthOpen, setHealthOpen] = useState(true);
  const healthRef = useRef(null);
  useEffect(() => {
    if (!focusHealth) return;
    setHealthOpen(true);
    healthRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, [focusHealth]);

  // Readability has its own section, so Health does not print its findings a
  // second time. The Health row is a pointer: it keeps the count (Health's
  // badge stays the total) and opening it scrolls to the section, which is
  // where a finding can actually be acted on (select, Copy the block).
  const [readabilityOpen, setReadabilityOpen] = useState(false);
  const readabilityRef = useRef(null);
  function openReadability() {
    setReadabilityOpen(true);
    readabilityRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }

  const hasCoverage = hasCoverageItems(model, false);
  const unbacked = hasCoverage ? unbackedCount(model, false) : 0;
  // Computed once here and handed to the section: a selection re-render must
  // not re-parse every formula in the model.
  const readability = useMemo(() => readabilityFindings(model), [model]);
  const provenanceSummary = useMemo(() => aiProvenanceSummary(model), [model]);
  // Uncontrolled when the panel is opened normally; the header chip's
  // one-shot token forces this section open and scrolls it into view.
  const [provenanceOpen, setProvenanceOpen] = useState(() => aiProvenanceSummary(model).unreviewed > 0);
  const provenanceRef = useRef(null);
  useEffect(() => {
    if (!focusProvenance) return;
    setProvenanceOpen(true);
    const frame = requestAnimationFrame(() => {
      provenanceRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusProvenance]);
  const subModels = model.subModels || [];
  const subModelMembers = useMemo(() => {
    const members = new Map();
    for (const variable of [model.stocks, model.flows, model.auxiliaries, model.constants, model.tableFunctions].flatMap(list => list || [])) {
      const id = variable.subModelId ?? variable.sectorId;
      if (!members.has(id)) members.set(id, []);
      members.get(id).push(variable);
    }
    return members;
  }, [model]);

  const emptyStyle = { fontSize: t.fontSize.sm, color: d.textMuted, padding: `${t.space.xs} 0` };

  return (
    <div ref={panelRef}>
      {showCausalLinks && causalLinks.length > 0 && (
        <CollapsibleSection title="Links" defaultOpen={false} badge={{ text: String(causalLinks.length), tone: 'muted' }}>
          <LinksSection model={model} causalLinks={causalLinks} variables={variables} onDeleteLink={onDeleteLink}
            // A link's endpoints are found on the canvas (selected and centred);
            // the link itself keeps plain selection, which opens its editor.
            onSelect={(id, kind) => (kind !== 'causalLink' && onReveal ? onReveal(id, kind) : onSelect?.(id, kind))} />
        </CollapsibleSection>
      )}
      {showCausalLinks && (
        <CollapsibleSection title="Loops" defaultOpen={false}>
          <LoopsSection allLoops={allLoops} model={model} onChange={onChange} nameOf={nameOf} onHoverLoop={onHoverLoop} onSelectLoop={onSelectLoop} selectedLoopId={selectedLoopId} />
        </CollapsibleSection>
      )}
      <CollapsibleSection
        title="Health" sectionRef={healthRef}
        open={healthOpen} onOpenChange={setHealthOpen}
        badge={{ text: String(healthWarningCount), tone: errors.length > 0 ? 'danger' : healthWarningCount > 0 ? 'warning' : 'muted' }}
      >
        <ModelHealthPanel onOpenReadability={openReadability}
          onRefreshPolarities={onChange ? () => onChange({ ...model, causalLinks: refreshArrowPolarities(model) }) : undefined}
          onConfirmSigns={onChange ? ids => { const set = new Set(ids); onChange({ ...model, causalLinks: (model.causalLinks || []).map(l => set.has(l.id) ? { ...l, polaritySource: 'manual' } : l) }); } : undefined} validation={resolvedValidation} model={model} fixedConflicts={fixedConflicts} subModelConflicts={subModelConflicts}
          onSelect={(id, kind) => {
            // Evidence and assumption records aren't canvas elements, so they
            // open on their own card in Define rather than in Focus.
            if ((kind === 'evidence' || kind === 'assumption') && onSwitchToForms) onSwitchToForms(id);
            else explore(id, kind, 'Health');
          }}
          // Layout findings (overlaps, legacy ghosts) are about where things
          // sit, so they go to the canvas (selected and centred). Equation,
          // unit and structure warnings open the dependency view below.
          onLocate={onReveal} />
      </CollapsibleSection>

      <CollapsibleSection
        title="Coverage"
        defaultOpen={false}
        badge={{ text: String(unbacked), tone: unbacked > 0 ? 'danger' : 'muted' }}
      >
        {hasCoverage
          ? <EvidenceCoveragePanel model={model} includeLoops={false} onSelect={(id, kind) => explore(id, kind, 'Coverage')} onLocate={onReveal} />
          : <div style={emptyStyle}>Nothing to back yet — add stocks, flows, or causal links first.</div>}
      </CollapsibleSection>

      {provenanceSummary.total > 0 && (
        <CollapsibleSection
          title="AI provenance"
          sectionRef={provenanceRef}
          open={provenanceOpen}
          onOpenChange={setProvenanceOpen}
          badge={{
            text: String(provenanceSummary.needsReview),
            tone: provenanceSummary.needsReview > 0 ? 'warning' : 'muted',
          }}
        >
          <AIProvenanceSection
            model={model}
            onExplore={(id, kind) => explore(id, kind, 'AI provenance')}
            onOpenCausalLinks={onSwitchToForms ? id => onSwitchToForms(id) : undefined}
            onMarkReviewed={onChange ? item => onChange(markProvenanceReviewed(model, item.collection, item.id)) : undefined}
          />
        </CollapsibleSection>
      )}

      <CollapsibleSection
        title="Readability"
        sectionRef={readabilityRef}
        open={readabilityOpen} onOpenChange={setReadabilityOpen}
        badge={{
          text: String(readability.findings.length),
          tone: readability.findings.length > 0 ? 'warning' : 'muted',
        }}
      >
        <ReadabilitySection report={readability} onSelect={(id, kind) => explore(id, kind, 'Readability')} onLocate={onReveal} />
      </CollapsibleSection>

      <LayoutHubsSection
        model={model}
        onExplore={(id, kind) => explore(id, kind, 'Layout hubs')}
        onAddGhost={onAddGhost}
        onToggleHidden={onToggleHidden}
        hiddenIds={hiddenIds}
      />

      {subModels.length > 0 && (
        <CollapsibleSection title="Sub-models" defaultOpen={false} badge={{ text: String(subModels.length), tone: 'muted' }}>
          <div style={emptyStyle}>
            {`${subModels.length} sub-model${subModels.length === 1 ? '' : 's'}. Explore one in Focus.`}
          </div>
          {subModels.map(sm => {
            const members = subModelMembers.get(sm.id) || [];
            const ports = members.filter(variable => variable.port).length;
            return (
            <div key={sm.id} style={{ padding: `${t.space.sm} 0`, borderTop: `1px solid ${d.border}`, fontSize: t.fontSize.xs }}>
              <strong>{sm.name}</strong>
              <div>{members.length} {members.length === 1 ? 'member' : 'members'}</div>
              <div>{sm.interface === 'declared' ? `Declared interface · ${ports} ${ports === 1 ? 'port' : 'ports'}` : 'Open — grouping only'}</div>
              <button type="button" aria-label={`Explore ${sm.name} sub-model`} onClick={() => explore(sm.id, 'subModel', 'Sub-models')}
                style={{ marginTop: t.space.xs, padding: '6px 10px', cursor: 'pointer', color: d.accent, background: 'none', border: `1px solid ${d.border}`, borderRadius: t.radius.sm }}>Explore sub-model</button>
            </div>
          ); })}
        </CollapsibleSection>
      )}
      {focus && <RelationshipFocus model={model} onChange={onChange}
        linkId={focus.kind === 'causalLink' ? focus.id : undefined}
        subModelId={focus.kind === 'subModel' ? focus.id : undefined}
        variableId={focus.kind !== 'causalLink' && focus.kind !== 'subModel' ? focus.id : undefined}
        variableKind={focus.kind} returnFocus={focus.trigger} onClose={returnToPanel}
        returnLabel={`Return to ${focus.section}`}
        onShowOnCanvas={onReveal ? (id, kind) => { setFocus(null); onReveal(id, kind); } : undefined}
        onShowInExplorer={onShowInExplorer ? (id, kind) => { setFocus(null); onShowInExplorer(id, kind); } : undefined}
        renderFormulaEditor={(id, formula) => <FormsEditor model={model} onChange={onChange} focusVariableId={id} focusFormula={formula} />} />}
    </div>
  );
}
