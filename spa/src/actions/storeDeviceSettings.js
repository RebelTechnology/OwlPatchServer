import * as owl from 'lib/owlCmd';

// Write the device's settings to its flash. The device does not acknowledge; the next stats answer shows it is
// ready again, and it records an error there if the write failed.
const storeDeviceSettings = () => {
  return () => {
    owl.pollStatusStop();
    owl.storeDeviceSettings();

    return owl.waitForDevice().then(result => {
      owl.pollStatus();
      return result;
    });
  }
}

export default storeDeviceSettings;
