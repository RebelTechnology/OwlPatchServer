import React from 'react';
import { createPortal } from 'react-dom';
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
  default: function PanelStub({ kind, file, onDirtyChange, controls, toolbarTarget, canvasTabs }) {
    const row = <div data-testid="row" className="pd-editor-toolbar">stub-row{controls}</div>;
    return (
      <div data-testid="panel" data-kind={kind} data-file={file} data-canvas-tabs={String(canvasTabs)}>
        <button type="button" onClick={() => onDirtyChange(true)}>stub-edit</button>
        {toolbarTarget ? createPortal(row, toolbarTarget) : row}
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
  it('opens a stored .pd file of a Pd patch in the editor, laid out as the C++ view', async () => {
    const { findByTestId, getByTestId, container, queryByText } = show({
      patch: { compilationType: 'pdlang', github: [stored('main.pd')] },
      files: [PD],
    });
    const panel = await findByTestId('panel');
    expect(panel.dataset.kind).toBe('pdlang');
    expect(panel.dataset.file).toBe('main.pd');
    expect(container.querySelector('.pd-drawing')).toBeNull();
    // D34 (2): the button row under the heading, above the file tabs; the editor in the tab content
    const row = getByTestId('row');
    const slot = container.querySelector('#git-code > .pd-editor-toolbar-slot');
    expect(slot).not.toBeNull();
    expect(row.parentElement).toBe(slot);
    expect(slot.previousElementSibling.tagName).toBe('H2');
    const tabs = container.querySelector('#github-files > ul.tab-nav');
    expect(slot.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.querySelector('#github-files .tab-content').contains(panel)).toBe(true);
    expect(container.querySelector('#github-files .pd-editor-toolbar')).toBeNull();
    // D34 (5): no canvas tabs under the host's file tabs; D34 (4): no full-page link
    expect(panel.dataset.canvasTabs).toBe('false');
    expect(queryByText('Open the full-page editor')).toBeNull();
    expect(container.querySelector('a[href="/patch/my-patch/editor"]')).toBeNull();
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
    // still mounted, hidden: its edits stay; its button row is hidden too, the code toolbar shows
    expect(getByTestId('panel')).toBe(panel);
    expect(container.querySelector('.patch-source-pd-editor').style.display).toBe('none');
    expect(container.querySelector('.pd-editor-toolbar-slot').style.display).toBe('none');
    expect(getByTestId('row').parentElement).toBe(container.querySelector('.pd-editor-toolbar-slot'));
    expect(container.querySelector('.patchcode-toolbar .edit-patch-code')).not.toBeNull();
    expect(panel.dataset.file).toBe('voice.pd');

    fireEvent.click(getAllByText('main.pd')[0]);
    expect(getByTestId('panel')).toBe(panel);
    expect(container.querySelector('.pd-editor-toolbar-slot').style.display).toBe('');
    expect(container.querySelector('.patchcode-toolbar .edit-patch-code')).toBeNull();
  });

  it('asks before the add-file link drops unsaved edits', async () => {
    const { findByTestId, getByText, container } = show({
      patch: { compilationType: 'pd', github: [stored('main.pd')] },
      files: [PD],
      canEdit: true,
    });
    await findByTestId('panel');
    fireEvent.click(getByText('stub-edit'));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(container.querySelector('#github-files .tab-nav li:last-child'));
    expect(confirm).toHaveBeenCalledTimes(1);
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
