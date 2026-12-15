import * as owl from 'lib/owlCmd';

const resetDevice = () => {
  return (dispatch) => {

    dispatch({
      type: 'CLEAR_PRESET_LIST'
    });

    owl.resetDevice();

    owl.waitForDevice().then(result => {
      if (!result.lost) owl.requestDevicePresets();
    });

  }
}

export default resetDevice;
