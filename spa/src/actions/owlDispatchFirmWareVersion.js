import { dispatch } from '../index';

const owlDispatchFirmWareVersion = (firmWare, connectionId) => {
  dispatch({
    type: 'OWL_FIRMWARE_VERSION_RECEIVED',
    firmWare,
    connectionId
  });
}

export default owlDispatchFirmWareVersion;
