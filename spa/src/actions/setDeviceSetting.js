import * as owl from 'lib/owlCmd';
import { REPORTED_NAMES } from 'lib/deviceSettings';

import newDialog from './newDialog';

// Send one setting to the device by its two-letter name. A setting the device reports is asked for again, so the
// page shows what the device holds; the others have no value to show.
const setDeviceSetting = (name, value) => {
  return (dispatch) => {
    return owl.sendSetting(name, value)
      .then(() => {
        if (REPORTED_NAMES.includes(name)) owl.requestDeviceSettings();
      })
      .catch(err => {
        console.error(err);
        dispatch(newDialog({
          header: 'Failed to change the device setting',
          isError: true,
          tabs: [{ header: 'Error', isError: true, contents: err && err.message ? err.message : String(err) }]
        }));
      });
  }
}

export default setDeviceSetting;
