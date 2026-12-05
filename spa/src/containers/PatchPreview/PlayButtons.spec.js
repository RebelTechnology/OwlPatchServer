import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/react';
import PlayButtons from './PlayButtons';

afterEach(cleanup);

const labels = c => [...c.querySelectorAll('button')].map(b => [b.textContent.trim(), b.disabled]);

describe('PlayButtons', () => {
  it('shows enable sound, enable MIDI and connect to device, all clickable at the start', () => {
    const { container } = render(<PlayButtons />);
    expect(labels(container)).toEqual([
      ['Enable sound', false], ['Enable MIDI', false], ['Connect to Device', false]
    ]);
  });

  it('calls the handlers on click', () => {
    const h = { onEnableSound: vi.fn(), onEnableMidi: vi.fn(), onConnectDevice: vi.fn() };
    const { container } = render(<PlayButtons {...h} />);
    container.querySelectorAll('button').forEach(b => fireEvent.click(b));
    expect(h.onEnableSound).toHaveBeenCalledTimes(1);
    expect(h.onEnableMidi).toHaveBeenCalledTimes(1);
    expect(h.onConnectDevice).toHaveBeenCalledTimes(1);
  });

  it('disables sound without web audio or a web build, and MIDI without Web MIDI', () => {
    const { container } = render(<PlayButtons soundDisabled midiDisabled />);
    expect(labels(container)).toEqual([
      ['Enable sound', true], ['Enable MIDI', true], ['Connect to Device', false]
    ]);
  });

  it('keeps Connect usable after a device is connected, so a second one can be connected', () => {
    const onConnectDevice = vi.fn();
    const { container } = render(<PlayButtons deviceConnected onConnectDevice={onConnectDevice} />);
    const button = container.querySelector('.connect-device');
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    expect(onConnectDevice).toHaveBeenCalledTimes(1);
  });

  it('shows each state once enabled', () => {
    const { container, rerender } = render(<PlayButtons soundLoading deviceConnecting />);
    expect(labels(container)).toEqual([
      ['Enabling sound ...', true], ['Enable MIDI', false], ['Connecting ...', true]
    ]);
    rerender(<PlayButtons soundEnabled midiEnabled deviceConnected />);
    expect(labels(container)).toEqual([
      ['Sound enabled', true], ['MIDI enabled', true], ['Connect another device', false]
    ]);
  });
});
