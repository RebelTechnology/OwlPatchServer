import React, { useEffect, useRef } from 'react';
import PropTypes from 'prop-types';
import { createSelector } from '../../rack/selector.js';

// The drop-down of the rack's headers on a page of the SPA: a title button that shows the choice (or `text`) and a menu
// of the choices under it (rack/selector.js has the behaviour: mouse, touch and keyboard).
const Selector = ({ items, value, onChange, label, text, className, titleClass, menuClass, id, title }) => {
  const host = useRef(null);
  const api = useRef(null);
  const latest = useRef({});
  latest.current = { onChange };

  useEffect(() => {
    const doc = host.current.ownerDocument;
    const sel = createSelector({ document: doc, items, value, label, text, className, titleClass, menuClass, id, title,
      onChange: (v, item) => { if (latest.current.onChange) latest.current.onChange(v, item); } });
    api.current = sel;
    host.current.appendChild(sel.el);
    return () => { sel.destroy(); api.current = null; };
    // made once: the effects below keep it current
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // the items by content: a parent that builds the list on every render must not rebuild an open menu
  const key = JSON.stringify(items);
  useEffect(() => {
    api.current.setItems(items);
    api.current.value = value;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => {
    api.current.value = value;
    api.current.setText(text === undefined ? null : text);
  }, [value, text, key]);

  return <span className="selector-host" ref={host} />;
};

Selector.propTypes = {
  items: PropTypes.arrayOf(PropTypes.shape({
    value: PropTypes.oneOfType([PropTypes.string, PropTypes.number]).isRequired,
    label: PropTypes.string.isRequired,
    title: PropTypes.string,
    disabled: PropTypes.bool,
    group: PropTypes.string,
  })).isRequired,
  value: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
  onChange: PropTypes.func,
  label: PropTypes.string,
  text: PropTypes.string,
  className: PropTypes.string,
  titleClass: PropTypes.string,
  menuClass: PropTypes.string,
  id: PropTypes.string,
  title: PropTypes.string,
};

export default Selector;
