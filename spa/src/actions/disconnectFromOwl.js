import * as owl from 'lib/owlCmd';

// Disconnect the target device. When another device is connected, it becomes the target.
const disconnectFromOwl = () => {
  return () => {
    owl.pollStatusStop();
    owl.disconnect();
    if (owl.getConnectionIds().length) owl.pollStatus();
  }
};

export default disconnectFromOwl;
