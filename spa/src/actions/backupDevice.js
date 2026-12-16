import * as owl from 'lib/owlCmd';
import { backupFiles, downloadBackup } from 'lib/deviceBackup';

import newDialog from './newDialog';

// Read every patch and resource the device lists into a zip file and download it. `onProgress(done, total)` is
// called as each one arrives. Resolves with the number of files; on failure shows a dialog and resolves with 0.
const backupDevice = (onProgress = () => {}) => {
  return (dispatch, getState) => {
    const { presets, resources } = getState().owlState;

    owl.pollStatusStop();

    return backupFiles(presets, resources, owl.readDeviceSlot, onProgress)
      .then(files => {
        downloadBackup(files);
        return files.length;
      })
      .catch(err => {
        console.error(err);
        dispatch(newDialog({
          header: 'Failed to back up the device',
          isError: true,
          tabs: [{ header: 'Error', isError: true, contents: 'Failed to back up the device' + (err && err.message ? ': ' + err.message : '') }]
        }));
        return 0;
      })
      .then(count => {
        owl.pollStatus();
        return count;
      });
  }
}

export default backupDevice;
