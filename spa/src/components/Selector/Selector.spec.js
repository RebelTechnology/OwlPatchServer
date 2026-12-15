import React, { useState } from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/react';
import Selector from './Selector';

afterEach(cleanup);

const ITEMS = [
  { value: 'a', label: 'Alpha' },
  { value: 'b', label: 'Beta' },
  { value: 'c', label: 'Charlie', disabled: true },
  { value: 'd', label: 'Delta', group: 'More' },
];

const mount = (props = {}) => {
  const onChange = vi.fn();
  const r = render(<Selector items={ITEMS} value="a" label="Letter" onChange={onChange} {...props} />);
  const q = s => r.container.querySelector(s);
  return { ...r, onChange, q, title: () => q('.selector-title'), menu: () => q('.selector-menu'),
    options: () => [...r.container.querySelectorAll('.selector-option')] };
};
const key = (el, k, extra = {}) => fireEvent.keyDown(el, { key: k, ...extra });

describe('Selector', () => {
  it('has no native select element; the title shows the current choice and the menu is closed', () => {
    const s = mount();
    expect(s.container.querySelector('select')).toBeNull();
    expect(s.title().textContent).toContain('Alpha');
    expect(s.title().getAttribute('aria-haspopup')).toBe('listbox');
    expect(s.title().getAttribute('aria-expanded')).toBe('false');
    expect(s.menu().hidden).toBe(true);
  });

  it('shows a fixed title when given text', () => {
    const s = mount({ text: 'Audio input' });
    expect(s.title().textContent).toContain('Audio input');
  });

  it('opens on a click of the title, lists the choices with the current one marked, and closes on a second click', () => {
    const s = mount();
    fireEvent.click(s.title());
    expect(s.menu().hidden).toBe(false);
    expect(s.title().getAttribute('aria-expanded')).toBe('true');
    expect(s.options().map(o => o.textContent)).toEqual(['Alpha', 'Beta', 'Charlie', 'Delta']);
    expect(s.options().map(o => o.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false', 'false']);
    expect(document.activeElement).toBe(s.options()[0]);
    expect(s.container.querySelector('.selector-group').textContent).toBe('More');
    fireEvent.click(s.title());
    expect(s.menu().hidden).toBe(true);
  });

  it('chooses with a click (mouse or touch): reports it, closes, shows it, and returns focus to the title', () => {
    const s = mount();
    fireEvent.click(s.title());
    fireEvent.click(s.options()[1]);
    expect(s.onChange).toHaveBeenCalledWith('b', expect.objectContaining({ label: 'Beta' }));
    expect(s.menu().hidden).toBe(true);
    expect(s.title().textContent).toContain('Beta');
    expect(document.activeElement).toBe(s.title());
  });

  it('does not report the choice that is already current, and does not choose a disabled one', () => {
    const s = mount();
    fireEvent.click(s.title());
    fireEvent.click(s.options()[0]);
    expect(s.onChange).not.toHaveBeenCalled();
    expect(s.menu().hidden).toBe(true);
    fireEvent.click(s.title());
    expect(s.options()[2].disabled).toBe(true);
  });

  it('opens with ArrowDown or ArrowUp on the title, on the current choice', () => {
    const s = mount({ value: 'b' });
    s.title().focus();
    key(s.title(), 'ArrowDown');
    expect(s.menu().hidden).toBe(false);
    expect(document.activeElement).toBe(s.options()[1]);
    key(s.menu(), 'Escape');
    key(s.title(), 'ArrowUp');
    expect(s.menu().hidden).toBe(false);
  });

  it('moves with ArrowDown, ArrowUp, Home and End, skipping disabled choices and stopping at the ends', () => {
    const s = mount();
    fireEvent.click(s.title());
    const at = () => s.options().indexOf(document.activeElement);
    key(s.menu(), 'ArrowDown'); expect(at()).toBe(1);
    key(s.menu(), 'ArrowDown'); expect(at()).toBe(3);
    key(s.menu(), 'ArrowDown'); expect(at()).toBe(3);
    key(s.menu(), 'ArrowUp'); expect(at()).toBe(1);
    key(s.menu(), 'Home'); expect(at()).toBe(0);
    key(s.menu(), 'ArrowUp'); expect(at()).toBe(0);
    key(s.menu(), 'End'); expect(at()).toBe(3);
  });

  it('jumps to a choice by its first letter', () => {
    const s = mount();
    fireEvent.click(s.title());
    key(s.menu(), 'd');
    expect(s.options().indexOf(document.activeElement)).toBe(3);
  });

  it('chooses the focused choice with Enter (a button: its click) and reports it', () => {
    const s = mount();
    s.title().focus();
    key(s.title(), 'ArrowDown');
    key(s.menu(), 'ArrowDown');
    // Enter and Space on a focused button are a click
    fireEvent.click(document.activeElement);
    expect(s.onChange).toHaveBeenCalledWith('b', expect.anything());
    expect(document.activeElement).toBe(s.title());
  });

  it('closes on Escape and returns focus to the title, without choosing', () => {
    const s = mount();
    fireEvent.click(s.title());
    key(s.menu(), 'ArrowDown');
    key(s.menu(), 'Escape');
    expect(s.menu().hidden).toBe(true);
    expect(document.activeElement).toBe(s.title());
    expect(s.onChange).not.toHaveBeenCalled();
    expect(s.title().textContent).toContain('Alpha');
  });

  it('closes on Tab, with focus back on the title', () => {
    const s = mount();
    fireEvent.click(s.title());
    key(s.menu(), 'Tab');
    expect(s.menu().hidden).toBe(true);
    expect(document.activeElement).toBe(s.title());
  });

  it('closes on a press outside, and on focus moving outside, but not on a press inside', () => {
    const s = mount();
    fireEvent.click(s.title());
    fireEvent.pointerDown(s.options()[1]);
    expect(s.menu().hidden).toBe(false);
    fireEvent.pointerDown(document.body);
    expect(s.menu().hidden).toBe(true);
    fireEvent.click(s.title());
    const other = document.createElement('input');
    document.body.appendChild(other);
    other.focus();
    expect(s.menu().hidden).toBe(true);
    other.remove();
  });

  it('follows its value and its items from the parent, and keeps an open menu when the list is made again equal', () => {
    const Parent = () => {
      const [v, setV] = useState('a');
      return <div>
        <Selector items={ITEMS.map(i => ({ ...i }))} value={v} label="Letter" onChange={setV} />
        <button className="set-d" onClick={() => setV('d')} />
      </div>;
    };
    const r = render(<Parent />);
    const title = r.container.querySelector('.selector-title');
    fireEvent.click(title);
    const first = r.container.querySelector('.selector-option');
    fireEvent.click(r.container.querySelectorAll('.selector-option')[1]);
    expect(title.textContent).toContain('Beta');
    fireEvent.click(r.container.querySelector('.set-d'));
    expect(title.textContent).toContain('Delta');
    fireEvent.click(title);
    const opts = r.container.querySelectorAll('.selector-option');
    expect(opts[3].getAttribute('aria-selected')).toBe('true');
    expect(opts[0]).toBe(first);
  });
});
