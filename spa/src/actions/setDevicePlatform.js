// The user says which platform the target device is (OWL2 or OWL3), when it cannot be told from its names.
const setDevicePlatform = platform => ({ type: 'SET_DEVICE_PLATFORM', platform });

export default setDevicePlatform;
