import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Provider } from 'react-redux';
import { createStore } from 'redux';

// The Source tab's choice of view (D33 (1)): the Pd editor panel (stubbed here; its own tests are
// PdEditorPage.spec.js) for the stored .pd files of a Pd patch, the old views for everything else.
vi.mock('../../index', () => ({ dispatch: () => {} }));
vi.mock('actions', () => ({
  fetchPatchSourceCodeFiles: () => ({ type: 'NOOP' }),
  updatePatchSourceCodeFile: () => ({ type: 'NOOP' }),
  serverSavePatchFiles: () => ({ type: 'NOOP' }),
}));
vi.mock('pd-fileutils', () => ({ default: { parse: () => ({}), renderSvg: () => '<svg class="pd-drawing"></svg>' } }));
vi.mock('../../pdEditor/PdEditorPanel', () => ({
  default: function PanelStub({ kind, file, onDirtyChange, controls }) {
    return (
      <div data-testid="panel" data-kind={kind} data-file={file}>
        <button type="button" onClick={() => onDirtyChange(true)}>stub-edit</button>
        {controls}
      </div>
    );
  },
}));

const { default: PatchCode } = await import('./PatchCode');

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const ID = '0123456789abcdef01234567';
const stored = (name) => '/api/patch/' + ID + '/files/' + name;

function show({ patch, files, canEdit = false, onUnsavedChange }) {
  const p = { _id: ID, seoName: 'my-patch', name: 'My patch', ...patch };
  const state = {
    patchSourceCodeFiles: { [ID]: files.map((fileString) => ({ fileString, isLoading: false })) },
    currentUser: { loggedIn: false },
  };
  const store = createStore((s) => s, state);
  return render(
    <Provider store={store}>
      <MemoryRouter>
        <PatchCode patch={p} fileUrls={p.github} canEdit={canEdit} onUnsavedChange={onUnsavedChange} onCompileClick={() => {}} />
      </MemoryRouter>
    </Provider>
  );
}

const PD = '#N canvas 0 50 450 300 12;\n';

describe('PatchCode (the Source tab)', () => {
  it('opens a stored .pd file of a Pd patch in the editor, with a link to the full page', async () => {
    const { findByTestId, container, getByText } = show({
      patch: { compilationType: 'pdlang', github: [stored('main.pd')] },
      files: [PD],
    });
    const panel = await findByTestId('panel');
    expect(panel.dataset.kind).toBe('pdlang');
    expect(panel.dataset.file).toBe('main.pd');
    expect(container.querySelector('.pd-drawing')).toBeNull();
    expect(getByText('Open the full-page editor').getAttribute('href')).toBe('/patch/my-patch/editor');
  });

  it('keeps one editor mounted across file tabs and shows the tab\'s file in it', async () => {
    const onUnsavedChange = vi.fn();
    const { findByTestId, getByTestId, getAllByText, container } = show({
      patch: { compilationType: 'pd', github: [stored('main.pd'), stored('voice.pd'), stored('lib.cpp')] },
      files: [PD, PD, 'int x;\n'],
      canEdit: true,
      onUnsavedChange,
    });
    const panel = await findByTestId('panel');
    // no code toolbar (EDIT, SAVE, COMPILE) over the editor; the panel has its own Save
    expect(container.querySelector('.patchcode-toolbar .edit-patch-code')).toBeNull();
    fireEvent.click(getAllByText('stub-edit')[0]);
    expect(onUnsavedChange).toHaveBeenLastCalledWith(true);

    fireEvent.click(getAllByText('voice.pd')[0]);
    expect(getByTestId('panel')).toBe(panel);
    expect(panel.dataset.file).toBe('voice.pd');

    fireEvent.click(getAllByText('lib.cpp')[0]);
    // still mounted, hidden: its edits stay
    expect(getByTestId('panel')).toBe(panel);
    expect(container.querySelector('.patch-source-pd-editor').style.display).toBe('none');
    expect(panel.dataset.file).toBe('voice.pd');
  });

  it('asks before the full-page link drops unsaved edits', async () => {
    const { findByTestId, getByText } = show({
      patch: { compilationType: 'pd', github: [stored('main.pd')] },
      files: [PD],
    });
    await findByTestId('panel');
    fireEvent.click(getByText('stub-edit'));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const link = getByText('Open the full-page editor');
    const ev = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    link.dispatchEvent(ev);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(ev.defaultPrevented).toBe(true);
  });

  it('keeps the drawing for a .pd file the editor does not open', () => {
    const url = 'https://www.rebeltech.org/wp-content/uploads/x/main.pd';
    const { container, queryByTestId } = show({ patch: { compilationType: 'pd', github: [url] }, files: [PD] });
    expect(queryByTestId('panel')).toBeNull();
    expect(container.querySelector('.pd-drawing')).not.toBeNull();
  });

  it('does not load the editor for a patch without Pd files', () => {
    const { queryByTestId } = show({ patch: { compilationType: 'cpp', github: [stored('main.cpp')] }, files: ['int x;\n'] });
    expect(queryByTestId('panel')).toBeNull();
  });
});
