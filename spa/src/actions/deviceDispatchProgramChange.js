import { dispatch } from '../index';

const deviceDispatchProgramChange = (slot, connectionId) => {
  dispatch({
    type: 'DEVICE_PROGRAM_CHANGE',
    slot,
    connectionId
  });
}

export default deviceDispatchProgramChange;
