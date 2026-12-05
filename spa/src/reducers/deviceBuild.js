// The build a patch needs for the connected device, while it is made: { [patchId + ':' + platform]: entry },
// entry { state: 'compiling'|'ready'|'failed'|'unavailable', detail, message }. `detail` is the job's own
// state (queued, compiling, waiting).
const deviceBuild = (state = {}, action) => {
  switch (action.type) {
    case 'DEVICE_BUILD_STATE':
      return {
        ...state,
        [action.patchId + ':' + action.platform]: { state: action.state, detail: action.detail, message: action.message }
      };
    default:
      return state;
  }
};

export default deviceBuild;
