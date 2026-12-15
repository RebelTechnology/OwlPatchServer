import * as owl from 'lib/owlCmd';

const eraseDeviceStorage = () => {
  return (dispatch) => {

    dispatch({
      type: 'CLEAR_PRESET_LIST'
    });

    dispatch({
      type: 'CLEAR_RESOURCE_LIST'
    });

    owl.eraseDeviceStorage();

    owl.waitForDevice().then(result => {
      if (result.lost) return;
      owl.requestDevicePresets();
      owl.requestDeviceResources();
    });

  }
}

export default eraseDeviceStorage;
