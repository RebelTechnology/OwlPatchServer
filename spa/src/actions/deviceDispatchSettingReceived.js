import { dispatch } from '../index';

const deviceDispatchSettingReceived = ({ name, value }, connectionId) => {
  dispatch({
    type: 'DEVICE_SETTING_RECEIVED',
    name,
    value,
    connectionId,
  });
}

export default deviceDispatchSettingReceived;
