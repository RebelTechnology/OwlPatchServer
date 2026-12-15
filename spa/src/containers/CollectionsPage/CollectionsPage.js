import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useSelector } from 'react-redux';
import apiRequest from '../../utils/apiRequest';

// /collections: the published collections, newest first (administrators and editors also see drafts and
// get a link to create one).
const CollectionsPage = () => {
  const [ state, setState ] = useState({ loaded: false, items: [], error: null });
  const currentUser = useSelector(s => s.currentUser) || {};
  const canEdit = !!(currentUser.isAdmin || currentUser.isEditor);

  useEffect(() => {
    let live = true;
    apiRequest('/collections')
      .then(response => response.json())
      .then(body => {
        if(body.success === false || body.status >= 400){
          throw new Error(body.message || 'Could not load the collections.');
        }
        if(live){
          setState({ loaded: true, items: body.result, error: null });
        }
      })
      .catch(error => live && setState({ loaded: true, items: [], error: error.message }));
    return () => { live = false; };
  }, [ currentUser.loggedIn ]);

  return (
    <div className="wrapper flexbox" style={{ minHeight: 'calc(100vh - 137px)' }}>
      <div className="content-container" id="collections-page">
        <h2 id="collections-title">Collections</h2>
        { canEdit && <p><Link id="collection-new-link" to="/collections/new">New collection</Link></p> }
        { state.error && <p className="collection-error">{state.error}</p> }
        { state.loaded && !state.error && state.items.length === 0 && <p id="collections-empty">There are no collections yet.</p> }
        <div id="collections-list">
          { state.items.map(item => (
            <Link key={item.slug} className="collection-tile" to={`/collections/${item.slug}`}>
              { item.cover && <img className="collection-tile-cover" src={item.cover} alt="" /> }
              <span className="collection-tile-text">
                <span className="collection-tile-title">{item.title}{ !item.published && <em className="collection-draft"> (draft)</em> }</span>
                { item.summary && <span className="collection-tile-summary">{item.summary}</span> }
                <span className="collection-tile-meta">
                  { item.author && item.author.name ? `by ${item.author.name}, ` : '' }
                  {item.patchCount} {item.patchCount === 1 ? 'patch' : 'patches'}
                </span>
              </span>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
};

export default CollectionsPage;
