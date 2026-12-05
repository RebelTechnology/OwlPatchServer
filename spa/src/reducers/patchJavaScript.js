const initialState = {
  isFetching: false,
  loadedPatch: null,
  error: ''
};

const patchJavaScript = (state = initialState, action) => {
  switch (action.type) {
    case 'REQUEST_PATCH_JAVASCRIPT':
      return {
        ...state,
        isFetching: true,
        loadedPatch: null,
        error: ''
      }
    case 'LOADED_PATCH_JAVASCRIPT':
      return {
        ...state,
        isFetching: false,
        loadedPatch: action.patchId
      }
    case 'FAILED_PATCH_JAVASCRIPT':
      return { ...initialState, error: action.message };

    case 'RESET_PATCH_JAVASCRIPT':
      return initialState;

    case 'RESET_WEB_AUDIO_PATCH':
      return initialState;

    default:
      return state;
  }
}

export default patchJavaScript;
