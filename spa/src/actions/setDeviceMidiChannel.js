import * as owl from 'lib/owlCmd';

import newDialog from './newDialog';

// direction: 'input' or 'output'. The channel is -1 for omni, else 0 to 15.
const setDeviceMidiChannel = (direction, channel) => {
  return (dispatch) => {
    const send = direction === 'output' ? owl.setMidiOutputChannel : owl.setMidiInputChannel;

    return send(channel).catch(err => {
      console.error(err);
      dispatch(newDialog({
        header: 'Failed to change the MIDI channel',
        isError: true,
        tabs: [{ header: 'Error', isError: true, contents: err && err.message ? err.message : String(err) }]
      }));
    });
  }
}

export default setDeviceMidiChannel;
