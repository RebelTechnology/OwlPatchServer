import { dispatch } from '../index';
import { formatBytes } from '../utils';

const owlDispatchPatchStatus = (status, connectionId) => {
  let m = status.match(/CPU: (\d{1,3}%) Memory: (\d+)/);

  let s;
  let usage = null; // the numbers, for reporting a run
  if (m) {
    usage = { cpu: parseInt(m[1], 10), mem: parseInt(m[2], 10) };
    s = [
      ['CPU', m[1]],
      ['MEMORY', formatBytes(m[2]).string],
    ]
  } else {
    s = [['STATUS', status]] // a list of [label, value], as above
  }

  dispatch({
    type: 'OWL_PATCH_STATUS_RECEIVED',
    status: s,
    usage,
    connectionId,
  });
}

export default owlDispatchPatchStatus;
