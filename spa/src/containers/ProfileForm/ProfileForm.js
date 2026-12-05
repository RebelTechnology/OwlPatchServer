import React, { Component } from 'react';
import { connect } from 'react-redux';
import { saveProfile, uploadAvatar, removeAvatar } from '../../actions/saveProfile';

export const BLURB_MAX_LENGTH = 500;
export const WEBSITE_MAX_LENGTH = 255;
export const SOCIAL_MAX_LENGTH = 255;
export const COMMUNITY_MAX_LENGTH = 40;

// "About you" on My Patches: optional blurb, website, SoundCloud, Bandcamp and GitHub links and avatar, shown with your patches as your author profile.
// All text is rendered as text; the API keeps and checks the values.
export class ProfileForm extends Component {
  constructor(props){
    super(props);
    const { currentUser } = props;
    this.state = {
      blurb: currentUser.blurb || '',
      website: currentUser.website || '',
      soundcloud: currentUser.soundcloud || '',
      bandcamp: currentUser.bandcamp || '',
      github: currentUser.github || '',
      community: currentUser.community || '',
      busy: false,
      message: null,
      error: null
    };
  }

  finish(result, message){
    this.setState({ busy: false, message: result.ok ? message : null, error: result.ok ? null : result.message });
  }

  onSubmit = event => {
    event.preventDefault();
    const { currentUser, saveProfile } = this.props;
    this.setState({ busy: true, message: null, error: null });
    return Promise.resolve(saveProfile(currentUser.ID, {
      blurb: this.state.blurb, website: this.state.website,
      soundcloud: this.state.soundcloud, bandcamp: this.state.bandcamp, github: this.state.github, community: this.state.community
    }))
      .then(result => this.finish(result, 'Profile saved.'));
  }

  onAvatarChange = event => {
    const input = event.target;
    const file = input.files && input.files[0];
    if(!file){
      return;
    }
    this.setState({ busy: true, message: null, error: null });
    return Promise.resolve(this.props.uploadAvatar(this.props.currentUser.ID, file))
      .then(result => {
        input.value = '';
        this.finish(result, 'Avatar saved.');
      });
  }

  onRemoveAvatar = () => {
    this.setState({ busy: true, message: null, error: null });
    return Promise.resolve(this.props.removeAvatar(this.props.currentUser.ID))
      .then(result => this.finish(result, 'Avatar removed.'));
  }

  render(){
    const { currentUser } = this.props;
    const { blurb, website, soundcloud, bandcamp, github, community, busy, message, error } = this.state;
    return (
      <form id="profile-form" onSubmit={this.onSubmit}>
        <h3>Your profile</h3>
        <div className="profile-form-avatar">
          { currentUser.avatarUrl
            ? <img className="profile-avatar" src={currentUser.avatarUrl} alt="Your avatar" width="96" height="96" />
            : <div className="profile-avatar profile-avatar-empty">No avatar</div> }
          <div>
            <label className="btn" htmlFor="profile-avatar-input">Choose avatar</label>
            <input id="profile-avatar-input" type="file" accept="image/png,image/jpeg,image/gif,image/webp"
              onChange={this.onAvatarChange} disabled={busy} />
            { currentUser.avatarUrl && <button type="button" id="profile-avatar-remove" onClick={this.onRemoveAvatar} disabled={busy}>Remove avatar</button> }
            <p className="profile-hint">PNG, JPEG, GIF or WebP, up to 200 kB.</p>
          </div>
        </div>
        <div className="row">
          <label htmlFor="profile-blurb">About you</label>
          <textarea id="profile-blurb" name="blurb" rows="4" maxLength={BLURB_MAX_LENGTH} value={blurb}
            placeholder="A few words about you (optional, plain text)"
            onChange={e => this.setState({ blurb: e.target.value })} />
          <span className="profile-hint">{blurb.length} / {BLURB_MAX_LENGTH}</span>
        </div>
        <div className="row">
          <label htmlFor="profile-website">Website</label>
          <input id="profile-website" name="website" type="url" maxLength={WEBSITE_MAX_LENGTH} value={website}
            placeholder="https://example.com (optional)"
            onChange={e => this.setState({ website: e.target.value })} />
        </div>
        <div className="row">
          <label htmlFor="profile-soundcloud">SoundCloud</label>
          <input id="profile-soundcloud" name="soundcloud" type="url" maxLength={SOCIAL_MAX_LENGTH} value={soundcloud}
            placeholder="https://soundcloud.com/your-name (optional)"
            onChange={e => this.setState({ soundcloud: e.target.value })} />
        </div>
        <div className="row">
          <label htmlFor="profile-bandcamp">Bandcamp</label>
          <input id="profile-bandcamp" name="bandcamp" type="url" maxLength={SOCIAL_MAX_LENGTH} value={bandcamp}
            placeholder="https://your-name.bandcamp.com (optional)"
            onChange={e => this.setState({ bandcamp: e.target.value })} />
        </div>
        <div className="row">
          <label htmlFor="profile-github">GitHub</label>
          <input id="profile-github" name="github" type="url" maxLength={SOCIAL_MAX_LENGTH} value={github}
            placeholder="https://github.com/your-name (optional)"
            onChange={e => this.setState({ github: e.target.value })} />
        </div>
        <div className="row">
          <label htmlFor="profile-community">Community username</label>
          <input id="profile-community" name="community" type="text" maxLength={COMMUNITY_MAX_LENGTH} value={community}
            placeholder="Your name on community.rebeltech.org (optional)"
            autoCapitalize="off" autoCorrect="off" spellCheck="false"
            onChange={e => this.setState({ community: e.target.value })} />
        </div>
        <div className="row">
          <button type="submit" id="profile-save" disabled={busy}>Save profile</button>
          { message && <span className="profile-message" role="status">{message}</span> }
          { error && <span className="profile-error" role="alert">{error}</span> }
        </div>
      </form>
    );
  }
}

const mapStateToProps = ({ currentUser }) => ({ currentUser });

export default connect(mapStateToProps, { saveProfile, uploadAvatar, removeAvatar })(ProfileForm);
