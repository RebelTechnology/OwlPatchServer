import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/react';
import PlayButtons from './PlayButtons';

afterEach(cleanup);

const labels = c => [...c.querySelectorAll('button')].map(b => [b.textContent.trim(), b.disabled]);
const pressed = c => [...c.querySelectorAll('button')].map(b => b.getAttribute('aria-pressed'));

describe('PlayButtons', () => {
  it('shows SOUND and CONNECT while no device is connected, with RECORD after them', () => {
    const { container } = render(<PlayButtons><button>RECORD</button></PlayButtons>);
    expect(labels(container)).toEqual([['SOUND', false], ['CONNECT', false], ['RECORD', false]]);
  });

  it('shows SOUND and MIDI once a device is connected', () => {
    const { container } = render(<PlayButtons deviceConnected><button>RECORD</button></PlayButtons>);
    expect(labels(container)).toEqual([['SOUND', false], ['MIDI', false], ['RECORD', false]]);
  });

  it('CONNECT turns into MIDI once a device is connected', () => {
    const onConnectDevice = vi.fn();
    const onToggleMidi = vi.fn();
    const { container, rerender } = render(<PlayButtons onConnectDevice={onConnectDevice} onToggleMidi={onToggleMidi} />);
    fireEvent.click(container.querySelector('.connect-device'));
    expect(onConnectDevice).toHaveBeenCalledTimes(1);
    expect(onToggleMidi).not.toHaveBeenCalled();
    rerender(<PlayButtons deviceConnected onConnectDevice={onConnectDevice} onToggleMidi={onToggleMidi} />);
    expect(container.querySelector('.connect-device')).toBeNull();
    fireEvent.click(container.querySelector('.toggle-midi'));
    expect(onToggleMidi).toHaveBeenCalledTimes(1);
    expect(onConnectDevice).toHaveBeenCalledTimes(1);
  });

  it('SOUND toggles: pressed when the sound is on, and a click calls the handler each time', () => {
    const onToggleSound = vi.fn();
    const { container, rerender } = render(<PlayButtons onToggleSound={onToggleSound} />);
    expect(pressed(container)[0]).toBe('false');
    fireEvent.click(container.querySelector('.toggle-sound'));
    rerender(<PlayButtons soundOn onToggleSound={onToggleSound} />);
    expect(pressed(container)[0]).toBe('true');
    expect(container.querySelector('.toggle-sound').textContent).toBe('STOP');
    fireEvent.click(container.querySelector('.toggle-sound'));
    expect(onToggleSound).toHaveBeenCalledTimes(2);
  });

  // issue75
  it('SOUND reads SOUND when stopped and STOP while playing, and is never green', () => {
    const { container, rerender } = render(<PlayButtons />);
    const sound = () => container.querySelector('.toggle-sound');
    expect(sound().textContent).toBe('SOUND');
    expect(sound().classList.contains('on')).toBe(false);
    rerender(<PlayButtons soundOn />);
    expect(sound().textContent).toBe('STOP');
    expect(sound().className).toBe('toggle-sound');
    rerender(<PlayButtons soundOn={false} />);
    expect(sound().textContent).toBe('SOUND');
    expect(sound().className).toBe('toggle-sound');
  });

  it('MIDI toggles: pressed when MIDI is on', () => {
    const { container, rerender } = render(<PlayButtons deviceConnected />);
    expect(container.querySelector('.toggle-midi').getAttribute('aria-pressed')).toBe('false');
    rerender(<PlayButtons deviceConnected midiOn />);
    expect(container.querySelector('.toggle-midi').getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('.toggle-midi').textContent).toBe('MIDI');
  });

  it('disables SOUND without web audio or a web build, while loading, and MIDI without Web MIDI', () => {
    const a = render(<PlayButtons soundDisabled deviceConnected midiDisabled />);
    expect(labels(a.container)).toEqual([['SOUND', true], ['MIDI', true]]);
    cleanup();
    const b = render(<PlayButtons soundLoading deviceConnecting />);
    expect(labels(b.container)).toEqual([['SOUND', true], ['CONNECT', true]]);
  });

  it('has SOUND and the children, and no MIDI or CONNECT, with soundOnly', () => {
    const { container } = render(<PlayButtons soundOnly><button>RECORD</button></PlayButtons>);
    expect(labels(container)).toEqual([['SOUND', false], ['RECORD', false]]);
  });
});
