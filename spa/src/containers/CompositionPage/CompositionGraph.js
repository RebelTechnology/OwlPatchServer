import React from 'react';
import PropTypes from 'prop-types';
import { CONTROLS, controlOf } from '../../lib/composition';

// The composition as a simplified signal graph, in SVG: audio runs left to right through the boxes, controls run
// top to bottom into their parameters. The frame's audio inputs are on its left edge, its outputs on its right
// edge and its hardware controls along its top edge. The layout is computed from the document (no measuring), so
// it is the same on every page and in a test.

const PAD = 12;
const CONTROL_W = 46;
const CONTROL_H = 22;
const CONTROL_GAP = 14;
const CONTROL_Y = PAD + 6;
const BUS_Y = CONTROL_Y + CONTROL_H + 14;
const BUS_STEP = 9;
const SLOT_W = 58;
const BOX_MIN_W = 128;
const BOX_GAP = 64;
const EDGE = 54;
const PORT_Y = 58;
const PORT_STEP = 16;
const LABEL_MAX = 9;

const short = (text) => (text.length > LABEL_MAX ? text.slice(0, LABEL_MAX - 1) + '…' : text);

/** Where everything is drawn: the boxes, their ports, the controls and the buses of the used controls. */
export function layout(doc) {
  const used = CONTROLS.filter((c) => doc.assignments.some((a) => a.control === c.id));
  const top = BUS_Y + used.length * BUS_STEP + 14;
  let x = PAD + EDGE;
  const boxes = doc.chain.map((box) => {
    const width = Math.max(BOX_MIN_W, box.parameters.length * SLOT_W + 12);
    const channels = Math.max(box.inputs, box.outputs);
    const placed = {
      box, x, y: top, width, height: PORT_Y + channels * PORT_STEP + 10,
      params: box.parameters.map((p, i) => ({ name: p.name, x: x + 6 + SLOT_W * (i + 0.5) + (width - 12 - box.parameters.length * SLOT_W) / 2, y: top })),
    };
    x += width + BOX_GAP;
    return placed;
  });
  const first = boxes[0];
  const last = boxes[boxes.length - 1];
  const inputs = first ? first.box.inputs : 2;
  const outputs = last ? last.box.outputs : 2;
  const height = Math.max(...boxes.map((b) => b.height), PORT_Y + 2 * PORT_STEP + 10);
  const frameW = Math.max(boxes.length ? x - BOX_GAP + EDGE : 2 * EDGE + 220, PAD * 2 + CONTROLS.length * (CONTROL_W + CONTROL_GAP) - CONTROL_GAP + EDGE);
  const controls = CONTROLS.map((c, i) => ({ ...c, x: PAD + EDGE + i * (CONTROL_W + CONTROL_GAP), y: CONTROL_Y, bus: used.findIndex((u) => u.id === c.id) }));
  return { boxes, controls, inputs, outputs, frame: { x: PAD, y: PAD, width: frameW - PAD, height: top + height + 6 - PAD }, width: frameW + PAD, height: top + height + 6 + PAD, top };
}

const portY = (placed, channel) => placed.y + PORT_Y + channel * PORT_STEP;

/**
 * The graph. `selected`: the control a click on a parameter assigns. `onControl(id)`, `onParameter(box, name)`:
 * clicks on a control and on a parameter port.
 */
export default function CompositionGraph({ doc, selected, onControl, onParameter }) {
  const lay = layout(doc);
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

  const controlLines = [];
  doc.assignments.forEach((a) => {
    const c = lay.controls.find((k) => k.id === a.control);
    a.targets.forEach((t) => {
      const b = lay.boxes.find((p) => p.box.id === t.box);
      const p = b && b.params.find((q) => q.name === t.parameter);
      if (!p) return;
      const cx = c.x + CONTROL_W / 2;
      const by = BUS_Y + c.bus * BUS_STEP;
      controlLines.push({ key: `${a.control}:${t.box}:${t.parameter}`, d: `M${cx} ${c.y + CONTROL_H} V${by} H${p.x} V${p.y}`, control: a.control });
    });
  });

  return (
    <svg id="composition-graph" className="composition-graph" role="group" aria-label="Composition graph"
      viewBox={`0 0 ${lay.width} ${lay.height}`} width={lay.width} height={lay.height}>
      <rect className="composition-frame" {...lay.frame} rx="6" />
      {lay.controls.map((c) => (
        <g key={c.id} className={'composition-control' + (c.bus >= 0 ? ' used' : '') + (selected === c.id ? ' selected' : '')}
          data-control={c.id} role="button" tabIndex={0} aria-pressed={selected === c.id} aria-label={`Control ${c.id}`}
          onClick={() => onControl(c.id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onControl(c.id); } }}>
          <title>{c.name}</title>
          <rect x={c.x} y={c.y} width={CONTROL_W} height={CONTROL_H} rx="4" />
          <text x={c.x + CONTROL_W / 2} y={c.y + CONTROL_H / 2 + 4} textAnchor="middle">{c.id}</text>
        </g>
      ))}
      {wires.map(([key, x1, y1, x2, y2]) => <line key={key} className="composition-audio" x1={x1} y1={y1} x2={x2} y2={y2} />)}
      {controlLines.map((l) => <path key={l.key} className="composition-control-line" data-control={l.control} d={l.d} />)}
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
          <text className="composition-box-name" x={b.x + b.width / 2} y={b.y + 38} textAnchor="middle">{short(b.box.id)}</text>
          <text className="composition-box-language" x={b.x + b.width / 2} y={b.y + 50} textAnchor="middle">{b.box.language}</text>
          {b.params.map((p) => {
            const driver = controlOf(doc, b.box.id, p.name);
            return (
              <g key={p.name} className={'composition-param' + (driver ? ' driven' : '')} data-box={b.box.id} data-param={p.name}
                role="button" tabIndex={0} aria-label={`${b.box.id} ${p.name}${driver ? `, control ${driver}` : ''}`}
                onClick={() => onParameter(b.box.id, p.name)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onParameter(b.box.id, p.name); } }}>
                <title>{`${p.name}${driver ? ` (control ${driver})` : ''}`}</title>
                <rect className="composition-hit" x={p.x - SLOT_W / 2 + 2} y={p.y - 8} width={SLOT_W - 4} height="26" />
                <circle cx={p.x} cy={p.y} r="5" />
                <text x={p.x} y={p.y + 16} textAnchor="middle">{short(p.name)}</text>
              </g>
            );
          })}
          {Array.from({ length: b.box.inputs }, (_, c) => <circle key={`i${c}`} className="composition-audio-port" cx={b.x} cy={portY(b, c)} r="3.5" />)}
          {Array.from({ length: b.box.outputs }, (_, c) => <circle key={`o${c}`} className="composition-audio-port" cx={b.x + b.width} cy={portY(b, c)} r="3.5" />)}
        </g>
      ))}
      {!lay.boxes.length && <text className="composition-empty" x={lay.frame.x + lay.frame.width / 2} y={lay.top + 40} textAnchor="middle">Add an fx from the library to start the chain.</text>}
    </svg>
  );
}

CompositionGraph.propTypes = {
  doc: PropTypes.object.isRequired,
  selected: PropTypes.string,
  onControl: PropTypes.func.isRequired,
  onParameter: PropTypes.func.isRequired,
};
