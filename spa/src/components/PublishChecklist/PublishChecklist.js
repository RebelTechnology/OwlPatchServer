import React from 'react';
import PropTypes from 'prop-types';

// What a private patch needs before it can be published (DEL10): one line per check, ticked when it passes.
// `checks` is the result of publishChecks (lib/publishCheck.js).
const PublishChecklist = ({ checks }) => {
  const done = checks.every(check => check.ok);
  return (
    <div id="publish-checklist" className={done ? 'publish-checklist ok' : 'publish-checklist incomplete'}
         style={{ color: '#fff', textAlign: 'left', fontSize: '14px', margin: '5px 10px' }}>
      <div>{done ? 'Ready to publish' : 'To publish this patch it needs:'}</div>
      <ul style={{ listStyle: 'none', margin: '5px 0', padding: 0 }}>
        {checks.map(check => (
          <li key={check.id} data-check={check.id} data-ok={String(check.ok)}>
            <span aria-hidden="true">{check.ok ? '\u2714 ' : '\u2718 '}</span>
            {check.label}
          </li>
        ))}
      </ul>
    </div>
  );
};

PublishChecklist.propTypes = {
  checks: PropTypes.arrayOf(PropTypes.shape({
    id: PropTypes.string,
    label: PropTypes.string,
    ok: PropTypes.bool
  })).isRequired
};

export default PublishChecklist;
