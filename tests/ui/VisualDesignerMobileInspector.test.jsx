import { test, expect, beforeAll, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, within, waitFor } from '@testing-library/react';
import VisualDesigner from '../../src/ui/visual-designer/VisualDesigner.jsx';
afterEach(() => { cleanup(); localStorage.clear(); });
function viewport(width) {
 window.matchMedia = query => ({ matches: query.includes('max-width') && width <= Number(query.match(/max-width:\s*(\d+)/)?.[1]), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
}
const model = { id:'mobile-inspector-model', name:'Example', stocks:[{id:'s',name:'amount',initialEquation:'10'}],flows:[],auxiliaries:[],constants:[],tableFunctions:[],causalLinks:[],subModels:[],annotations:[],backingLinks:[],graph:{nodes:{s:{x:100,y:100}},edges:{}},experimentDefaults:{} };
for(const width of [360,390,430]) test(`model inspector opens without a selection and closes at ${width}px`,async()=>{
 viewport(width);render(<VisualDesigner model={model} onChange={vi.fn()} />);
 const open=screen.getByRole('button',{name:'Open model inspector'});
 expect(open.style.minHeight).toBe('44px');
 expect(screen.queryByRole('region',{name:'Mobile inspector'})).toBeNull();
 fireEvent.click(open);
 const panel=screen.getByRole('region',{name:'Mobile inspector'});
 expect(panel.style.left).toBe('0px');expect(panel.style.right).toBe('0px');expect(panel.style.overflow).toBe('hidden');
 expect(within(panel).getByRole('tab',{name:'Model'}).getAttribute('aria-selected')).toBe('true');
 expect(within(panel).getByRole('tabpanel',{name:'Model inspector'})).toBeTruthy();
 fireEvent.click(within(panel).getByRole('button',{name:'Close inspector'}));
 expect(screen.queryByRole('region',{name:'Mobile inspector'})).toBeNull();
 await waitFor(()=>expect(document.activeElement).toBe(open));
});
test('selecting a variable opens its inspector; Model remains available and Escape closes the sheet',()=>{
 viewport(390);render(<VisualDesigner model={model} onChange={vi.fn()} />);
 fireEvent.click(screen.getByTitle('Expand Variable Explorer'));
 fireEvent.click(screen.getByLabelText('Open amount details'));
 const panel=screen.getByRole('region',{name:'Mobile inspector'});
 expect(within(panel).getByRole('tab',{name:'Variable'}).getAttribute('aria-selected')).toBe('true');
 expect(within(panel).getByRole('tabpanel',{name:'Variable inspector'})).toBeTruthy();
 fireEvent.click(within(panel).getByRole('tab',{name:'Model'}));
 expect(within(panel).getByRole('tabpanel',{name:'Model inspector'})).toBeTruthy();
 fireEvent.keyDown(panel,{key:'Escape'});
 expect(screen.queryByRole('region',{name:'Mobile inspector'})).toBeNull();
});
test('the health entry point opens Model on mobile',()=>{
 viewport(390);const {rerender}=render(<VisualDesigner model={model} onChange={vi.fn()} focusHealth={0} />);
 rerender(<VisualDesigner model={model} onChange={vi.fn()} focusHealth={1} />);
 expect(screen.getByRole('region',{name:'Mobile inspector'})).toBeTruthy();
 expect(screen.getByRole('tab',{name:'Model'}).getAttribute('aria-selected')).toBe('true');
});
test('read-only and desktop views do not acquire a mobile entry point',()=>{
 viewport(390);const {unmount}=render(<VisualDesigner model={model} readOnly />);
 expect(screen.queryByRole('button',{name:'Open model inspector'})).toBeNull();unmount();
 viewport(1280);render(<VisualDesigner model={model} onChange={vi.fn()} />);
 expect(screen.queryByRole('button',{name:'Open model inspector'})).toBeNull();
 expect(screen.getByRole('button',{name:'Collapse panel'})).toBeTruthy();
});
