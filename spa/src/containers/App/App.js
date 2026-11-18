import React, { Component } from 'react';
import PropTypes from 'prop-types';
import { Outlet } from 'react-router-dom';
import { NavBar, Dialog } from 'containers';
import { fetchCurrentUser } from 'actions';
import { connect } from 'react-redux';
import withRouter from '../../lib/withRouter';

class App extends Component {

  render(){
    const { location, routeParams } = this.props;
    return (
      <div>
        <Dialog />
        <NavBar location={location} routeParams={routeParams} />
        <Outlet />
      </div>
    );
  }

  componentDidMount(){
    this.props.fetchCurrentUser();
  }

}

App.propTypes = {
  location: PropTypes.object,
  routeParams: PropTypes.object
};

export default withRouter(connect(null, { fetchCurrentUser })(App));
