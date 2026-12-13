import { dispatch } from '../index';

const owlDispatchNoReply = connectionId => {
  dispatch({
    type: 'OWL_NO_REPLY',
    connectionId
  });
}

export default owlDispatchNoReply;
