import { dispatch } from '../index';

// A connected device went away; `targetId` is the connection that is the target now (null when none is left).
const owlDispatchConnectionLost = (connectionId, targetId) => {
  dispatch({
    type: 'OWL_CONNECTION_LOST',
    connectionId,
    targetId
  });
}

export default owlDispatchConnectionLost;
