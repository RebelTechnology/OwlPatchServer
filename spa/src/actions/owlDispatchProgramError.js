import { dispatch } from '../index';

const owlDispatchProgramError = (programError, connectionId) => {
  dispatch({
    type: 'OWL_PROGRAM_ERROR_RECEIVED',
    programError,
    connectionId
  });
}

export default owlDispatchProgramError;
