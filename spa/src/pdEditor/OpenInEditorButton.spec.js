import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import OpenInEditorButton from './OpenInEditorButton';

afterEach(cleanup);

const Where = () => <div data-testid="where">{useLocation().pathname}</div>;
const show = (patch) =>
  render(
    <MemoryRouter initialEntries={['/patch/my-patch']}>
      <Routes>
        <Route path="*" element={<><OpenInEditorButton patch={patch} /><Where /></>} />
      </Routes>
    </MemoryRouter>
  );

describe('OpenInEditorButton', () => {
  it.each(['pd', 'heavy', 'pdlang'])('is shown for a %s patch and opens the editor route', (compilationType) => {
    const { getByText, getByTestId } = show({ seoName: 'my-patch', compilationType });
    fireEvent.click(getByText('Open in editor'));
    expect(getByTestId('where').textContent).toBe('/patch/my-patch/editor');
  });

  it('is shown for a cpp patch whose main file is a .pd file', () => {
    const { queryByText } = show({ seoName: 'a', compilationType: 'cpp', github: ['/api/patch/1/files/main.pd'] });
    expect(queryByText('Open in editor')).not.toBeNull();
  });

  it.each([{ seoName: 'a', compilationType: 'faust' }, { seoName: 'a', compilationType: 'cpp', github: ['x.cpp'] }, undefined])(
    'is not shown for %j',
    (patch) => {
      const { queryByText } = show(patch);
      expect(queryByText('Open in editor')).toBeNull();
    }
  );
});
