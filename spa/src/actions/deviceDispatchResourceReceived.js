import { dispatch } from '../index';
import { formatBytes } from '../utils';

const deviceDispatchResourceReceived = ({ slot, name, size }, connectionId) => {
  dispatch({
    type: 'DEVICE_RESOURCE_RECEIVED',
    slot,
    name,
    size: formatBytes(size).string,
    connectionId,
  });
}

export default deviceDispatchResourceReceived;
