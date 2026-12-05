import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useSelector } from 'react-redux';
import apiRequest from '../../utils/apiRequest';
import CollectionBody from '../../components/CollectionBody/CollectionBody';

const HELP = 'Markdown. Raw HTML is not shown. On a line of its own: {{patch: Name}}, {{video: https://youtu.be/ID}} (YouTube or Vimeo), {{audio: /api/collections/media/...}} (uploaded below).';

// /collections/new and /collections/:slug/edit: for administrators and editors. The narrative is edited as markdown
// beside a live preview rendered by the same code as the collection page.
const EditCollectionPage = () => {
  const { slug } = useParams();
  const navigate = useNavigate();
  const currentUser = useSelector(s => s.currentUser) || {};
  const allowed = !!(currentUser.isAdmin || currentUser.isEditor);
  const known = currentUser.loggedIn !== undefined;
  const [ form, setForm ] = useState({ title: '', slug: '', narrative: '', cover: null, published: false });
  const [ cards, setCards ] = useState([]);
  const [ status, setStatus ] = useState({ loading: !!slug, message: '', error: '' });
  const text = useRef(null);

  useEffect(() => {
    let live = true;
    apiRequest('/patches').then(response => response.json()).then(body => live && setCards((body.result || []).filter(p => p.published))).catch(() => {});
    if(slug){
      apiRequest('/collections/' + encodeURIComponent(slug)).then(response => response.json()).then(body => {
        if(!live){
          return;
        }
        if(body.success === false){
          return setStatus({ loading: false, message: '', error: body.message });
        }
        const { title, narrative, cover, published } = body.result;
        setForm({ title, slug: body.result.slug, narrative, cover, published });
        setStatus({ loading: false, message: '', error: '' });
      }).catch(e => live && setStatus({ loading: false, message: '', error: e.message }));
    }
    return () => { live = false; };
  }, [ slug ]);

  const set = changes => setForm(old => Object.assign({}, old, changes));
  const fail = error => setStatus({ loading: false, message: '', error });

  const upload = file => {
    const data = new FormData();
    data.append('files', file, file.name);
    return apiRequest('/collections/media', { method: 'POST', body: data })
      .then(response => response.json())
      .then(body => {
        const result = body.files && body.files[0];
        if(!result || result.err){
          throw new Error((result && result.msg) || body.message || 'Upload failed.');
        }
        return result;
      });
  };

  const onCover = event => {
    const file = event.target.files[0];
    event.target.value = '';
    if(file){
      upload(file).then(result => {
        if(result.kind !== 'image'){
          throw new Error('The cover must be an image.');
        }
        set({ cover: result.path });
        setStatus({ loading: false, message: '', error: '' });
      }).catch(e => fail(e.message));
    }
  };

  const onMedia = event => {
    const file = event.target.files[0];
    event.target.value = '';
    if(file){
      upload(file).then(result => {
        const line = result.kind === 'image' ? `![${file.name.replace(/[\[\]]/g, '')}](${result.path})` : `{{audio: ${result.path}}}`;
        set({ narrative: form.narrative.replace(/\s*$/, '') + (form.narrative ? '\n\n' : '') + line + '\n' });
        setStatus({ loading: false, message: `Added ${file.name}.`, error: '' });
      }).catch(e => fail(e.message));
    }
  };

  const save = event => {
    event.preventDefault();
    const body = { title: form.title, narrative: form.narrative, cover: form.cover, published: form.published };
    if(!slug && form.slug){
      body.slug = form.slug;
    }
    apiRequest(slug ? '/collections/' + encodeURIComponent(slug) : '/collections', {
      method: slug ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(response => response.json()).then(result => {
      if(result.success === false){
        return fail(result.message);
      }
      if(slug){
        setStatus({ loading: false, message: 'Saved.', error: '' });
      } else {
        navigate('/collections/' + result.result.slug + '/edit', { replace: true });
      }
    }).catch(e => fail(e.message));
  };

  const remove = () => {
    if(!window.confirm('Delete this collection?')){
      return;
    }
    apiRequest('/collections/' + encodeURIComponent(slug), { method: 'DELETE' })
      .then(response => response.json())
      .then(result => result.success === false ? fail(result.message) : navigate('/collections'))
      .catch(e => fail(e.message));
  };

  return (
    <div className="wrapper flexbox" style={{ minHeight: 'calc(100vh - 137px)' }}>
      <div className="content-container" id="collection-edit-page">
        <h2>{slug ? 'Edit collection' : 'New collection'}</h2>
        { known && !allowed && <p id="collection-edit-denied" className="collection-error">Only administrators and editors can edit collections.</p> }
        { !known && <p>Loading...</p> }
        { allowed && (
          <form id="collection-form" onSubmit={save}>
            <label>Title
              <input id="collection-input-title" type="text" maxLength="120" value={form.title} onChange={e => set({ title: e.target.value })} />
            </label>
            { !slug && (
              <label>Slug (the address; made from the title when empty)
                <input id="collection-input-slug" type="text" maxLength="60" value={form.slug} onChange={e => set({ slug: e.target.value })} />
              </label>
            )}
            <div id="collection-cover-field">
              <span>Cover image </span>
              { form.cover && <img id="collection-edit-cover" src={form.cover} alt="" width="120" /> }
              <input id="collection-input-cover" type="file" accept="image/png,image/jpeg,image/gif,image/webp" onChange={onCover} />
              { form.cover && <button type="button" id="collection-cover-clear" onClick={() => set({ cover: null })}>Remove cover</button> }
            </div>
            <label className="collection-published">
              <input id="collection-input-published" type="checkbox" checked={form.published} onChange={e => set({ published: e.target.checked })} /> Published
            </label>
            <div id="collection-editor">
              <div className="collection-editor-source">
                <label>Narrative
                  <textarea id="collection-input-narrative" ref={text} rows="20" value={form.narrative} onChange={e => set({ narrative: e.target.value })} />
                </label>
                <p className="collection-help">{HELP}</p>
                <label>Insert an image or audio file
                  <input id="collection-input-media" type="file" accept="image/png,image/jpeg,image/gif,image/webp,audio/mpeg,audio/ogg,audio/wav,audio/flac,audio/mp4" onChange={onMedia} />
                </label>
              </div>
              <div className="collection-editor-preview">
                <h3>Preview</h3>
                <div id="collection-preview">
                  { form.cover && <img className="collection-preview-cover" src={form.cover} alt="" /> }
                  <h2 id="collection-preview-title">{form.title}</h2>
                  <CollectionBody narrative={form.narrative} cards={cards} />
                </div>
              </div>
            </div>
            <p>
              <button type="submit" id="collection-save" disabled={status.loading}>Save</button>
              { slug && <button type="button" id="collection-delete" onClick={remove}>Delete</button> }
              { slug && <Link id="collection-view-link" to={`/collections/${slug}`}>View</Link> }
              <span id="collection-edit-message" className="collection-message">{status.message}</span>
              <span id="collection-edit-error" className="collection-error">{status.error}</span>
            </p>
          </form>
        )}
      </div>
    </div>
  );
};

export default EditCollectionPage;
