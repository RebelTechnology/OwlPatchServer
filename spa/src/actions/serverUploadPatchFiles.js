import { apiRequest } from 'utils';

import newDialog from './newDialog';

const getFileErrors = (files) => {
  return files.reduce((prev,curr) => {
    if(curr.err){
      return prev + curr.name + ' : ' + curr.msg + '\n';
    }
  },'');
}

// Uploads source files to the API (DEL3). For an existing patch the files go to
// POST /api/patch/:id/files; for a patch that does not exist yet they go to POST /api/uploads,
// which answers a temporary directory (in each file's `path`) that the SPA stores in `github` and
// the API moves to the patch directory when the patch is saved (docs/api.md). Both answer
// { files: [{ name, path, err, msg }] }, `path` being the file's URL path, so it is stored as is
// (no more /wp-content/uploads/patch-files/ prefix). /api/uploads also answers a fileUploadToken: it
// is sent again with later uploads (same directory) and with POST /api/patches, so the API moves the
// files to the new patch and rewrites their URLs.
const serverUploadPatchFiles = (patchFileList, patchId, fileUploadToken) => {
  return (dispatch) => {
    dispatch({
      type: 'UPLOADING_PATCH_FILES'
    });

    const formData = new FormData();
    if(!patchId && fileUploadToken){
      formData.append('fileUploadToken', fileUploadToken);
    }
    for (var i = 0; i < patchFileList.length; i++) {
      // File.name is read-only. we need to clone the file and rename it to avoid server compilation problems.
      //
      const f = new File(
        [patchFileList[i]],
        patchFileList[i].name.replace(/[^a-z0-9\.\-]+/gi, '_'),
        { type: patchFileList[i].type }
      );

      if(f.toString() === '[object File]'){
        formData.append('files', f);
      }

      if(f.toString() === '[object Blob]'){
        formData.append('files', f, f.name);
      }
    }

    const path = patchId ? '/patch/' + patchId + '/files' : '/uploads';

    return apiRequest(path, {
      method: 'POST',
      body: formData
    })
      .then(response => {
        return response.json();
      })
      .then( response => {
        if (response.status >= 400) {
          throw new Error('bad server status: ' + response.status);
        }

        if(!response.files){
          throw new Error('no files returned from server');
        }

        const fileErrors = getFileErrors(response.files)
        if(fileErrors){
          throw new Error(fileErrors);
        } else {
          dispatch({
            type: 'PATCH_FILES_UPLOADED',
            files: response.files,
            fileUploadToken: patchId ? undefined : response.fileUploadToken
          });

          return {
            success: true
          };
        }
      }).catch((err) => {

        console.error && console.error(err);

        dispatch(newDialog({
          header: 'File Upload Error',
          isError: true,
          tabs: [{
            header: 'Error',
            isError: true,
            contents: err.message
          }]
        }));

        dispatch({
          type: 'ERROR_UPLOADING_PATCH_FILE'
        });

        return {
          error: err.message
        };
      });
  }
}

export default serverUploadPatchFiles;
