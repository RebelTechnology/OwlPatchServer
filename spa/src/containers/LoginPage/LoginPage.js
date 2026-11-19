import React, { Component } from 'react';
import PropTypes from 'prop-types';
import { API_END_POINT } from 'constants';
import withRouter from '../../lib/withRouter';

// The login chooser (DEL3). It replaces the old WordPress /wp-login.php redirect with links to
// the API's OIDC login, one per provider. The API starts the authorisation-code flow and, when it
// completes, redirects back to returnTo. "My Patches" sends a logged-out user here, so the default
// destination is the my-patches list; a ?returnTo= in the URL overrides it.
class LoginPage extends Component {

  returnTo() {
    const query = (this.props.location && this.props.location.query) || {};
    return query.returnTo || '/patches/my-patches';
  }

  loginUrl(provider) {
    return `${API_END_POINT}/login?provider=${provider}&returnTo=${encodeURIComponent(this.returnTo())}`;
  }

  render(){
    return (
      <div className="wrapper flexbox">
        <div className="content-container">

          <div className="patch-library" style={{ textAlign: 'center', margin: '150px auto' }}>
            <h5>Sign in to the Patch Library</h5>
            <p>
              <a className="button" href={this.loginUrl('wordpress')}>Sign in with Rebel Technology</a>
            </p>
            {/* Google is not configured on the server yet (no OIDC_GOOGLE_CLIENT_ID), so the button is
                hidden: clicking it would hit /login?provider=google and get a 400 "Unknown provider".
                Re-enable this when the Google provider is turned on. The durable fix is to render one
                button per enabled provider from an API providers endpoint, not to toggle this by hand. */}
            {/* <p>
              <a className="button" href={this.loginUrl('google')}>Sign in with Google</a>
            </p> */}
          </div>

        </div>
      </div>
    );
  }

}

LoginPage.propTypes = {
  location: PropTypes.object
};

export default withRouter(LoginPage)
