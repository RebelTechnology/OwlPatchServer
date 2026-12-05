import * as owl from 'lib/owlCmd';

// Choose which connected device load, store, stats and the rest are sent to.
const selectTargetDevice = (id) => {
  return (dispatch) => {
    if (!owl.setTarget(id)) return;

    dispatch({
      type: 'SELECT_TARGET_DEVICE',
      targetId: id
    });

    owl.pollStatus();
  }
};

export default selectTargetDevice;
