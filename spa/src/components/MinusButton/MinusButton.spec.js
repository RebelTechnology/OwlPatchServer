import React from 'react';
import { render, fireEvent, cleanup } from '@testing-library/react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import MinusButton from './MinusButton';

afterEach(cleanup);

describe('MinusButton', () => {
  it('draws the same single minus in both states and says what the next press does', () => {
    const props = { minimiseLabel: 'Minimise it', restoreLabel: 'Restore it' };
    const { container, rerender } = render(<MinusButton {...props} />);
    const path = () => container.querySelector('path').getAttribute('d');
    const button = () => container.querySelector('button');
    expect(container.querySelectorAll('path').length).toBe(1);
    expect(path()).toBe('M4 10 L16 10');
    expect(button().getAttribute('aria-label')).toBe('Minimise it');
    expect(button().getAttribute('aria-expanded')).toBe('true');
    rerender(<MinusButton {...props} collapsed />);
    expect(path()).toBe('M4 10 L16 10');
    expect(button().getAttribute('aria-label')).toBe('Restore it');
    expect(button().getAttribute('aria-expanded')).toBe('false');
  });

  it('calls onClick', () => {
    const onClick = vi.fn();
    const { container } = render(<MinusButton minimiseLabel="a" restoreLabel="b" onClick={onClick} />);
    fireEvent.click(container.querySelector('button'));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
