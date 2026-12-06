import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';

vi.mock('components', async () => {
  const Stub = () => <div />;
  const { default: PublishChecklist } = await import('../PublishChecklist/PublishChecklist');
  return { IconButton: Stub, StarCounter: Stub, AuthorLink: ({ author }) => <a className="author-link" data-author={author} />, Tag: Stub, PatchDetailsTile: Stub, PublishChecklist };
});

import PatchTileSmall from './PatchTileSmall';
import { publishChecks } from '../../lib/publishCheck';

const draft = { _id: '1', name: 'Foo', seoName: 'Foo', published: false, author: { name: 'a' }, starList: [] };
const named = [ { id: 0, name: 'Cutoff', io: 'input', type: 'float' } ];
const complete = { description: 'd', instructions: 'i', parameters: named };

const show = (props, patch = draft) => render(
  <PatchTileSmall patch={patch} patchName="Foo" canEdit editMode published={false} {...props} />
);
const publishRadio = c => c.container.querySelector('input[value="PUBLISHED"]');
const rows = c => [...c.container.querySelectorAll('#publish-checklist li')].map(li => [li.dataset.check, li.dataset.ok]);

afterEach(cleanup);

describe('publish checklist (DEL10)', () => {
  it('lists every failing check and disables Publish', () => {
    const c = show({ publishChecks: publishChecks({}, { hasSysex: false }) });
    expect(rows(c)).toEqual([ ['description', 'false'], ['instructions', 'false'], ['parameters', 'false'], ['sysex', 'false'] ]);
    expect(publishRadio(c).disabled).toBe(true);
  });

  it('ticks what passes and stays disabled while one check fails', () => {
    const c = show({ publishChecks: publishChecks({ ...complete, description: '' }, { hasSysex: true }) });
    expect(rows(c)).toEqual([ ['description', 'false'], ['instructions', 'true'], ['parameters', 'true'], ['sysex', 'true'] ]);
    expect(publishRadio(c).disabled).toBe(true);
  });

  it('enables Publish when every check passes, and publishing calls back', () => {
    const onChangePublished = vi.fn();
    const c = show({ publishChecks: publishChecks(complete, { hasSysex: true }), onChangePublished });
    expect(c.container.querySelector('#publish-checklist').className).toContain('ok');
    expect(publishRadio(c).disabled).toBe(false);
    fireEvent.click(publishRadio(c));
    expect(onChangePublished).toHaveBeenCalledWith(true);
  });

  it('shows no checklist, and does not lock Publish, for a patch that is already published', () => {
    const c = show({ publishChecks: publishChecks({}, { hasSysex: false }), published: true }, { ...draft, published: true });
    expect(c.container.querySelector('#publish-checklist')).toBe(null);
    expect(publishRadio(c).disabled).toBe(false);
  });
});

describe('licence (DEL18)', () => {
  it('offers open-source and Creative Commons choices in an editable field', () => {
    const onLicenceChange = vi.fn();
    const c = show({ licence: 'MIT', onLicenceChange });
    const input = c.container.querySelector('#frm-patch-licence');
    expect(input.value).toBe('MIT');
    const options = [...c.container.querySelectorAll('#licence-options option')].map(o => o.value);
    expect(options).toEqual(expect.arrayContaining([ 'GPL-3.0-only', 'MIT', 'Apache-2.0', 'CC-BY-4.0', 'CC-BY-SA-4.0', 'CC0-1.0' ]));
    fireEvent.change(input, { target: { value: 'My own terms' } });
    expect(onLicenceChange).toHaveBeenCalledWith('My own terms');
  });

  it('shows the licence on the page when the patch has one', () => {
    expect(show({ editMode: false, licence: 'GPL-3.0-only' }).container.querySelector('#patch-licence').textContent).toContain('GPL v3');
    cleanup();
    expect(show({ editMode: false, licence: 'My own terms' }).container.querySelector('#patch-licence').textContent).toBe('Licence: My own terms');
  });

  it('shows nothing about the licence when there is none: no label, no placeholder', () => {
    for (const licence of [ '', undefined, null ]) {
      const c = show({ editMode: false, licence });
      expect(c.container.querySelector('#patch-licence')).toBe(null);
      expect(c.container.textContent).not.toMatch(/licence|not specified/i);
      cleanup();
    }
  });

  it('keeps the licence field in the editor when there is none', () => {
    expect(show({ editMode: true, licence: '' }).container.querySelector('#frm-patch-licence').value).toBe('');
  });
});

describe('original author', () => {
  it('shows it on the patch page when the patch has one', () => {
    const c = show({ editMode: false }, { ...draft, originalAuthor: 'Emilie Gillet' });
    expect(c.container.querySelector('#patch-original-author').textContent).toBe('Original author: Emilie Gillet');
  });

  it('shows it as text, not markup', () => {
    const c = show({ editMode: false }, { ...draft, originalAuthor: '<b>x</b>' });
    expect(c.container.querySelector('#patch-original-author b')).toBe(null);
  });

  it('shows nothing when the patch has none', () => {
    expect(show({ editMode: false }).container.querySelector('#patch-original-author')).toBe(null);
  });
});

describe('author (issue110)', () => {
  it('shows the author through the author link, which opens the author page', () => {
    const c = show({}, draft);
    expect(c.container.querySelector('.author-link').dataset.author).toBe('a');
  });
});
