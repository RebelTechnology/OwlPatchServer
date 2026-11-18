import React, { Component } from 'react';
import PropTypes from 'prop-types';
import { Link } from 'react-router-dom';

class CreatePatchTile extends Component {
  render(){
    return (
      <Link to="/create-patch" className="patch-tile patch-tile-new">
        <div className="patch-title-controls patch-title-controls-new">
          <span className="patch-title">Create patch</span>
        </div>
        <div className="patch-baseline"></div>
      </Link>
    );
  }
}

export default CreatePatchTile;