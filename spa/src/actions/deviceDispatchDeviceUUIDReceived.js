import { dispatch } from '../index';

const deviceDispatchDeviceUUIDReceived = (uuid, connectionId) => {
  dispatch({
    type: 'DEVICE_UUID_RECEIVED',
    uuid,
    connectionId
  });
}

export default deviceDispatchDeviceUUIDReceived;
