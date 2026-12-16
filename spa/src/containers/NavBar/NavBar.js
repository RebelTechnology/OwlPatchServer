import React, { Component } from 'react';
import apiRequest from '../../utils/apiRequest';
import PropTypes from 'prop-types';
import ReactDom from 'react-dom';
import { NavLink } from 'components';
import { connect } from 'react-redux';
import { compositionEnabled } from '../../features';

class NavBar extends Component {
  constructor(props){
    super(props);
    this.state = { hasCollections: false };
  }

  componentDidMount(){
    this.mounted = true;
    this.loadCollections();
  }

  componentDidUpdate(prevProps){
    // a collection may have been created or deleted, or the user signed in (editors also see drafts)
    if(prevProps.location.pathname !== this.props.location.pathname
      || prevProps.currentUser.loggedIn !== this.props.currentUser.loggedIn){
      this.loadCollections();
    }
  }

  componentWillUnmount(){
    this.mounted = false;
  }

  // The Collections link only shows once the user can see at least one collection.
  loadCollections(){
    apiRequest('/collections')
      .then(response => response.json())
      .then(body => {
        const has = body.success !== false && !(body.status >= 400) && Array.isArray(body.result) && body.result.length > 0;
        if(this.mounted && has !== this.state.hasCollections){
          this.setState({ hasCollections: has });
        }
      })
      .catch(() => {});
  }

  render(){
    const { currentUser, location } = this.props;

    return (
      <div id="secondary-nav-bar">
        <div id="secondary-nav-bar-content">
          <NavLink icon="latest" location={location} target="patches/latest">Latest</NavLink>
          <NavLink icon="popular" location={location} target="patches/popular">Popular</NavLink>
          <NavLink icon="tags" location={location} target="patches/tags">Tags</NavLink>
          <NavLink icon="authors" location={location} target="patches/authors">Authors</NavLink>
          <NavLink icon="search" location={location} target="patches/search">Search</NavLink>
          {this.state.hasCollections && <NavLink location={location} target="collections">Collections</NavLink>}
          <NavLink icon="myPatches" location={location} target={currentUser.loggedIn ? 'patches/my-patches' : 'login'}>My Patches</NavLink>
          <NavLink icon="usb" location={location} target="device">Device</NavLink>
          <NavLink icon="rack" location={location} target="rack">Rack</NavLink>
          {compositionEnabled && <NavLink location={location} target="compose">Compose</NavLink>}
        </div>
      </div>
    );
  }
}

NavBar.propTypes = {
  location: PropTypes.object.isRequired,
  routeParams: PropTypes.object
}

const mapStateToProps = ({ currentUser }) => {
  return {
    currentUser
  }
}

export default connect(mapStateToProps)(NavBar);
