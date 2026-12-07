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

  const two = [dev('a', 'OWL-MIDI-1'), dev('b', 'OWL-MIDI-2')];

  it('is shown with two devices, with the target as its title and no native select', () => {
    const { container } = render(<TargetDevicePicker connections={two} targetId="b" />);
    expect(container.querySelector('select')).toBeNull();
    const title = container.querySelector('#target-device-select');
    expect(title.textContent).toContain('OWL-MIDI-2');
    fireEvent.click(title);
    expect([...container.querySelectorAll('.selector-option')].map(o => o.textContent)).toEqual(['OWL-MIDI-1', 'OWL-MIDI-2']);
  });

  it('reports the device chosen with the mouse', () => {
    const onSelect = vi.fn();
    const { container } = render(<TargetDevicePicker connections={two} targetId="b" onSelect={onSelect} />);
    fireEvent.click(container.querySelector('#target-device-select'));
    fireEvent.click(container.querySelectorAll('.selector-option')[0]);
    expect(onSelect).toHaveBeenCalledWith('a');
  });

  it('reports the device chosen with the keyboard', () => {
    const onSelect = vi.fn();
    const { container } = render(<TargetDevicePicker connections={two} targetId="b" onSelect={onSelect} />);
    const title = container.querySelector('#target-device-select');
    title.focus();
    fireEvent.keyDown(title, { key: 'ArrowDown' });
    fireEvent.keyDown(container.querySelector('.selector-menu'), { key: 'ArrowUp' });
    fireEvent.click(document.activeElement);
    expect(onSelect).toHaveBeenCalledWith('a');
  });
});
