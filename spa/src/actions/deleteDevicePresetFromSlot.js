import * as owl from 'lib/owlCmd';

const deleteDevicePresetFromSlot = slot => {
  return (dispatch) => {
    dispatch({
      type: 'CLEAR_PRESET_LIST'
    });

    owl.deleteDevicePresetFromSlot(slot);

    owl.waitForDevice().then(result => {
      if (!result.lost) owl.requestDevicePresets();
    });
  }
}

export default deleteDevicePresetFromSlot;
