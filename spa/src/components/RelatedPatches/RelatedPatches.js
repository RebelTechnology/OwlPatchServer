import React, { useEffect, useState } from 'react';
import PropTypes from 'prop-types';
import { Link } from 'react-router-dom';
import { apiRequest } from 'utils';
import { authorPath } from '../../lib/authorPath';
import { TILE_BACKGROUND, TILE_COLOUR } from '../../lib/tileColours';

// "More like this" (DEL16), in the colours of the Instructions box (issue108): the patches that share tags or the author with this one, from GET /patch/:id/related.
// Shows nothing while loading, when there are none, or when the request fails.
const fetchRelated = id => apiRequest('/patch/' + id + '/related')
  .then(response => response.json())
  .then(json => (json && json.success ? json.result : []));

const RelatedPatches = ({ patchId, load = fetchRelated }) => {
  const [ items, setItems ] = useState([]);
  useEffect(() => {
    let current = true;
    setItems([]);
    if (patchId) {
      load(patchId).then(result => current && setItems(result), () => {});
    }
    return () => { current = false; };
  }, [ patchId ]);
  if (!items.length) {
    return null;
  }
  return (
    <div id="related-patches" className="related-patches" style={{ textAlign: 'left', margin: '10px' }}>
      <h3 style={{ fontSize: '16px' }}>More like this</h3>
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexWrap: 'wrap' }}>
        {items.map(item => (
          <li key={item._id} className="related-patch" data-seo-name={item.seoName}
              style={{ width: '200px', margin: '0 10px 10px 0', padding: '8px', color: TILE_COLOUR, background: TILE_BACKGROUND }}>
            <Link to={'/patch/' + item.seoName} className="related-patch-link" style={{ color: TILE_COLOUR, fontWeight: 700 }}>{item.name}</Link>
            {item.author && item.author.name && <div className="related-patch-author" style={{ fontSize: '12px' }}>
              <Link to={authorPath(item.author.name)} style={{ color: TILE_COLOUR }}>{item.author.name}</Link>
            </div>}
            {item.sharedTags && item.sharedTags.length > 0 &&
              <div className="related-patch-tags" style={{ fontSize: '12px', opacity: 0.8 }}>{item.sharedTags.join(', ')}</div>}
          </li>
        ))}
      </ul>
    </div>
  );
};

RelatedPatches.propTypes = {
  patchId: PropTypes.string,
  load: PropTypes.func
};

export default RelatedPatches;
export { fetchRelated };
