import React from 'react';
import PropTypes from 'prop-types';
import { Link } from 'react-router-dom';
import { renderCollection } from '../../lib/collectionMarkdown';

// The narrative of a collection: markdown rendered by lib/collectionMarkdown.js, with a card for each embedded
// patch, an iframe for each video (built here from an address the renderer has checked) and a player for audio.
// `cards` are patch list entries; a name that is not among them (unknown, or not published) is shown as plain text.
const CollectionBody = ({ narrative, cards }) => {
  const blocks = renderCollection(narrative);
  const find = name => (cards || []).find(card => card.seoName === name) || (cards || []).find(card => card.name === name);
  return (
    <div className="collection-body">
      { blocks.map((block, i) => {
        if(block.type === 'html'){
          return <div key={i} className="collection-text" dangerouslySetInnerHTML={{ __html: block.html }} />;
        }
        if(block.type === 'patch'){
          const patch = find(block.name);
          return patch ? (
            <Link key={i} className="collection-patch-card" to={`/patch/${encodeURIComponent(patch.seoName)}`}>
              <span className="collection-patch-name">{patch.name}</span>
              { patch.author && patch.author.name && <span className="collection-patch-author">by {patch.author.name}</span> }
              { patch.description && <span className="collection-patch-description">{patch.description}</span> }
            </Link>
          ) : (
            <p key={i} className="collection-patch-missing">Patch not found: {block.name}</p>
          );
        }
        if(block.type === 'video'){
          return (
            <div key={i} className={`collection-video collection-video-${block.provider}`}>
              <iframe src={block.src} title="Video" allowFullScreen referrerPolicy="strict-origin-when-cross-origin"
                sandbox="allow-scripts allow-same-origin allow-presentation allow-popups" />
            </div>
          );
        }
        return <audio key={i} className="collection-audio" controls preload="none" src={block.src} />;
      })}
    </div>
  );
};

CollectionBody.propTypes = {
  narrative: PropTypes.string,
  cards: PropTypes.array
};

export default CollectionBody;
