import { webAudio } from 'lib';

import {
  API_END_POINT,
} from 'constants';

import newDialog from './newDialog';

const fetchPatchJavaScriptFile = (patch) => {
  return (dispatch) => {
    dispatch({
      type: 'REQUEST_PATCH_JAVASCRIPT'
    });
    // The build is fetched as text and run inside an AudioWorklet (lib/webAudio), not loaded as a script.
    return fetch(API_END_POINT + '/builds/'+ patch._id +'?format=js&download=0&cachebust='+ new Date().getTime())
      .then(res => {
        if(!res.ok) throw new Error('HTTP ' + res.status);
        return res.text();
      })
      .then(source => {
        webAudio.setPatchSource(source);
        dispatch({
          type: 'LOADED_PATCH_JAVASCRIPT',
          isFetching: false,
          patchId: patch._id
        });
      }).catch(err => {
        console.error(err);

        dispatch({
          type: 'RESET_PATCH_JAVASCRIPT'
        });

        dispatch(newDialog({
          header: 'Error trying to run the patch',
          isError: true,
          tabs: [{
            header: 'Error',
            isError: true,
            contents: 'Darn it there was an Error trying to load or run this patch in the browser.'
          }]
        }));
      })
  }
}

export default fetchPatchJavaScriptFile;
