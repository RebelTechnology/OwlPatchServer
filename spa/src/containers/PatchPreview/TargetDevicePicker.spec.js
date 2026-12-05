import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/react';
vi.mock('actions', () => ({ selectTargetDevice: vi.fn() }));

import { TargetDevicePicker } from './TargetDevicePicker';

afterEach(cleanup);

const dev = (id, name) => ({ id, name });

describe('TargetDevicePicker', () => {
  it('is not shown without a device or with one', () => {
    expect(render(<TargetDevicePicker connections={[]} />).container.innerHTML).toBe('');
    cleanup();
    expect(render(<TargetDevicePicker connections={[dev('a', 'OWL-MIDI-1')]} targetId="a" />).container.innerHTML).toBe('');
  });

  it('is shown with two devices, with the target selected', () => {
    const { container } = render(<TargetDevicePicker connections={[dev('a', 'OWL-MIDI-1'), dev('b', 'OWL-MIDI-2')]} targetId="b" />);
    const select = container.querySelector('select');
    expect([...select.options].map(o => o.textContent)).toEqual(['OWL-MIDI-1', 'OWL-MIDI-2']);
    expect(select.value).toBe('b');
  });

  it('reports the device chosen', () => {
    const onSelect = vi.fn();
    const { container } = render(<TargetDevicePicker connections={[dev('a', 'OWL-MIDI-1'), dev('b', 'OWL-MIDI-2')]} targetId="b" onSelect={onSelect} />);
    fireEvent.change(container.querySelector('select'), { target: { value: 'a' } });
    expect(onSelect).toHaveBeenCalledWith('a');
  });
});
