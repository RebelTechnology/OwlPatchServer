import * as owl from 'lib/owlCmd';

import newDialog from './newDialog';

// Connect a device by the name of its MIDI port; without a name, the first OWL-* port.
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

    return owl.connect(typeof portName === 'string' ? portName : undefined).then(res, rej);
  }
}

export default connectToOwl;
