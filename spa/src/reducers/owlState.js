import { nextAvailableSlot } from 'utils';

// What one connected device reports. Every connection has its own copy; the same fields at the top of the
// state mirror the target device, so what reads them (load, store, stats) uses the target.
const initialDevice = {
  activePresetSlot: null,
  nextAvailableSlot: null,
  firmWareVersion: null,
  status: null,
  // { cpu (percent), mem (bytes) } from the last status message of the device that had them.
  usage: null,
  param: null,
  programMessage: null,
  programError: null,
  // True when the device answered none of the app's requests, on any MIDI channel.
  noReply: false,
  presets: [],
  resources: [],
  uuid: null,
  // The settings the device reported, by their two-letter names (lib/deviceSettings.js); empty until it answers.
  // Settings the device cannot report are never in it.
  settings: {},
  // The build platform the user said this device is (OWL2 or OWL3), when its names do not tell.
  platform: null
};
const deviceFields = Object.keys(initialDevice);

const pickDevice = source => deviceFields.reduce((device, key) => { device[key] = source[key]; return device; }, {});

const initialState = {
  isConnected: false,
  midiInputs: null,
  midiOutputs: null,
  connectedMidiInputPort: null,
  connectedMidiOutputPort: null,
  isRequesting: false,
  // The names of the detected devices while the user is asked which to connect to; otherwise null.
  deviceChoice: null,
  patchIsLoading: false,
  patchLoaded: false,
  patchIsStoring: false,
  patchStoredSuccess: false,
  // The patch a Load or Store was last tried with, and the device it was tried on: the Play tab asks whether the
  // patch runs only after that.
  triedPatchId: null,
  triedTargetId: null,
  // The connected devices: { id, name, connectedMidiInputPort, connectedMidiOutputPort, ...device fields },
  // and the id of the one that commands go to.
  connections: [],
  targetId: null,
  ...initialDevice
};

// The reply of a device to a request, applied to the device it came from.
const deviceReducer = (device, action) => {
  switch (action.type) {
    case 'DEVICE_PROGRAM_CHANGE':
      return {
        activePresetSlot: action.slot,
        programError: null,
        programMessage: null,
        status: null,
        usage: null,
        presets: (action.slot === 0) ? device.presets : device.presets.filter(preset => preset.slot !== 0),
        nextAvailableSlot: nextAvailableSlot(device.presets),
      }
    case 'DEVICE_CONTROL_CHANGE':
      return { param: action.param }
    case 'CLEAR_PRESET_LIST':
      return { presets: [], activePresetSlot: null }
    case 'CLEAR_RESOURCE_LIST':
      return { resources: [] }
    case 'DEVICE_PRESET_RECEIVED':
      return {
        presets: [
          ...device.presets.filter(preset => preset.slot !== action.slot),
          { name: action.name, slot: action.slot, size: action.size }
        ],
        nextAvailableSlot: nextAvailableSlot(device.presets),
      };
    case 'DEVICE_RESOURCE_RECEIVED':
      return {
        resources: [
          ...device.resources.filter(resource => resource.slot !== action.slot),
          { name: action.name, slot: action.slot, size: action.size }
        ]
      };
    case 'DEVICE_SETTING_RECEIVED':
      return { settings: { ...device.settings, [action.name]: action.value } };
    case 'CLEAR_DEVICE_SETTINGS':
      return { settings: {} };
    case 'SET_DEVICE_PLATFORM':
      return { platform: action.platform };
    case 'DEVICE_UUID_RECEIVED':
      return { uuid: action.uuid };
    case 'OWL_FIRMWARE_VERSION_RECEIVED':
      return { firmWareVersion: action.firmWare, noReply: false }
    case 'OWL_NO_REPLY':
      return { noReply: true }
    case 'OWL_PATCH_STATUS_RECEIVED':
      return { status: action.status, usage: action.usage || null, nextAvailableSlot: nextAvailableSlot(device.presets) }
    case 'OWL_PROGRAM_MESSAGE_RECEIVED':
      return { programMessage: action.programMessage }
    case 'OWL_PROGRAM_ERROR_RECEIVED':
      return { programError: action.programError }
    default:
      return null;
  }
};

// Copy the target connection's device fields to the top of the state.
const mirrorTarget = state => {
  const target = state.connections.find(c => c.id === state.targetId);
  if (!target) return { ...state, targetId: null, isConnected: false, ...initialDevice };
  return {
    ...state,
    ...pickDevice(target),
    isConnected: true,
    connectedMidiInputPort: target.connectedMidiInputPort,
    connectedMidiOutputPort: target.connectedMidiOutputPort
  };
};

const owlState = (state = initialState, action) => {
  switch (action.type) {
    case 'REQUEST_CONNECT_TO_OWL':
      return {
        ...state,
        isRequesting: true,
        deviceChoice: null
      }
    case 'REQUEST_DEVICE_CHOICE':
      return { ...state, isRequesting: false, deviceChoice: action.names };
    case 'CANCEL_DEVICE_CHOICE':
      return { ...state, deviceChoice: null };
    case 'RECEIVE_CONNECTION_FROM_OWL': {
      if (!action.isConnected || action.connectionId === undefined) {
        // A failed attempt leaves the devices that are connected as they were.
        return { ...state, isRequesting: false, isConnected: state.connections.length > 0 };
      }
      const connection = {
        ...initialDevice,
        id: action.connectionId,
        name: action.connectionName || (action.connectedMidiInputPort && action.connectedMidiInputPort.name),
        connectedMidiInputPort: action.connectedMidiInputPort,
        connectedMidiOutputPort: action.connectedMidiOutputPort
      };
      return mirrorTarget({
        ...state,
        isRequesting: false,
        midiInputs: action.midiInputs,
        midiOutputs: action.midiOutputs,
        // A device that connects again replaces its old entry. The newest connection is the target.
        connections: [...state.connections.filter(c => c.id !== connection.id), connection],
        targetId: connection.id
      });
    }
    case 'SELECT_TARGET_DEVICE':
      if (!state.connections.some(c => c.id === action.targetId)) return state;
      return mirrorTarget({ ...state, targetId: action.targetId });
    case 'OWL_CONNECTION_LOST':
      return mirrorTarget({
        ...state,
        connections: state.connections.filter(c => c.id !== action.connectionId),
        targetId: action.targetId
      });
    case 'SELECT_MIDI_INPUT_PORT_SUCCESS':
      return {
        ...state,
        connectedMidiInputPort: action.connectedMidiInputPort
      }
    case 'SELECT_MIDI_OUTPUT_PORT_SUCCESS':
      return {
        ...state,
        connectedMidiOutputPort: action.connectedMidiOutputPort
      }
    case 'BEGIN_LOAD_PATCH_ON_TO_OWL':
      return {
        ...state,
        triedPatchId: action.patchId || null,
        triedTargetId: state.targetId,
        patchIsLoading: true,
        patchLoaded: false
      }
    case 'BEGIN_LOAD_RESOURCE_ON_TO_OWL':
      return {
        ...state,
        resourceIsLoading: true,
        resourceLoaded: false
      }
    case 'COMPLETE_LOAD_PATCH_ON_TO_OWL':
      return {
        ...state,
        patchIsLoading: false,
        patchLoaded: action.patchLoaded
      }
    case 'COMPLETE_LOAD_RESOURCE_ON_TO_OWL':
      return {
        ...state,
        resourceIsLoading: false,
        resourceLoaded: action.resourceLoaded
      }
    case 'STORE_PATCH_ON_DEVICE_REQUEST':
      return {
        ...state,
        triedPatchId: action.patchId || null,
        triedTargetId: state.targetId,
        patchIsStoring: true,
        patchStoredSuccess: false
      };
    case 'STORE_PATCH_ON_DEVICE_ERROR':
      return {
        ...state,
        patchIsStoring: false,
        patchStoredSuccess: false
      };
    case 'STORE_PATCH_ON_DEVICE_SUCCESS':
      return {
        ...state,
        patchIsStoring: false,
        patchStoredSuccess: true
      };
    default: {
      const id = action.connectionId !== undefined ? action.connectionId : state.targetId;
      const connection = state.connections.find(c => c.id === id);
      if (!connection) {
        // Nothing connected yet: keep the reply with the top-level device fields.
        const change = deviceReducer(state, action);
        return change ? { ...state, ...change } : state;
      }
      const change = deviceReducer(connection, action);
      if (!change) return state;
      return mirrorTarget({
        ...state,
        connections: state.connections.map(c => c === connection ? { ...c, ...change } : c)
      });
    }
  }
}

export default owlState;
