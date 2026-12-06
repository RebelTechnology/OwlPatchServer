import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useSelector } from 'react-redux';
import apiRequest from '../../utils/apiRequest';
import { authorPath } from '../../lib/authorPath';
import CollectionBody from '../../components/CollectionBody/CollectionBody';

// /collections/:slug: the cover, the narrative and the patches it embeds.
const CollectionPage = () => {
  const { slug } = useParams();
  const [ state, setState ] = useState({ loaded: false, collection: null, error: null });
  const currentUser = useSelector(s => s.currentUser) || {};
  const canEdit = !!(currentUser.isAdmin || currentUser.isEditor);

  useEffect(() => {
    let live = true;
    apiRequest('/collections/' + encodeURIComponent(slug))
      .then(response => response.json())
      .then(body => {
        if(body.success === false || body.status >= 400){
          throw new Error(body.status === 404 ? 'Collection not found.' : (body.message || 'Could not load the collection.'));
        }
        if(live){
          setState({ loaded: true, collection: body.result, error: null });
        }
      })
      .catch(error => live && setState({ loaded: true, collection: null, error: error.message }));
    return () => { live = false; };
  }, [ slug, currentUser.loggedIn ]);

  const { collection, error, loaded } = state;
  return (
    <div className="wrapper flexbox" style={{ minHeight: 'calc(100vh - 137px)' }}>
      <div className="content-container" id="collection-page">
        <p><Link to="/collections">All collections</Link></p>
        { error && <p id="collection-error" className="collection-error">{error}</p> }
        { !loaded && <p>Loading...</p> }
        { collection && (
          <article>
            { collection.cover && <img id="collection-cover" src={collection.cover} alt="" /> }
            <h2 id="collection-title">{collection.title}{ !collection.published && <em className="collection-draft"> (draft)</em> }</h2>
            { collection.author && collection.author.name && <p id="collection-author">by <Link to={authorPath(collection.author.name)}>{collection.author.name}</Link></p> }
            { canEdit && <p><Link id="collection-edit-link" to={`/collections/${collection.slug}/edit`}>Edit this collection</Link></p> }
            <CollectionBody narrative={collection.narrative} cards={collection.patchCards} />
          </article>
        )}
      </div>
    </div>
  );
};

export default CollectionPage;
