import * as openWareMidi from './openWareMidi';

import * as midiClient from './midiClient';
import crc32 from './crc32';
import { parseConfiguration, configurationMessage } from './deviceSettings';

import { API_END_POINT } from 'constants';

import {
	deviceDispatchPresetReceived,
	deviceDispatchResourceReceived,
	deviceDispatchDeviceUUIDReceived,
	deviceDispatchProgramChange,
	deviceDispatchControlChange,
	deviceDispatchSettingReceived,
	owlDispatchPatchStatus,
	owlDispatchFirmWareVersion,
	owlDispatchProgramMessage,
	owlDispatchProgramError,
	owlDispatchConnectionLost,
	owlDispatchNoReply
} from 'actions';

const {
	MIDI_SYSEX_MANUFACTURER,
	MIDI_SYSEX_OMNI_DEVICE,
	OpenWareMidiSysexCommand,
	OpenWareMidiControl,
	MIN_PATCH_SLOT,
	MAX_PATCH_SLOT,
	MAX_PATCH_SIZE,
	MAX_RESOURCE_SIZE,
	MAX_RESOURCES,
	isPatchSlot
} = openWareMidi;

const MAX_RESOURCE_NAME_LENGTH = 15;

const formatSize = bytes => bytes % 1024 === 0 ? `${bytes / 1024} KiB` : `${bytes} bytes`;

let DEBUG = true;

function log() {
	if (DEBUG) console.log(...arguments);
};

function getStringFromSysex(data, startOffset, endOffset) {
	let str = "";

	for (let i=startOffset; i<(data.length-endOffset) && data[i] != 0x00; ++i)
		str += String.fromCharCode(data[i]);

	return str;
};

function decodeInt(x) {
	const msb = x[0];
	let y = x[1] << 24;

	y += x[2] << 16;
	y += x[3] << 8;
	y += x[4] << 0;
	y += (msb & 0x01) ? 0x80000000 : 0;
	y += (msb & 0x02) ? 0x800000 : 0;
	y += (msb & 0x04) ? 0x8000 : 0;
	y += (msb & 0x08) ? 0x80 : 0;

	return y;
};

function encodeInt(x) {
	return [
		((x&0x80000000)?1:0) | ((x&0x800000)?2:0) | ((x&0x8000)?4:0) | ((x&0x80)?8:0),
		(x>>24) & 0x7f, (x>>16) & 0x7f, (x>>8) & 0x7f, (x>>0) & 0x7f
	];
};

// Groups of up to 7 bytes, each after a header byte that holds their top bits. A group with no bytes has no header.
function encodeSysexData(data) {
	log("encoding", data.length, "bytes");

	const sysex = [];

	for (let start = 0; start < data.length; start += 7) {
		const count = Math.min(7, data.length - start);
		let header = 0;

		sysex.push(0);
		for (let k = 0; k < count; k++) {
			header |= (data[start + k] >> 7) << k;
			sysex.push(data[start + k] & 0x7F);
		}
		sysex[sysex.length - count - 1] = header;
	}

	return sysex;
};

function packageSysexData(raw) {
	const data = encodeSysexData(raw);
	const chunks = [];
	let i = 0;

	// all messages must have message index
	// first message contains data length
	let packageIndex = 0;
	let msg = [
		0xf0,
		MIDI_SYSEX_MANUFACTURER,
		MIDI_SYSEX_OMNI_DEVICE,
		OpenWareMidiSysexCommand.SYSEX_FIRMWARE_UPLOAD
	];
	msg = msg.concat(encodeInt(packageIndex++));
	msg = msg.concat(encodeInt(raw.length));

	msg.push(0xf7);

	chunks.push(msg);

	while (i < data.length) {
		msg = [
			0xf0,
			MIDI_SYSEX_MANUFACTURER,
			MIDI_SYSEX_OMNI_DEVICE,
			OpenWareMidiSysexCommand.SYSEX_FIRMWARE_UPLOAD
		];
		msg = msg.concat(encodeInt(packageIndex++));

		let j = msg.length;
		for (; j<249 && i<data.length; ++j)
			msg[j] = data[i++];

		msg[j] = 0xf7;
		chunks.push(msg);
	}

	msg = [
		0xf0,
		MIDI_SYSEX_MANUFACTURER,
		MIDI_SYSEX_OMNI_DEVICE,
		OpenWareMidiSysexCommand.SYSEX_FIRMWARE_UPLOAD
	];
	msg = msg.concat(encodeInt(packageIndex++));

	const checksum = crc32(raw);
	log("Checksum:", checksum);
	msg = msg.concat(encodeInt(checksum));
	msg.push(0xf7);
	chunks.push(msg);

	return chunks;
};

// `connectionId` names the connection the message came from; without it the target device is meant.
export function systemCalls(data, connectionId) {
	if (!(data.length > 3
				&& data[0] == 0xF0
				// && data[2] == MIDI_SYSEX_OMNI_DEVICE
				&& data[1] == MIDI_SYSEX_MANUFACTURER)) return;

	switch(data[3]) {
	case OpenWareMidiSysexCommand.SYSEX_PRESET_NAME_COMMAND: {
		const name = getStringFromSysex(data, 5, 1);
		const slot = data[4];
		const size = data.length > 5+6+name.length ? decodeInt(data.slice(6+name.length)) : 0;
		const crc = data.length > 5+5+6+name.length ? decodeInt(data.slice(5+6+name.length)) : 0;

		deviceDispatchPresetReceived({ slot, name, size, crc }, connectionId);
		log("preset received:", slot, "name: ", name, "size:", size, "CRC:", "0x"+crc.toString(16));

		break;
	}

	case OpenWareMidiSysexCommand.SYSEX_RESOURCE_NAME_COMMAND: {
		const name = getStringFromSysex(data, 5, 1);
		const slot = data[4];
		const size = data.length > 5+6+name.length ? decodeInt(data.slice(6+name.length)) : 0;

		deviceDispatchResourceReceived({ slot, name, size }, connectionId);
		log("resource received:", name, "slot:", slot, "size:", size);

		break;
	}

	case OpenWareMidiSysexCommand.SYSEX_CONFIGURATION_COMMAND: {
		const setting = parseConfiguration(data);

		if (setting) {
			deviceDispatchSettingReceived(setting, connectionId);
			log('setting received:', setting.name, setting.value);
		} else {
			log('Unreadable configuration message:', data);
		}

		break;
	}

	case OpenWareMidiSysexCommand.SYSEX_FIRMWARE_UPLOAD:
		receiveSlotData(data, connectionId);
		break;

	case OpenWareMidiSysexCommand.SYSEX_PARAMETER_NAME_COMMAND: {
		const parameter_map = [' ', 'a', 'b', 'c', 'd', 'e'];
		const name = getStringFromSysex(data, 5, 1);
		const pid = data[4]+1;

		log("parameter", name, "PID:", pid);

		break;
	}

	case OpenWareMidiSysexCommand.SYSEX_PROGRAM_STATS: {
		const msg = getStringFromSysex(data, 4, 1);

		log('PATCH STATUS:', msg);
		owlDispatchPatchStatus(msg, connectionId);
		settleStatusWaiters(connectionId, { status: msg });

		break;
	}

	case OpenWareMidiSysexCommand.SYSEX_FIRMWARE_VERSION: {
		const msg = getStringFromSysex(data, 4, 1);

		owlDispatchFirmWareVersion(msg, connectionId);
		log('FIRMWARE VERSION:', msg);

		break;
	}

	case OpenWareMidiSysexCommand.SYSEX_PROGRAM_MESSAGE: {
		const msg = getStringFromSysex(data, 4, 1);

		owlDispatchProgramMessage(msg, connectionId)
		console.log('PROGRAM MESSAGE:', msg);

		break;
	}

	case OpenWareMidiSysexCommand.SYSEX_PROGRAM_ERROR: {
		const msg = getStringFromSysex(data, 4, 1);

		owlDispatchProgramError(msg, connectionId)
		log('PROGRAM ERROR:', msg);
		settleStatusWaiters(connectionId, { error: msg });

		break;
	}

	case OpenWareMidiSysexCommand.SYSEX_DEVICE_ID: {
		const msg = getStringFromSysex(data, 4, 1);

		deviceDispatchDeviceUUIDReceived(msg, connectionId);
		log('DEVICE UUID:', msg);

		break;
	}

	case OpenWareMidiSysexCommand.SYSEX_DEVICE_STATS: {
		const msg = getStringFromSysex(data, 4, 1);

		owlDispatchProgramMessage(msg, connectionId)
		log('DEVICE STATS:', msg);

		break;
	}

	default: {
		log('Unhandled SYSEX DEVICE event:', data);
		break;
	}
	}
};

// The device acts on control, program and note messages only on its input channel (omni by default), so they are
// sent on the channel found for the device the port belongs to. SysEx does not depend on the channel.
function channelOf(output) {
	for (const connection of connections.values())
		if (connection.output === output) return connection.channel;
	return 0;
};

function onChannel(data, output) {
	return data[0] < 0xF0 ? [(data[0] & 0xF0) | channelOf(output), ...Array.prototype.slice.call(data, 1)] : data;
};

function midi(data, msg) {
	const output = midiClient.output;

	if (typeof msg === 'string')
		log(msg);
	else if (msg !== undefined)
		log(...msg);

	if (!(output instanceof MIDIOutput))
		throw new Error(`owlCmd.run: expected output to be a MIDIOutput. It is '${typeof output}'`);

	output.send(onChannel(data, output), 0);
};

function messageHandler(event, connectionId) {
	const data = event.data;
	const connection = connections.get(connectionId);
	if (connection) connection.replied = true;

	switch (data[0] & 0xF0) {
	case 0x80:
		log('received noteOff:', data[1], 'velocity:', data[2]);

		deviceDispatchControlChange(data, connectionId);
		break;

	case 0x90:
		if (data[2] === 0)
			log('received noteOff:', data[1], 'velocity:', data[2]);
		else
			log('received noteOn:', data[1], 'velocity:', data[2]);

		deviceDispatchControlChange(data, connectionId);

		break;

	case 0xB0:
		log("received CC ", data[1], "/", data[2]);
		deviceDispatchControlChange(data, connectionId);
		break;

	case 0xC0:
		log("received PC ", data[1]);
		deviceDispatchProgramChange(data[1], connectionId);
		break;

	case 0xF0:
		systemCalls(data, connectionId);
		break;

	default:
		break;
	}
};

// The device does not acknowledge an upload, a store, a save or a run. What it records goes into its program
// stats: a normal reply when it has no error, else an error message (SysEx 0x30). A caller that has sent
// such a command asks for the stats until they come, for at most STATUS_WAIT_MS. A device that is busy writing
// flash may not answer a request, so the request is repeated every STATUS_RETRY_MS.
const STATUS_WAIT_MS = 5000;
const STATUS_RETRY_MS = 500;

const statusWaiters = new Map();

function settleStatusWaiters(connectionId, result) {
	const id = connectionId !== undefined ? connectionId : targetId;
	const waiters = statusWaiters.get(id);
	if (waiters) Array.from(waiters).forEach(settle => settle(result));
};

// Resolves with { status } for a normal reply, { error } for an error reply, { timeout: true } when none came in
// time and { lost: true } when the device went away.
function requestStatus(timeoutMs = STATUS_WAIT_MS) {
	const id = targetId;
	const connection = connections.get(id);

	return new Promise(resolve => {
		if (!connection) {
			resolve({ lost: true });
			return;
		}

		let retry, limit, settled = false;
		const settle = result => {
			settled = true;
			window.clearTimeout(retry);
			window.clearTimeout(limit);
			statusWaiters.get(id).delete(settle);
			resolve(result);
		};
		const ask = () => {
			requestFrom(connection.output, OpenWareMidiSysexCommand.SYSEX_PROGRAM_STATS);
			if (settled) return;
			retry = window.setTimeout(ask, STATUS_RETRY_MS);
		};

		if (!statusWaiters.has(id)) statusWaiters.set(id, new Set());
		statusWaiters.get(id).add(settle);
		limit = window.setTimeout(() => settle({ timeout: true }), timeoutMs);
		ask();
	});
};

// After the last message of a transfer and its store, save or run command: resolves when the device answers
// with normal stats, and rejects with the device's own message when it answers with an error. The device writes
// flash in the background, so this confirms that it took the data and the command, not that the flash write ended.
function confirmTransfer() {
	return requestStatus().then(result => {
		if (result.error) throw new Error(result.error);
		if (result.lost) throw new Error('The device was disconnected before it confirmed.');
		if (result.timeout)
			throw new Error(`The device did not confirm within ${STATUS_WAIT_MS / 1000} seconds. Check the device; the transfer may not have completed.`);
	});
};

// Resolves when the device answers a stats request (normally or with an error), or after timeoutMs; for what the
// device does in the background, such as erasing. Resolves with the outcome of requestStatus.
export function waitForDevice(timeoutMs = 10000) {
	return requestStatus(timeoutMs);
};

function sendRequest(type) {
	requestFrom(midiClient.output, type);
};

function sendStatusRequest() {
	sendRequest(OpenWareMidiSysexCommand.SYSEX_PROGRAM_STATS);
	sendRequest(OpenWareMidiSysexCommand.SYSEX_PROGRAM_MESSAGE);
};

let pollRequestTimeout;
export function pollStatus() {
	sendStatusRequest();
	pollStatusStop();
	pollRequestTimeout = window.setTimeout(pollStatus, 2000);
};

export function pollStatusStop() {
	if (pollRequestTimeout) {
		window.clearTimeout(pollRequestTimeout);
	}
};

export function setParameter(param) {
	const { id, value, press } = param;

	if (id < 40) {
		const X = ['A','B','C','D','E','F','G','H'];

		const I = X[Math.floor(id / 8) - 1];
		const P = I > -1 ? I : "";
		const S = X[(id % 8)]

		const T = `PATCH_PARAMETER_${P}${S}`;

		midi([0xB0, OpenWareMidiControl[T], value], [`sending CC:`, T, "/", value]);
	} else if (id >= 80 && id < 88) {
		const T = press ? 'PATCH_BUTTON_ON' : 'PATCH_BUTTON_OFF';
		const B = (id - 76);

		midi([0xB0, OpenWareMidiControl[T], B], [`sending CC:`, T, "/", B]);
	}
};

function sendLoadRequest() {
	sendRequest(OpenWareMidiSysexCommand.SYSEX_PRESET_NAME_COMMAND);
	window.setTimeout(function() {
		sendRequest(OpenWareMidiSysexCommand.SYSEX_PARAMETER_NAME_COMMAND);
	}, 1000);
};

export function requestDevicePresets() {
	sendRequest(OpenWareMidiSysexCommand.SYSEX_FIRMWARE_VERSION);
	sendRequest(OpenWareMidiSysexCommand.SYSEX_PRESET_NAME_COMMAND);
	window.setTimeout(function() {
		sendRequest(OpenWareMidiSysexCommand.SYSEX_DEVICE_STATS);
	}, 1000);
};

export function requestDeviceResources() {
	sendRequest(OpenWareMidiSysexCommand.SYSEX_FIRMWARE_VERSION);
	sendRequest(OpenWareMidiSysexCommand.SYSEX_RESOURCE_NAME_COMMAND);
	window.setTimeout(function() {
		sendRequest(OpenWareMidiSysexCommand.SYSEX_DEVICE_STATS);
	}, 1000);
};

// The connected devices, by the id of their input port. Commands go to the target device, whose ports are
// midiClient.input and midiClient.output; every connection keeps its own ports and message handler.
const connections = new Map();
let targetId = null;

export function getConnectionIds() {
	return Array.from(connections.keys());
};

export function getTargetId() {
	return targetId;
};

// With a name, the port of that name; without, the first OWL* port (OWL-*, OWL2-*, OWL3-*) that is not connected yet (else the first).
function findPort(ports, name, connected) {
	const wanted = p => (name ? p.name === name : /^OWL/.test(p.name));
	return ports.find(p => wanted(p) && !(connected && connected.has(p.id))) || ports.find(wanted);
};

function requestFrom(output, type) {
	output.send(onChannel([0xB0, OpenWareMidiControl.REQUEST_SETTINGS, type], output));
};

// A device set to one MIDI channel ignores the requests the app sends on channel 1, and the request that would
// tell the app its channel is a control change as well. When nothing has answered after CHANNEL_WAIT_MS, ask
// for the firmware version on each of the other channels in turn until one answers. A device that answers on none
// is reported to the page.
const CHANNEL_WAIT_MS = 1500;
const CHANNEL_STEP_MS = 300;

function searchChannel(connection, channel) {
	if (!connections.has(connection.id)) return;

	if (connection.replied) {
		if (channel > 1) requestFrom(connection.output, OpenWareMidiSysexCommand.SYSEX_DEVICE_ID);
		return;
	}

	if (channel > 15) {
		connection.channel = 0;
		owlDispatchNoReply(connection.id);
		return;
	}

	connection.channel = channel;
	requestFrom(connection.output, OpenWareMidiSysexCommand.SYSEX_FIRMWARE_VERSION);
	connection.searchTimer = window.setTimeout(() => searchChannel(connection, channel + 1), CHANNEL_STEP_MS);
};

function setTargetConnection(connection) {
	targetId = connection.id;
	midiClient.setTarget(connection.input, connection.output);
};

// Make a connected device the target of the commands that follow. Returns false for an unknown id.
export function setTarget(id) {
	const connection = connections.get(id);
	if (!connection) return false;
	setTargetConnection(connection);
	return true;
};

function removeConnection(id) {
	const lost = connections.get(id);
	if (!connections.delete(id)) return;
	window.clearTimeout(lost.searchTimer);
	settleStatusWaiters(id, { lost: true });
	failSlotRead(id, new Error('The device was disconnected.'));
	if (targetId === id) {
		const next = connections.values().next().value;
		if (next) setTargetConnection(next);
		else {
			targetId = null;
			midiClient.setTarget(undefined, undefined);
		}
	}
	owlDispatchConnectionLost(id, targetId);
};

function openConnection({ inputs, outputs }, portName) {
	const input = findPort(inputs, portName, connections);
	if (!input) throw new Error('Failed to connect to MIDI input');
	const output = findPort(outputs, input.name);
	if (!output) throw new Error('Failed to connect to MIDI output');

	const connection = { id: input.id, name: input.name, input, output, channel: 0, replied: false };
	connections.set(connection.id, connection);
	midiClient.listen(input, event => messageHandler(event, connection.id));
	input.onstatechange = event => {
		if (event && event.port && event.port.state === 'disconnected') removeConnection(connection.id);
	};
	setTargetConnection(connection);

	requestFrom(output, OpenWareMidiSysexCommand.SYSEX_FIRMWARE_VERSION);
	requestFrom(output, OpenWareMidiSysexCommand.SYSEX_DEVICE_ID);
	connection.searchTimer = window.setTimeout(() => searchChannel(connection, 1), CHANNEL_WAIT_MS);

	return {
		connectionId: connection.id,
		connectionName: connection.name,
		connectedMidiInputPort: input,
		connectedMidiOutputPort: output,
		isConnected: true,
		midiInputs: inputs,
		midiOutputs: outputs,
	};
};

// Stop talking to a connected device (the target without an id). The page goes on with the next device, if any.
export function disconnect(id = targetId) {
	const connection = connections.get(id);
	if (!connection) return false;
	connection.input.onmidimessage = null;
	connection.input.onstatechange = null;
	removeConnection(id);
	return true;
};

function updatePermission(name, status) {
	log("update permission for:", name, "with", status);
};

// Connect a device, by the name of its MIDI port (the first OWL* port without one). The device
// becomes the target; devices that are connected already stay connected.
export function connect(portName) {
	return new Promise((resolve, reject) => {
		midiClient.init(event => messageHandler(event))
			.then(r => openConnection(r, portName))
			.then(r => resolve(r))
			.catch(e => reject(e));
	});
};

// The names of the OWL* MIDI input ports (OWL-*, OWL2-*, OWL3-*) that are not connected yet, in the order the browser lists them.
export function detectDevices() {
	return midiClient.init(event => messageHandler(event))
		.then(({ inputs }) => inputs
			.filter(p => /^OWL/.test(p.name) && p.state !== 'disconnected' && !connections.has(p.id))
			.map(p => p.name));
};

function sendProgramData(data) {
	return new Promise((resolve, reject) => {
		log("sending program data", data.length, "bytes");
		sendDataChunks(0, chunkData(data), resolve);
	});
};

function slotError() {
	return new Error(`The slot must be a whole number from ${MIN_PATCH_SLOT} to ${MAX_PATCH_SLOT}.`);
};

function storeProgramInDeviceSlot(slot) {
	return new Promise((resolve, reject) => {

		if (!isPatchSlot(slot)) {
			reject(slotError());
			return;
		}

		sendRequest(OpenWareMidiSysexCommand.SYSEX_DEVICE_STATS);

		const msg = [
			0xf0,
			MIDI_SYSEX_MANUFACTURER,
			MIDI_SYSEX_OMNI_DEVICE,
			OpenWareMidiSysexCommand.SYSEX_FIRMWARE_STORE,
			0, 0, 0, 0, slot, 0xf7
		];

		midiClient.log(msg);
		midi(msg, "sysex STORE command")
		resolve(confirmTransfer());
	});
};

export function resetDevice() {
	const msg = [
		0xf0,
		MIDI_SYSEX_MANUFACTURER,
		MIDI_SYSEX_OMNI_DEVICE,
		OpenWareMidiSysexCommand.SYSEX_DEVICE_RESET_COMMAND,
		0xf7
	];

	midiClient.log(msg);
	midiClient.output.send(msg, 0);
};

export function eraseDeviceStorage() {
	const cmd = OpenWareMidiSysexCommand.SYSEX_FLASH_ERASE;
	const msg = [
		0xf0,
		MIDI_SYSEX_MANUFACTURER,
		MIDI_SYSEX_OMNI_DEVICE,
		cmd,
		0xf7
	];

	midiClient.log(msg);
	midiClient.output.send(msg, 0);
};

export function deleteDevicePresetFromSlot(slot) {
	const cmd = OpenWareMidiSysexCommand.SYSEX_FLASH_ERASE;
	const data = [0, 0, 0, 0, slot];
	const msg = [
		0xf0,
		MIDI_SYSEX_MANUFACTURER,
		MIDI_SYSEX_OMNI_DEVICE,
		cmd,
		...data,
		0xf7
	];

	midiClient.log(msg);
	midiClient.output.send(msg, 0);
};

export function deleteDeviceResourceFromSlot(slot) {
	const cmd = OpenWareMidiSysexCommand.SYSEX_FLASH_ERASE;
	const data = [0, 0, 0, 0, slot];
	const msg = [
		0xf0,
		MIDI_SYSEX_MANUFACTURER,
		MIDI_SYSEX_OMNI_DEVICE,
		cmd,
		...data,
		0xf7
	];

	midiClient.log(msg);
	midiClient.output.send(msg, 0);
};

export function deviceUUID() {
	sendRequest(OpenWareMidiSysexCommand.SYSEX_DEVICE_ID)
};

export function setDeviceActivePresetSlot(slot) {
	midi([0xC0, slot], ["sending PC", slot]);
};

function chunkData(data) {
	const chunks = [];
	let start = 0;

	for (let i = 0; i < data.length; ++i) {
		if (data[i] == 0xf0) {
			start = i;
		} else if (data[i] == 0xf7) {
			chunks.push(data.subarray(start, i + 1));
		}
	}

	return chunks;
};

function sendDataChunks(index, chunks, resolve) {
	if (index < chunks.length) {
		midiClient.log(chunks[index]);

		midi(chunks[index], ["sent chunk", index]);

		window.setTimeout(function() {
			sendDataChunks(++index, chunks, resolve);
		}, 1);
	} else {
		resolve && resolve();
	}
};

function sendProgramRun() {
	const msg = [
		0xf0,
		MIDI_SYSEX_MANUFACTURER,
		MIDI_SYSEX_OMNI_DEVICE,
		OpenWareMidiSysexCommand.SYSEX_FIRMWARE_RUN,
		0xf7
	];

	midiClient.log(msg);
	midi(msg, "sysex RUN command");
};

// The size of the patch is in the first message of its upload: F0 7D 52 10, the package index, the size.
function announcedSize(data) {
	const first = chunkData(data)[0];
	return first && first.length >= 15 ? decodeInt(first.slice(9, 14)) : 0;
};

// A message for the user when the patch is larger than any supported device takes, else null.
export function patchSizeError(data) {
	const size = announcedSize(data);

	if (size > MAX_PATCH_SIZE)
		return `The patch is ${size} bytes. The largest patch an OWL takes is ${formatSize(MAX_PATCH_SIZE)}.`;

	return null;
};

function sendProgramFromUrl(url) {
	return new Promise((resolve, reject) => {
		console.log("sending patch from url "+url);

		const r = new XMLHttpRequest();

		r.responseType = "arraybuffer";
		r.onload = function (oEvent) {
			if (r.status !== 200) {
				reject(new Error('The build is not available (status ' + r.status + ').'));
				return;
			}
			const arrayBuffer = r.response; // Note: not r.responseText
			if (arrayBuffer) {
				const data = new Uint8Array(arrayBuffer);
				const sizeError = patchSizeError(data);
				if (sizeError) {
					reject(new Error(sizeError));
					return;
				}
				resolve(sendProgramData(data));
			}
		};
		r.onerror = function () {
			reject(new Error('The build could not be downloaded.'));
		};

		r.open("GET", url, true);
		r.send();
	});
};

// The SysEx build of a patch for a platform (OWL2 when none is given), sent to the target device.
export function loadPatchOnDevice(patchId, platform) {
	const url = API_END_POINT + '/builds/' + patchId + '?format=sysex&download=1' + (platform ? '&platform=' + platform : '');
	return sendProgramFromUrl(url);
};

// The device keeps 1 to 15 bytes of name, and SysEx data bytes are below 0x80 (0x00 ends the name).
// Returns a message for the user, or null when the name can be used.
export function resourceNameError(name) {
	if (typeof name !== 'string' || name.length === 0)
		return 'The resource has no name.';

	if (name.length > MAX_RESOURCE_NAME_LENGTH)
		return `The name '${name}' is ${name.length} characters long. The device takes at most ${MAX_RESOURCE_NAME_LENGTH}.`;

	if (!/^[\x01-\x7F]+$/.test(name))
		return `The name '${name}' has characters that the device cannot store. Use plain ASCII characters only.`;

	return null;
};

// A message for the user when a resource of this size is more than the device takes, else null.
export function resourceSizeError(size) {
	if (size > MAX_RESOURCE_SIZE)
		return `The resource is ${size} bytes. The largest resource an OWL takes is ${formatSize(MAX_RESOURCE_SIZE)}.`;

	return null;
};

// A message for the user when the device lists as many resources as it holds and `name` would be a new one
// (a resource of the same name is replaced), else null. `resources` are the device's listed resources.
export function resourceCountError(resources, name) {
	if (resources.length >= MAX_RESOURCES && !resources.some(r => r.name === name))
		return `The device already holds ${MAX_RESOURCES} resources, the most it lists. Delete one before adding another.`;

	return null;
};

export function storeResourceOnDevice(file) {
	const nameError = resourceNameError(file.name);
	if (nameError) return Promise.reject(new Error(nameError));

	return file.arrayBuffer()
		.then(x => {
			const sizeError = resourceSizeError(x.byteLength);
			if (sizeError) throw new Error(sizeError);
			return new Promise(resolve => sendDataChunks(0, packageSysexData(new Uint8Array(x)), resolve));
		})
		.then(() => {
			const msg = [
				0xF0,
				MIDI_SYSEX_MANUFACTURER,
				MIDI_SYSEX_OMNI_DEVICE,
				OpenWareMidiSysexCommand.SYSEX_FIRMWARE_SAVE,
				...file.name.split('').map(t => t.charCodeAt(0)),
				0x00,
				0xF7
			];

			midi(msg, ["sysex SAVE command", msg]);
			return confirmTransfer();
		});
};

export function storePatchInDeviceSlot(patchId, slot, platform) {
	if (!isPatchSlot(slot)) return Promise.reject(slotError());

	return loadPatchOnDevice(patchId, platform).then(function() {
		return storeProgramInDeviceSlot(slot);
	});
};

export function loadAndRunPatchOnDevice(patchId, platform) {
	return loadPatchOnDevice(patchId, platform).then(function() {
		sendProgramRun();
		return confirmTransfer();
	});
};

export function sendNoteOff(note, velocity) {
	midi([0x80, note, velocity], ['sending Note Off:', note, 'velocity:', velocity]);
};

export function sendNoteOn(note, velocity) {
	midi([0x90, note, velocity], ['sending Note On:', note, 'velocity:', velocity]);
};

// value: 14-bit pitch bend, 0..16383, centre 8192.
export function sendPitchBend(value) {
	const v = Math.max(0, Math.min(16383, Math.round(value)));
	midi([0xE0, v & 0x7F, v >> 7], ['sending Pitch Bend:', v]);
};

export function sendControlChange(cc, value) {
	midi([0xB0, cc & 0x7F, value & 0x7F], ['sending CC:', cc, '/', value]);
};

export function selectMidiInput() {
	midiClient.selectInput(...arguments);
};

export function selectMidiOutput() {
	midiClient.selectOutput(...arguments);
};

// Device settings. The device reports the settings listed in deviceSettings.js when asked with controller 67 and
// value 3; each comes back as its own configuration message. It does not acknowledge a setting that is sent.
export function requestDeviceSettings() {
	sendRequest(OpenWareMidiSysexCommand.SYSEX_FIRMWARE_VERSION);
	sendRequest(OpenWareMidiSysexCommand.SYSEX_CONFIGURATION_COMMAND);
};

// Set one setting by its two-letter name. The device keeps it until it restarts, or until it is stored.
export function sendSetting(name, value) {
	if (!/^[A-Z]{2}$/.test(name) || !Number.isInteger(value))
		return Promise.reject(new Error(`Not a setting: ${name} ${value}`));

	midi(configurationMessage(name, value), ['sending setting', name, value]);
	return Promise.resolve();
};

// The device listens for control changes on its input channel only (omni when -1), so the app moves to the
// channel it has just set. Omni takes every channel: the app stays on the one it has.
export function setMidiInputChannel(channel) {
	if (!Number.isInteger(channel) || channel < -1 || channel > 15)
		return Promise.reject(new Error('The MIDI channel must be Omni or 1 to 16.'));

	const connection = connections.get(targetId);
	return sendSetting(openWareMidi.SYSEX_CONFIGURATION_MIDI_INPUT_CHANNEL, channel).then(() => {
		if (connection && channel >= 0) connection.channel = channel;
	});
};

export function setMidiOutputChannel(channel) {
	if (!Number.isInteger(channel) || channel < -1 || channel > 15)
		return Promise.reject(new Error('The MIDI channel must be Omni or 1 to 16.'));

	return sendSetting(openWareMidi.SYSEX_CONFIGURATION_MIDI_OUTPUT_CHANNEL, channel);
};

function sendCommand(command) {
	midi([0xF0, MIDI_SYSEX_MANUFACTURER, MIDI_SYSEX_OMNI_DEVICE, command, 0xF7], ['sysex command', command]);
};

// Write the settings the device holds now to its flash, so that they survive a restart.
export function storeDeviceSettings() {
	sendCommand(OpenWareMidiSysexCommand.SYSEX_SETTINGS_STORE);
};

// Return every setting to the firmware's defaults. The device applies them at once, restarts its patch, and
// does not store them.
export function resetDeviceSettings() {
	sendCommand(OpenWareMidiSysexCommand.SYSEX_SETTINGS_RESET);
};

// Reading a patch or resource back from the device (command 18 with the slot). The device answers with the
// messages of an upload, in the same order: the size, the data in 7-bit groups, the CRC-32.
const SLOT_READ_IDLE_MS = 5000;
const slotReads = new Map();

function decode7bit(encoded) {
	const out = [];

	for (let i = 0; i < encoded.length; i += 8) {
		const header = encoded[i];
		for (let k = 0; k < 7 && i + 1 + k < encoded.length; k++)
			out.push(encoded[i + 1 + k] | (((header >> k) & 1) << 7));
	}

	return out;
};

function endSlotRead(id, outcome) {
	const read = slotReads.get(id);
	if (!read) return;
	window.clearTimeout(read.timer);
	slotReads.delete(id);
	outcome(read);
};

function failSlotRead(id, error) {
	endSlotRead(id, read => read.reject(error));
};

function receiveSlotData(data, connectionId) {
	const id = connectionId !== undefined ? connectionId : targetId;
	const read = slotReads.get(id);
	if (!read || data.length < 10) return;

	const index = decodeInt(data.slice(4, 9));
	const payload = Array.prototype.slice.call(data, 9, data.length - 1);
	window.clearTimeout(read.timer);
	read.timer = window.setTimeout(() => failSlotRead(id, new Error(`The device stopped sending slot ${read.slot}.`)), SLOT_READ_IDLE_MS);

	if (index === 0) {
		read.size = payload.length === 5 ? decodeInt(payload) : -1;
		read.index = 1;
		read.bytes = [];
		if (read.size < 0) failSlotRead(id, new Error(`The device sent slot ${read.slot} wrongly.`));
		return;
	}

	if (index !== read.index || read.size === undefined) {
		failSlotRead(id, new Error(`The device sent slot ${read.slot} out of order.`));
		return;
	}

	read.index++;
	if (read.bytes.length < read.size) {
		read.bytes.push(...decode7bit(payload));
		if (read.bytes.length > read.size) failSlotRead(id, new Error(`The device sent more than the ${read.size} bytes of slot ${read.slot}.`));
		return;
	}

	const bytes = Uint8Array.from(read.bytes);
	if (payload.length === 5 && decodeInt(payload) === crc32(bytes))
		endSlotRead(id, r => r.resolve(bytes));
	else
		failSlotRead(id, new Error(`The checksum of slot ${read.slot} did not match what the device sent.`));
};

// Resolves with the bytes of the patch (slots 1 to 39) or resource (slots 40 and up) in a slot, checked against
// the checksum the device sends. Rejects when the device goes quiet for SLOT_READ_IDLE_MS (which is also what a
// slot with nothing in it does: the device records an error and sends nothing).
export function readDeviceSlot(slot) {
	return new Promise((resolve, reject) => {
		const id = targetId;
		const connection = connections.get(id);

		if (!connection) {
			reject(new Error('No device is connected.'));
			return;
		}
		if (!Number.isInteger(slot) || slot < 1 || slot > 0x7F) {
			reject(new Error(`Not a slot: ${slot}`));
			return;
		}
		if (slotReads.has(id)) {
			reject(new Error('The device is already being read.'));
			return;
		}

		const read = { slot, resolve, reject };
		read.timer = window.setTimeout(() => failSlotRead(id, new Error(`The device did not send slot ${slot}.`)), SLOT_READ_IDLE_MS);
		slotReads.set(id, read);
		midi([0xF0, MIDI_SYSEX_MANUFACTURER, MIDI_SYSEX_OMNI_DEVICE, OpenWareMidiSysexCommand.SYSEX_FIRMWARE_SEND, 0, 0, 0, 0, slot, 0xF7],
			['sysex SEND command', slot]);
	});
};
