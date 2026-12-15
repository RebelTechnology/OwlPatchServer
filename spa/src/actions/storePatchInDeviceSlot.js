import * as owl from 'lib/owlCmd';

import { devicePlatform } from 'lib/devicePlatform';

import newDialog from './newDialog';
import prepareDeviceBuild from './prepareDeviceBuild';

const storePatchInDeviceSlot = (patch, slot) => {
  return (dispatch, getState) => {
    owl.pollStatusStop();

    dispatch({
      type: 'STORE_PATCH_ON_DEVICE_REQUEST',
      patchId: patch && patch._id
    });

    const platform = devicePlatform(getState().owlState) || 'OWL2';

    return dispatch(prepareDeviceBuild(patch, platform))
      .then(() => owl.storePatchInDeviceSlot(patch._id, slot, platform)).then(() => {

      dispatch({
        type: 'STORE_PATCH_ON_DEVICE_SUCCESS'
      });

      owl.requestDevicePresets();
      owl.pollStatus();

    }).catch(err => {

      dispatch({
        type: 'STORE_PATCH_ON_DEVICE_ERROR'
      });

      console.error(err);

      dispatch(newDialog({
        header: 'Failed to store patch device',
        isError: true,
        tabs: [{
          header: 'Error',
          isError: true,
          contents: 'Failed to store the patch on the device' + (err && err.message ? ': ' + err.message : '')
        }]
      }));

      owl.pollStatus();

    });
  }
}

export default storePatchInDeviceSlot;
