import React, { useLayoutEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { CONTROLS, controlOf } from '../../lib/composition';
import { PALETTE, cablePath, plug } from '../../rack/patching';

// The composition as a simplified signal graph, in SVG: audio runs left to right through the boxes, controls are
// patched to their parameters with cables between jacks, drawn as the Rack draws them (its palette, curve and
// plugs). The frame's audio inputs are on its left edge, its outputs on its right edge and the hardware controls
// along its top. The boxes keep their places in the chain; their widths are set by the width the graph is given,
// so the frame fits it and follows it. The layout is computed from the document and that width (no measuring of
// the drawing), so it is the same on every page and in a test.

const PAD = 12;
const CONTROL_H = 22;
const CONTROL_MAX_W = 46;
const CONTROL_Y = PAD + 6;
const CONTROL_JACK_Y = CONTROL_Y + CONTROL_H + 12;
const BOX_Y = CONTROL_JACK_Y + 62;
const PORT_Y = 58;
const PORT_STEP = 16;
const MIN_WIDTH = 280;
const DEFAULT_WIDTH = 720;
// the Rack's jacks and plugs are drawn in millimetres; one millimetre here is this many pixels
const MM = 2.2;
const JACK_R = 3.1 * MM;
const DRAG_PX = 4;

const shortTo = (text, max) => (text.length > max ? text.slice(0, Math.max(1, max - 1)) + '…' : text);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * Where everything is drawn for a graph `width` pixels wide: the controls along the top with their jacks, the boxes
 * side by side (each as wide as the chain leaves room for) with a jack for each parameter, and the frame round them.
 */
export function layout(doc, width = DEFAULT_WIDTH) {
  const w = Math.max(MIN_WIDTH, Math.floor(width));
  const edge = w < 520 ? 34 : 54;
  const x0 = PAD + edge;
  const x1 = w - PAD - edge;
  const n = doc.chain.length;
  const gap = n > 1 ? clamp((x1 - x0) * 0.06, 16, 64) : 0;
  const boxW = n ? (x1 - x0 - (n - 1) * gap) / n : 0;
  const channels = (b) => Math.max(b.inputs, b.outputs);
  const height = Math.max(...doc.chain.map((b) => PORT_Y + channels(b) * PORT_STEP + 10), PORT_Y + 2 * PORT_STEP + 10);
  const boxes = doc.chain.map((box, i) => {
    const x = x0 + i * (boxW + gap);
    const slot = (boxW - 12) / Math.max(1, box.parameters.length);
    return {
      box, x, y: BOX_Y, width: boxW, height: PORT_Y + channels(box) * PORT_STEP + 10, slot,
      params: box.parameters.map((p, k) => ({ name: p.name, x: x + 6 + slot * (k + 0.5), y: BOX_Y })),
    };
  });
  const cell = (x1 - x0) / CONTROLS.length;
  const controlW = Math.min(CONTROL_MAX_W, Math.max(14, cell - 6));
  const controls = CONTROLS.map((c, i) => ({
    ...c, x: x0 + cell * (i + 0.5) - controlW / 2, y: CONTROL_Y, width: controlW, jackX: x0 + cell * (i + 0.5), jackY: CONTROL_JACK_Y,
  }));
  const first = boxes[0];
  const last = boxes[boxes.length - 1];
  return {
    boxes, controls, width: w, height: BOX_Y + height + 6 + PAD, top: BOX_Y,
    inputs: first ? first.box.inputs : 2, outputs: last ? last.box.outputs : 2,
    frame: { x: PAD, y: PAD, width: w - 2 * PAD, height: BOX_Y + height + 6 - PAD },
  };
}

const portY = (placed, channel) => placed.y + PORT_Y + channel * PORT_STEP;
const colourOf = (control) => PALETTE[Math.max(0, CONTROLS.findIndex((c) => c.id === control)) % PALETTE.length][0];

// a cable from the control's jack to the parameter's, hanging a little as the Rack's do
const wire = (a, b) => cablePath(a.x, a.y, b.x, b.y, Math.max(a.y, b.y) + 8);

/** What a point is on: { control } over a control, { box, parameter } over a parameter's slot, or null. */
export function targetAt(lay, x, y) {
  const c = lay.controls.find((k) => x >= k.x - 3 && x <= k.x + k.width + 3 && y >= k.y - 3 && y <= k.jackY + JACK_R + 3);
  if (c) return { control: c.id };
  for (const b of lay.boxes) {
    const p = b.params.find((q) => Math.abs(x - q.x) <= b.slot / 2 && y >= q.y - 12 && y <= q.y + 24);
    if (p) return { box: b.box.id, parameter: p.name };
  }
  return null;
}

// a Rack plug (patching.js), drawn into its group
function Plug({ x, y, colour }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${MM})`} ref={(el) => { if (el) { el.textContent = ''; plug(el, 0, 0, 'cv', colour); } }} />
  );
}
Plug.propTypes = { x: PropTypes.number.isRequired, y: PropTypes.number.isRequired, colour: PropTypes.string.isRequired };

// a Rack jack: the nut and its hole
function Jack({ x, y, out }) {
  return (
    <g className={'jack' + (out ? ' out' : '')} transform={`translate(${x} ${y}) scale(${MM})`}>
      <circle className="jack-nut" r="3.1" />
      <circle className="jack-hole" r="1.7" />
    </g>
  );
}
Jack.propTypes = { x: PropTypes.number.isRequired, y: PropTypes.number.isRequired, out: PropTypes.bool };

/**
 * The graph, as wide as its parent. `selected`: the control a click on a parameter patches. `onControl(id)`,
 * `onParameter(box, name)`: clicks on a control and on a parameter jack. `onPatch(control, box, parameter, from)`:
 * a cable dropped on a parameter (`from`: the parameter it came from, if it was moved). `onUnpatch(control, box,
 * parameter)`: a cable dropped on nothing. `onRepatch(control, box, parameter)`: a cable's control changed.
 */
export default function CompositionGraph({ doc, selected, onControl, onParameter, onPatch, onUnpatch, onRepatch }) {
  const fit = useRef(null);
  const svg = useRef(null);
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  const [drag, setDrag] = useState(null);
  const dragged = useRef(false);
  const lay = layout(doc, width);

  useLayoutEffect(() => {
    const measure = () => { if (fit.current && fit.current.clientWidth) setWidth(fit.current.clientWidth); };
    measure();
    window.addEventListener('resize', measure);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    if (observer && fit.current) observer.observe(fit.current);
    return () => { window.removeEventListener('resize', measure); if (observer) observer.disconnect(); };
  }, []);

  const point = (e) => {
    const r = svg.current.getBoundingClientRect();
    return { x: (e.clientX - r.left) * (lay.width / (r.width || lay.width)), y: (e.clientY - r.top) * (lay.width / (r.width || lay.width)) };
  };

  // the cable being dragged: from a control's jack (new, or moved from `from`), or from a parameter's jack
  const live = useRef(null);
  live.current = { lay, doc, onPatch, onUnpatch, onRepatch };
  const start = (e, begin) => {
    if (e.button !== undefined && e.button !== 0) return;
    // no text selection under the drag (its start would cancel the pointer)
    if (e.pointerType === 'mouse') e.preventDefault();
    const origin = point(e);
    dragged.current = false;
    const move = (m) => {
      const p = point(m);
      if (!dragged.current && Math.hypot(p.x - origin.x, p.y - origin.y) < DRAG_PX) return;
      dragged.current = true;
      setDrag({ ...begin, at: p, over: targetAt(live.current.lay, p.x, p.y) });
    };
    const end = (u) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      setDrag(null);
      if (!dragged.current || u.type === 'pointercancel') return;
      const { onPatch: patch, onUnpatch: unpatch, onRepatch: repatch } = live.current;
      const { x, y } = point(u);
      const to = targetAt(live.current.lay, x, y);
      const { control, from } = begin;
      if (control && to && to.parameter) patch(control, to.box, to.parameter, from);
      else if (!control && to && to.control) patch(to.control, from.box, from.parameter, null);
      else if (control && from && to && to.control && to.control !== control) repatch(to.control, from.box, from.parameter);
      else if (control && from && !to) unpatch(control, from.box, from.parameter);
      // the click that follows a drag's pointerup is not a click on what was under it
      setTimeout(() => { dragged.current = false; }, 0);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };

  const press = (action) => (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); action(); } };
  const click = (action) => () => { if (!dragged.current) action(); };

  const wires = [];
  const frameLeft = lay.frame.x;
  const frameRight = lay.frame.x + lay.frame.width;
  const first = lay.boxes[0];
  const last = lay.boxes[lay.boxes.length - 1];
  const frameY = (c) => lay.top + PORT_Y + c * PORT_STEP;
  if (first) {
    for (let c = 0; c < Math.min(lay.inputs, first.box.inputs); c++) wires.push([`in${c}`, frameLeft, frameY(c), first.x, portY(first, c)]);
  }
  lay.boxes.forEach((b, i) => {
    const next = lay.boxes[i + 1];
    if (!next) return;
    for (let c = 0; c < Math.min(b.box.outputs, next.box.inputs); c++) wires.push([`${b.box.id}>${c}`, b.x + b.width, portY(b, c), next.x, portY(next, c)]);
  });
  if (last) {
    for (let c = 0; c < Math.min(lay.outputs, last.box.outputs); c++) wires.push([`out${c}`, last.x + last.width, portY(last, c), frameRight, frameY(c)]);
  }

  const cables = [];
  doc.assignments.forEach((a) => {
    const c = lay.controls.find((k) => k.id === a.control);
    a.targets.forEach((t) => {
      const b = lay.boxes.find((q) => q.box.id === t.box);
      const p = b && b.params.find((q) => q.name === t.parameter);
      if (!p) return;
      const moving = drag && drag.from && drag.from.box === t.box && drag.from.parameter === t.parameter;
      if (moving) return;
      cables.push({ key: `${a.control}:${t.box}:${t.parameter}`, control: a.control, box: t.box, parameter: t.parameter, a: { x: c.jackX, y: c.jackY }, b: { x: p.x, y: p.y } });
    });
  });

  // the cable in the hand: from its fixed end to the jack under the pointer, else to the pointer
  let held = null;
  if (drag) {
    const control = drag.control && lay.controls.find((k) => k.id === drag.control);
    const param = drag.from && lay.boxes.find((q) => q.box.id === drag.from.box).params.find((q) => q.name === drag.from.parameter);
    const fixed = control ? { x: control.jackX, y: control.jackY } : { x: param.x, y: param.y };
    let end = drag.at;
    if (drag.over && drag.over.parameter && control) {
      const p = lay.boxes.find((q) => q.box.id === drag.over.box).params.find((q) => q.name === drag.over.parameter);
      end = { x: p.x, y: p.y };
    } else if (drag.over && drag.over.control && (!control || drag.from)) {
      const c = lay.controls.find((k) => k.id === drag.over.control);
      end = { x: c.jackX, y: c.jackY };
    }
    held = { a: fixed, b: end, colour: colourOf(drag.control || (drag.over && drag.over.control) || 'A') };
  }
  const lit = (g) => drag && drag.over && ((g.control && drag.over.control === g.control) || (g.box && drag.over.box === g.box && drag.over.parameter === g.parameter));

  return (
    <div className="composition-fit" ref={fit}>
      <svg id="composition-graph" ref={svg} className={'composition-graph' + (drag ? ' patching' : '')} role="group" aria-label="Composition graph"
        viewBox={`0 0 ${lay.width} ${lay.height}`}>
        <rect className="composition-frame" {...lay.frame} rx="6" />
        {lay.controls.map((c) => (
          <g key={c.id} className={'composition-control' + (doc.assignments.some((a) => a.control === c.id) ? ' used' : '') + (selected === c.id ? ' selected' : '') + (lit({ control: c.id }) ? ' lit' : '')}
            data-control={c.id} role="button" tabIndex={0} aria-pressed={selected === c.id} aria-label={`Control ${c.id}`}
            onClick={click(() => onControl(c.id))} onKeyDown={press(() => onControl(c.id))}>
            <title>{c.name}</title>
            <rect x={c.x} y={c.y} width={c.width} height={CONTROL_H} rx="4" />
            <text x={c.x + c.width / 2} y={c.y + CONTROL_H / 2 + 4} textAnchor="middle">{c.id}</text>
            <g className="composition-jack composition-control-jack" data-control={c.id} onPointerDown={(e) => start(e, { control: c.id, from: null })}>
              <rect className="composition-jack-hit" x={c.jackX - JACK_R - 4} y={c.jackY - JACK_R - 4} width={2 * JACK_R + 8} height={2 * JACK_R + 8} />
              <Jack x={c.jackX} y={c.jackY} out />
            </g>
          </g>
        ))}
        {wires.map(([key, x1, y1, x2, y2]) => <line key={key} className="composition-audio" x1={x1} y1={y1} x2={x2} y2={y2} />)}
        {Array.from({ length: lay.inputs }, (_, c) => (
          <g key={`in${c}`} className="composition-frame-port" data-port={`in${c}`}>
            <circle cx={frameLeft} cy={frameY(c)} r="4" />
            <text x={frameLeft + 8} y={frameY(c) - 5}>{lay.inputs > 1 ? `in ${c + 1}` : 'in'}</text>
          </g>
        ))}
        {Array.from({ length: lay.outputs }, (_, c) => (
          <g key={`out${c}`} className="composition-frame-port" data-port={`out${c}`}>
            <circle cx={frameRight} cy={frameY(c)} r="4" />
            <text x={frameRight - 8} y={frameY(c) - 5} textAnchor="end">{lay.outputs > 1 ? `out ${c + 1}` : 'out'}</text>
          </g>
        ))}
        {lay.boxes.map((b) => (
          <g key={b.box.id} className="composition-box" data-box={b.box.id}>
            <rect x={b.x} y={b.y} width={b.width} height={b.height} rx="4" />
            <text className="composition-box-name" x={b.x + b.width / 2} y={b.y + 38} textAnchor="middle">{shortTo(b.box.id, Math.floor(b.width / 7))}</text>
            <text className="composition-box-language" x={b.x + b.width / 2} y={b.y + 50} textAnchor="middle">{b.box.language}</text>
            {b.params.map((p) => {
              const driver = controlOf(doc, b.box.id, p.name);
              const from = driver ? { box: b.box.id, parameter: p.name } : null;
              return (
                <g key={p.name} className={'composition-param' + (driver ? ' driven' : '') + (lit({ box: b.box.id, parameter: p.name }) ? ' lit' : '')}
                  data-box={b.box.id} data-param={p.name}
                  role="button" tabIndex={0} aria-label={`${b.box.id} ${p.name}${driver ? `, control ${driver}` : ''}`}
                  onClick={click(() => onParameter(b.box.id, p.name))} onKeyDown={press(() => onParameter(b.box.id, p.name))}
                  onPointerDown={(e) => start(e, driver ? { control: driver, from } : { control: null, from: { box: b.box.id, parameter: p.name } })}>
                  <title>{`${p.name}${driver ? ` (control ${driver})` : ''}`}</title>
                  <rect className="composition-hit" x={p.x - b.slot / 2 + 1} y={p.y - 12} width={Math.max(8, b.slot - 2)} height="36" />
                  <Jack x={p.x} y={p.y} />
                  <text x={p.x} y={p.y + 20} textAnchor="middle">{shortTo(p.name, Math.max(3, Math.floor(b.slot / 6)))}</text>
                </g>
              );
            })}
            {Array.from({ length: b.box.inputs }, (_, c) => <circle key={`i${c}`} className="composition-audio-port" cx={b.x} cy={portY(b, c)} r="3.5" />)}
            {Array.from({ length: b.box.outputs }, (_, c) => <circle key={`o${c}`} className="composition-audio-port" cx={b.x + b.width} cy={portY(b, c)} r="3.5" />)}
          </g>
        ))}
        <g className="cable-layer">
          {cables.map((k) => {
            const d = wire(k.a, k.b);
            const colour = colourOf(k.control);
            return (
              <g key={k.key} className="cable cv composition-cable" data-control={k.control} data-box={k.box} data-param={k.parameter}>
                <path className="cable-edge" d={d} />
                <path className="cable-wire" d={d} stroke={colour} />
                <Plug x={k.a.x} y={k.a.y} colour={colour} />
                <Plug x={k.b.x} y={k.b.y} colour={colour} />
              </g>
            );
          })}
          {held && (
            <g className="cable cv dragging composition-held">
              <path className="cable-edge" d={wire(held.a, held.b)} />
              <path className="cable-wire" d={wire(held.a, held.b)} stroke={held.colour} />
              <Plug x={held.a.x} y={held.a.y} colour={held.colour} />
              <Plug x={held.b.x} y={held.b.y} colour={held.colour} />
            </g>
          )}
        </g>
        {!lay.boxes.length && <text className="composition-empty" x={lay.frame.x + lay.frame.width / 2} y={lay.top + 40} textAnchor="middle">Add an fx from the library to start the chain.</text>}
      </svg>
    </div>
  );
}

CompositionGraph.propTypes = {
  doc: PropTypes.object.isRequired,
  selected: PropTypes.string,
  onControl: PropTypes.func.isRequired,
  onParameter: PropTypes.func.isRequired,
  onPatch: PropTypes.func.isRequired,
  onUnpatch: PropTypes.func.isRequired,
  onRepatch: PropTypes.func.isRequired,
};
