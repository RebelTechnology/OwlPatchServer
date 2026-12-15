import React, { Component } from 'react';
import PropTypes from 'prop-types';
import CSSModules from 'react-css-modules';
import styles from './AuthorLink.module.css';
import { Link } from 'react-router-dom';

class AuthorLink extends Component {
  onClick(e){
    e.stopPropagation();
  }
  render(){
    const { author } = this.props;
    if (!author){
      return null;
    }
    return (

      <div styleName="patch-author" onClick={this.onClick} >
        <Link styleName="author-name" to={`/patches/authors/${encodeURIComponent(author)}`}>{author}</Link>
      </div>
    );
  }
}

AuthorLink.propTypes = {
  author: PropTypes.string
}

export default CSSModules(AuthorLink, styles);
