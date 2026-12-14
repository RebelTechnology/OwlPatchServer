import { describe, expect, it } from 'vitest';
import { addFx, assign, emptyDocument } from '../../lib/composition';
import { layout, targetAt } from './CompositionGraph';

const patch = (name, parameters = ['Gain', 'Tone', 'Mix']) => ({
  _id: 'a'.repeat(24), name, seoName: name, compilationType: 'cpp', inputs: 2, outputs: 2,
  parameters: parameters.map((n, id) => ({ id, name: n, io: 'input', type: 'float' })),
});
const doc = (...names) => names.reduce((d, n) => addFx(d, patch(n)), { ...emptyDocument(), name: 'x' });

describe('layout', () => {
  it.each([280, 360, 720, 1280, 1900])('keeps the frame, boxes and controls inside a %i px width', (width) => {
    const lay = layout(doc('One', 'Two', 'Three'), width);
    expect(lay.width).toBe(width);
    expect(lay.frame.x + lay.frame.width).toBeLessThanOrEqual(width);
    for (const b of lay.boxes) {
      expect(b.x).toBeGreaterThan(lay.frame.x);
      expect(b.x + b.width).toBeLessThan(lay.frame.x + lay.frame.width);
    }
    for (const c of lay.controls) {
      expect(c.x).toBeGreaterThan(lay.frame.x);
      expect(c.x + c.width).toBeLessThan(lay.frame.x + lay.frame.width);
    }
  });

  it('keeps the boxes in chain order, side by side, and widens them with the window', () => {
    const narrow = layout(doc('One', 'Two'), 400);
    const wide = layout(doc('One', 'Two'), 1600);
    for (const lay of [narrow, wide]) {
      expect(lay.boxes.map((b) => b.box.id)).toEqual(['One', 'Two']);
      expect(lay.boxes[0].x + lay.boxes[0].width).toBeLessThan(lay.boxes[1].x);
    }
    expect(wide.boxes[0].width).toBeGreaterThan(2 * narrow.boxes[0].width);
    expect(wide.boxes[0].y).toBe(narrow.boxes[0].y);
  });

  it('puts each parameter\'s jack inside its box, in order', () => {
    const lay = layout(doc('One'), 500);
    const [box] = lay.boxes;
    const xs = box.params.map((p) => p.x);
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
    for (const x of xs) expect(x > box.x && x < box.x + box.width).toBe(true);
  });

  it('draws an empty chain', () => {
    const lay = layout(emptyDocument(), 600);
    expect(lay.boxes).toEqual([]);
    expect(lay.controls).toHaveLength(8);
  });
});

describe('targetAt', () => {
  const lay = layout(assign(doc('One', 'Two'), 'A', 'One', 'Gain'), 900);

  it('finds a control by its jack and a parameter by its slot', () => {
    const c = lay.controls[2];
    expect(targetAt(lay, c.jackX, c.jackY)).toEqual({ control: 'C' });
    const p = lay.boxes[1].params[1];
    expect(targetAt(lay, p.x, p.y + 4)).toEqual({ box: 'Two', parameter: 'Tone' });
  });

  it('finds nothing between the controls and the boxes', () => {
    expect(targetAt(lay, lay.width / 2, lay.top - 30)).toBeNull();
  });
});
