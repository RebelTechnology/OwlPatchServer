// react-css-modules 4 for native ES classes.
//
// The library's CSSModules(Component, styles) subclasses a component class in ES5 style, by calling
// `Component.apply(this, arguments)`. That worked on the Babel 6 output the SPA used to be built into
// (classes compiled to functions) and throws "Class constructor ... cannot be invoked without 'new'" on
// the native classes Vite emits. This module is the same HOC for class components, written as a native
// subclass; stateless function components go through the library unchanged.
import { isValidElement } from 'react';
import hoistNonReactStatics from 'hoist-non-react-statics';
import CSSModules from 'react-css-modules/dist/index.js';
import linkClass from 'react-css-modules/dist/linkClass.js';
import makeConfiguration from 'react-css-modules/dist/makeConfiguration.js';

const isReactClass = (Component) =>
  typeof Component === 'function' &&
  Component.prototype &&
  typeof Component.prototype.render === 'function';

export default function cssModules(Component, defaultStyles, options) {
  if (!isReactClass(Component)) {
    return CSSModules(Component, defaultStyles, options);
  }

  const configuration = makeConfiguration(options);

  class WrappedComponent extends Component {
    render() {
      const renderResult = super.render();
      if (!renderResult || !isValidElement(renderResult)) {
        return renderResult === undefined ? null : renderResult;
      }
      const styles = (this.props && this.props.styles) || defaultStyles || {};
      return linkClass(renderResult, styles, configuration);
    }
  }

  WrappedComponent.displayName = Component.displayName || Component.name;
  return hoistNonReactStatics(WrappedComponent, Component);
}
