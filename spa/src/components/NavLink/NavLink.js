import React, { Component } from 'react';
import PropTypes from 'prop-types';
import ReactDom from 'react-dom';
import { Link } from 'react-router-dom';
import CSSModules from 'react-css-modules';
import styles from './NavLink.module.css';
import { Icon } from 'components';

class NavLink extends Component {
  isActiveLink(){
    const { target, location } = this.props;
    return location.pathname.indexOf(target) > -1;
  }
  render(){
    const { target, children, icon, onClick } = this.props;
    const to = target.charAt(0) === '/' ? target : '/' + target;
    return (
      <Link
        to={to}
        styleName="nav-link"
        onClick={ onClick }
        style={{
          opacity: this.isActiveLink() ? 1 : 0.5,
          // a link without an icon: the text sits where the icon labels do
          paddingTop: icon ? undefined : 47
        }}
      >
        {icon && <Icon size={40} color={true ? '#fff' : '#fff'} textPosition="bottom" name={icon} />}
        {children}
      </Link>
    );
  }
}

NavLink.propTypes = {
  icon: PropTypes.string,
  children: PropTypes.node,
  target: PropTypes.string.isRequired,
  className: PropTypes.string
};

NavLink.defaultProps = {
  onClick: () => {}
};

export default  CSSModules(NavLink, styles);
