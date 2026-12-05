import React, { Component } from 'react';
import PropTypes from 'prop-types';
import { connect } from 'react-redux';
import { fetchPatchesAuthorsTags } from 'actions';
import PatchTile from '../PatchTile/PatchTile';
import withRouter from '../../lib/withRouter';
import { safeGithubUrl } from '../../lib/githubUrl';

export const CONTACT_URL = 'https://community.rebeltech.org/';

// The author's page on the community forum, built from the username (never from free text); null when it is not a valid name.
export const communityUrl = username => (
  typeof username === 'string' && /^[A-Za-z0-9_.-]{1,40}$/.test(username)
    ? `https://community.rebeltech.org/u/${encodeURIComponent(username)}/summary` : null
);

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

// The address to link for a SoundCloud or Bandcamp profile: the URL when it is https on the right host, else null.
const hostLink = (value, hostOk) => {
  if(typeof value !== 'string' || !value){
    return null;
  }
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' && !url.username && !url.password && hostOk(url.hostname)) ? url.href : null;
  } catch(e) {
    return null;
  }
};
export const safeSoundcloudUrl = value => hostLink(value, host => host === 'soundcloud.com' || host === 'www.soundcloud.com');
export const safeBandcampUrl = value => hostLink(value, host => host === 'bandcamp.com' || host.endsWith('.bandcamp.com'));

// /patches/authors/<name>: the author's profile (blurb, avatar, website, SoundCloud, Bandcamp and GitHub links: all optional, shown as text)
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
    const soundcloud = safeSoundcloudUrl(profile.soundcloud);
    const bandcamp = safeBandcampUrl(profile.bandcamp);
    const github = safeGithubUrl(profile.github);
    const community = communityUrl(profile.community);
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
              { soundcloud && (
                <p id="author-soundcloud">
                  <a href={soundcloud} rel="noopener noreferrer" target="_blank">SoundCloud: {soundcloud}</a>
                </p>
              )}
              { bandcamp && (
                <p id="author-bandcamp">
                  <a href={bandcamp} rel="noopener noreferrer" target="_blank">Bandcamp: {bandcamp}</a>
                </p>
              )}
              { github && (
                <p id="author-github">
                  <a href={github} rel="noopener noreferrer" target="_blank">GitHub: {github}</a>
                </p>
              )}
              { community
                ? (
                  <p id="author-contact">
                    <a id="author-community" href={community} rel="noopener noreferrer" target="_blank">{profile.community} on the OWL community forum</a>
                  </p>
                ) : (
                  <p id="author-contact">
                    To get in touch, visit the <a href={CONTACT_URL} rel="noopener noreferrer" target="_blank">OWL community forum</a>.
                  </p>
                )}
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
