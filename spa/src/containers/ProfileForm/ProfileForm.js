import React, { Component } from 'react';
import { connect } from 'react-redux';
import { saveProfile, uploadAvatar, removeAvatar } from '../../actions/saveProfile';

export const BLURB_MAX_LENGTH = 500;
export const WEBSITE_MAX_LENGTH = 255;

// "Your profile" on My Patches: optional blurb, website and avatar, shown with your patches as your author profile.
// It loads as read-only text; Edit opens the form, Save or Cancel closes it. All text is rendered as text; the API keeps and checks the values.
export class ProfileForm extends Component {
  constructor(props){
    super(props);
    this.state = { editing: false, blurb: '', website: '', busy: false, message: null, error: null };
  }

  onEdit = () => {
    const { currentUser } = this.props;
    this.setState({ editing: true, blurb: currentUser.blurb || '', website: currentUser.website || '', message: null, error: null });
  }

  onCancel = () => {
    this.setState({ editing: false, message: null, error: null });
  }

  finish(result, message){
    this.setState({ busy: false, message: result.ok ? message : null, error: result.ok ? null : result.message });
  }

  onSubmit = event => {
    event.preventDefault();
    const { currentUser, saveProfile } = this.props;
    this.setState({ busy: true, message: null, error: null });
    return Promise.resolve(saveProfile(currentUser.ID, {
      blurb: this.state.blurb, website: this.state.website
    }))
      .then(result => {
        this.finish(result, 'Profile saved.');
        if(result.ok){
          this.setState({ editing: false });
        }
      });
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

  renderAvatar(){
    const { currentUser } = this.props;
    return currentUser.avatarUrl
      ? <img className="profile-avatar" src={currentUser.avatarUrl} alt="Your avatar" width="96" height="96" />
      : <div className="profile-avatar profile-avatar-empty">No avatar</div>;
  }

  renderView(){
    const { currentUser } = this.props;
    const { busy, message } = this.state;
    return (
      <div id="profile-view">
        <h3>Your profile</h3>
        <div className="profile-form-avatar">
          { this.renderAvatar() }
          <div>
            <p id="profile-view-blurb">{ currentUser.blurb || <span className="profile-hint">No text about you yet.</span> }</p>
            <p id="profile-view-website">{ currentUser.website || <span className="profile-hint">No website.</span> }</p>
          </div>
        </div>
        <div className="row">
          <button type="button" id="profile-edit" onClick={this.onEdit} disabled={busy}>Edit</button>
          { message && <span className="profile-message" role="status">{message}</span> }
        </div>
      </div>
    );
  }

  render(){
    const { currentUser } = this.props;
    const { editing, blurb, website, busy, message, error } = this.state;
    if(!editing){
      return this.renderView();
    }
    return (
      <form id="profile-form" onSubmit={this.onSubmit}>
        <h3>Your profile</h3>
        <div className="profile-form-avatar">
          { this.renderAvatar() }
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
          <button type="submit" id="profile-save" disabled={busy}>Save profile</button>
          <button type="button" id="profile-cancel" onClick={this.onCancel} disabled={busy}>Cancel</button>
          { message && <span className="profile-message" role="status">{message}</span> }
          { error && <span className="profile-error" role="alert">{error}</span> }
        </div>
      </form>
    );
  }
}

const mapStateToProps = ({ currentUser }) => ({ currentUser });

export default connect(mapStateToProps, { saveProfile, uploadAvatar, removeAvatar })(ProfileForm);
