import * as owl from 'lib/owlCmd';
import { devicePlatform } from 'lib/devicePlatform';

import newDialog from './newDialog';
import prepareDeviceBuild from './prepareDeviceBuild';

const loadAndRunPatchOnDevice = (patch) => {
  return (dispatch, getState) => {

    owl.pollStatusStop();

    dispatch({
      type: 'BEGIN_LOAD_PATCH_ON_TO_OWL',
      patchId: patch && patch._id
    });

    // The build for the target device's platform; an OWL3 build is compiled first when it does not exist.
    const platform = devicePlatform(getState().owlState) || 'OWL2';

    return dispatch(prepareDeviceBuild(patch, platform))
      .then(() => owl.loadAndRunPatchOnDevice(patch._id, platform))
      .then(result => {
      dispatch({
        type: 'COMPLETE_LOAD_PATCH_ON_TO_OWL',
        patchLoaded: true
      });
    }, (err) => {
      dispatch({
        type: 'COMPLETE_LOAD_PATCH_ON_TO_OWL',
        patchLoaded: false
      });
      console.error(err);
      dispatch(newDialog({
        header: 'Failed to load patch on to OWL',
        isError: true,
        tabs: [{
          header: 'Error',
          isError: true,
          contents: 'Failed to load patch to OWL' + (err && err.message ? ': ' + err.message : '')
        }]
      }));
    }).then(()=>{
      owl.pollStatus();
    })
  }
}

export default loadAndRunPatchOnDevice;
