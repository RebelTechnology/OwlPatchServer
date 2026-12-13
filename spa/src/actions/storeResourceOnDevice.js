import * as owl from 'lib/owlCmd';

import newDialog from './newDialog';

const storeResourceOnDevice = (file) => {
  return (dispatch, getState) => {
    const countError = owl.resourceCountError(getState().owlState.resources, file.name);

    if (countError) {
      dispatch(newDialog({
        header: 'Failed to load resource on to OWL',
        isError: true,
        tabs: [{ header: 'Error', isError: true, contents: countError }]
      }));
      return Promise.resolve();
    }

    owl.pollStatusStop();

    dispatch({
      type: 'BEGIN_LOAD_RESOURCE_ON_TO_OWL'
    });

    return owl.storeResourceOnDevice(file)
      .then(
        result => {
          dispatch({
            type: 'COMPLETE_LOAD_RESOURCE_ON_TO_OWL',
            resourceLoaded: true
          });

          dispatch({ type: 'CLEAR_RESOURCE_LIST' });
          owl.requestDeviceResources();
        },
        err => {
          dispatch({
            type: 'COMPLETE_LOAD_RESOURCE_ON_TO_OWL',
            resourceLoaded: false
          });

          console.error(err);

          dispatch(newDialog({
            header: 'Failed to load resource on to OWL',
            isError: true,
            tabs: [{
              header: 'Error',
              isError: true,
              contents: 'Failed to load resource to OWL' + (err && err.message ? ': ' + err.message : '')
            }]
          }));
        }
      )
      .then(owl.pollStatus);
  }
}

export default storeResourceOnDevice;
