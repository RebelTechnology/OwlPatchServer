import React from 'react';
import PropTypes from 'prop-types';
import { useInRouterContext, useNavigate } from 'react-router-dom';
import { queueRackAdd } from '../RackPage/AddToRack';

// RACK, in the Play tab's button row between RECORD and SHARE: what Add to rack does on the About tab. It queues the
// patch for the Rack page and opens the rack. Off, with its reason, when the patch has no web build.
const Button = ({ patch, open }) => {
  const off = !patch.jsAvailable;
  return (
    <button
      type="button"
      className="rack-button"
      disabled={off}
      title={off ? 'This patch has no web build, which the rack plays' : 'Add this patch to the Rack page, after its devices'}
      onClick={() => { queueRackAdd(patch); open('/rack'); }}>
      RACK
    </button>
  );
};

Button.propTypes = { patch: PropTypes.object.isRequired, open: PropTypes.func.isRequired };

const Routed = ({ patch }) => <Button patch={patch} open={useNavigate()} />;
Routed.propTypes = { patch: PropTypes.object.isRequired };

const RackButton = ({ patch }) => (
  useInRouterContext() ? <Routed patch={patch} /> : <Button patch={patch} open={to => window.location.assign(to)} />
);

RackButton.propTypes = { patch: PropTypes.object.isRequired };

export default RackButton;
