import React, { Component } from 'react';
import PropTypes from 'prop-types';
import { connect } from 'react-redux';
import { fetchPatchesAuthorsTags } from 'actions';
import PatchTile from '../PatchTile/PatchTile';
import withRouter from '../../lib/withRouter';

export const CONTACT_URL = 'https://community.rebeltech.org/';

// The address to link for an author's website: the URL itself when it is http or https, else null.
// (The API only stores such URLs; this keeps a javascript: or data: value from ever becoming a link.)
export const safeWebsiteUrl = value => {
  if(typeof value !== 'string' || !value){
    return null;
  }
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') ? url.href : null;
  } catch(e) {
    return null;
  }
};

// /patches/authors/<name>: the author's profile (blurb, avatar, website: all optional, shown as text)
// and their published patches, with a link to the community forum for contact.
export class AuthorPage extends Component {
  constructor(props){
    super(props);
    this.state = { loaded: false };
  }

  componentDidMount(){
    this.mounted = true;
    return Promise.resolve(this.props.fetchPatchesAuthorsTags()).then(() => {
      if(this.mounted){
        this.setState({ loaded: true });
      }
    });
  }

  componentWillUnmount(){
    this.mounted = false;
  }

  render(){
    const { authorName, authors, patches, loggedIn } = this.props;
    const profile = (authors || []).find(author => author.name === authorName) || {};
    const published = (patches || []).filter(patch => patch.published && patch.author && patch.author.name === authorName);
    const website = safeWebsiteUrl(profile.website);
    const known = !!profile.name || published.length > 0;

    return (
      <div className="wrapper flexbox" style={{minHeight: 'calc(100vh - 137px)'}}>
        <div className="content-container" id="author-page">
          <div id="author-profile">
            { profile.avatarUrl && <img className="author-avatar" src={profile.avatarUrl} alt={`${authorName}'s avatar`} width="96" height="96" /> }
            <div className="author-profile-text">
              <h2 id="author-name">{authorName}</h2>
              { profile.blurb && <p id="author-blurb">{profile.blurb}</p> }
              { website && (
                <p id="author-website">
                  <a href={website} rel="noopener noreferrer" target="_blank">{website}</a>
                </p>
              )}
              <p id="author-contact">
                To get in touch, visit the <a href={CONTACT_URL} rel="noopener noreferrer" target="_blank">OWL community forum</a>.
              </p>
            </div>
          </div>
          { this.state.loaded && !known && <p id="author-unknown">No author called {authorName} was found.</p> }
          { published.length > 0 && (
            <div id="author-patches">
              <h3>{published.length} public {published.length === 1 ? 'patch' : 'patches'} by {authorName}</h3>
              { published.map(patch => (
                <PatchTile
                  patch={patch}
                  key={patch._id}
                  id={patch._id}
                  name={patch.name}
                  published={patch.published}
                  authorName={patch.author.name}
                  description={patch.description}
                  tags={patch.tags}
                  seoName={patch.seoName}
                  loggedIn={loggedIn}
                />
              ))}
            </div>
          )}
          { this.state.loaded && known && published.length === 0 && <p id="author-no-patches">{authorName} has no public patches.</p> }
        </div>
      </div>
    );
  }
}

AuthorPage.propTypes = {
  authorName: PropTypes.string.isRequired,
  authors: PropTypes.array,
  patches: PropTypes.array,
  loggedIn: PropTypes.bool,
  fetchPatchesAuthorsTags: PropTypes.func.isRequired
};

const mapStateToProps = ({ authors, patches, currentUser }, { routeParams }) => ({
  authorName: routeParams.authorName,
  authors: authors.items,
  patches: patches.items,
  loggedIn: currentUser.loggedIn
});

export default withRouter(connect(mapStateToProps, { fetchPatchesAuthorsTags })(AuthorPage));
