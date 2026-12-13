import * as owl from 'lib/owlCmd';

import newDialog from './newDialog';

// Connect a device by the name of its MIDI port. Without a name, the only OWL-* port that is not connected
// yet; when there are several, the choice is put to the user (owlState.deviceChoice) and made with a name.
const connectToOwl = (portName) => {
  return (dispatch) => {
    dispatch({
      type: 'REQUEST_CONNECT_TO_OWL'
    });

    function res({ isConnected, midiInputs, midiOutputs, connectedMidiInputPort, connectedMidiOutputPort, connectionId, connectionName }) {
      dispatch({
        type: 'RECEIVE_CONNECTION_FROM_OWL',
        isConnected,
        midiInputs,
        midiOutputs,
        connectedMidiInputPort,
        connectedMidiOutputPort,
        connectionId,
        connectionName,
      });
      owl.pollStatus();
      owl.requestDevicePresets();
    };

    function rej(err) {
      dispatch({
        type: 'RECEIVE_CONNECTION_FROM_OWL',
        isConnected: false
      });
      console.error(err);
      dispatch(newDialog({
        header: 'Failed to Connect to OWL',
        isError: true,
        tabs: [{
          header: 'Error',
          isError: true,
          contents: 'Failed to Connect to OWL'
        }]
      }));
    };

    if (typeof portName === 'string') return owl.connect(portName).then(res, rej);

    return owl.detectDevices().then(names => {
      if (names.length > 1) {
        dispatch({ type: 'REQUEST_DEVICE_CHOICE', names });
        return undefined;
      }
      return owl.connect().then(res, rej);
    }, rej);
  }
}

export default connectToOwl;
