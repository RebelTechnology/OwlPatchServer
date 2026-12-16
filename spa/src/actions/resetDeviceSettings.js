import * as owl from 'lib/owlCmd';

// Return the device's settings to the firmware's defaults, then read them again.
const resetDeviceSettings = () => {
  return (dispatch) => {
    dispatch({ type: 'CLEAR_DEVICE_SETTINGS' });

    owl.resetDeviceSettings();

    return owl.waitForDevice().then(result => {
      if (!result.lost) owl.requestDeviceSettings();
      return result;
    });
  }
}

export default resetDeviceSettings;
