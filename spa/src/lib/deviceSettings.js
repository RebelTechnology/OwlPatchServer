import {
	SYSEX_CONFIGURATION_AUDIO_RATE,
	SYSEX_CONFIGURATION_AUDIO_BITDEPTH,
	SYSEX_CONFIGURATION_AUDIO_DATAFORMAT,
	SYSEX_CONFIGURATION_AUDIO_BLOCKSIZE,
	SYSEX_CONFIGURATION_CODEC_BYPASS,
	SYSEX_CONFIGURATION_CODEC_SWAP,
	SYSEX_CONFIGURATION_PC_BUTTON,
	SYSEX_CONFIGURATION_BOOTLOADER_LOCK,
	SYSEX_CONFIGURATION_INPUT_OFFSET,
	SYSEX_CONFIGURATION_INPUT_SCALAR,
	SYSEX_CONFIGURATION_OUTPUT_OFFSET,
	SYSEX_CONFIGURATION_OUTPUT_SCALAR
} from './openWareMidi';

// The settings a device reports when asked (docs/device-loader-interface.md): a name, and what the page calls it.
// Gains, high-pass, MIDI channels, bus and expression pedal settings can be set but the device does not report
// them, so they are not in this list and the page never shows them as current values.
export const REPORTED_SETTINGS = [
	{ name: SYSEX_CONFIGURATION_AUDIO_RATE, label: 'Sample rate', unit: 'Hz' },
	{ name: SYSEX_CONFIGURATION_AUDIO_BITDEPTH, label: 'Bit depth', unit: 'bits' },
	{ name: SYSEX_CONFIGURATION_AUDIO_DATAFORMAT, label: 'Data format' },
	{ name: SYSEX_CONFIGURATION_AUDIO_BLOCKSIZE, label: 'Block size', unit: 'samples' },
	{ name: SYSEX_CONFIGURATION_CODEC_BYPASS, label: 'Codec bypass', flag: true },
	{ name: SYSEX_CONFIGURATION_CODEC_SWAP, label: 'Codec left/right swap', flag: true },
	{ name: SYSEX_CONFIGURATION_PC_BUTTON, label: 'Program change button', flag: true },
	{ name: SYSEX_CONFIGURATION_BOOTLOADER_LOCK, label: 'Bootloader lock', flag: true },
	{ name: SYSEX_CONFIGURATION_INPUT_OFFSET, label: 'CV input offset' },
	{ name: SYSEX_CONFIGURATION_INPUT_SCALAR, label: 'CV input scale' },
	{ name: SYSEX_CONFIGURATION_OUTPUT_OFFSET, label: 'CV output offset' },
	{ name: SYSEX_CONFIGURATION_OUTPUT_SCALAR, label: 'CV output scale' }
];

export const REPORTED_NAMES = REPORTED_SETTINGS.map(s => s.name);

// A configuration message from the device: F0 7D <id> 03, two characters of name, the value in hexadecimal
// (a negative value with a leading minus), F7. Returns { name, value }, or null for anything else. A value of
// 0x80000000 or more is a negative 32-bit number.
export function parseConfiguration(data) {
	const text = Array.from(data.slice(4, data.length - 1), b => String.fromCharCode(b)).join('');
	const match = /^([A-Z]{2})(-?[0-9a-fA-F]{1,8})$/.exec(text);
	if (!match) return null;

	let value = parseInt(match[2], 16);
	if (value >= 0x80000000) value -= 0x100000000;
	return { name: match[1], value };
};

// The configuration message that sets a setting: F0 7D 52 03, the name, the value in hexadecimal, F7.
export function configurationMessage(name, value) {
	return [0xF0, 0x7D, 0x52, 0x03, ...Array.from(name + (value | 0).toString(16), c => c.charCodeAt(0)), 0xF7];
};

// What the codec of a device can do. The firmware applies a codec setting only on a device that has a codec, and
// each codec chip implements some of the settings (OpenWare Source/Codec.cpp, cs4272.c, pcm3168a.c, wm8731.c):
//
//   CS4271    Genius, Magus, Lich, Wizard, Alchemist, Witch, Prism, Player, Tesseract, Wavetable, EffectsBox:
//             bypass, output gain, high-pass. Its input gain does nothing.
//   PCM3168A  Xibeca, Noctua: input gain, output gain, high-pass. Its bypass does nothing.
//   WM8731    OWL Modular, OWL Rack: bypass, both gains, high-pass.
//   none      Mussol: no codec setting does anything.
//
// The device reports only "<product> <version>". The OWL Pedal is built with a WM8731 or a CS4271, which the
// report does not tell apart, and an unknown product could be any: for those only what every codec does is
// offered (output gain and high-pass).
const CS4271 = /\b(Genius|Magus|Lich|Wizard|Alchemist|Witch|Prism|Player|Tesseract|Wavetable|EffectsBox)\b/i;
const PCM3168A = /\b(Xibeca|Noctua)\b/i;
const NO_CODEC = /\bMussol\b/i;
const WM8731 = /\bOWL[ -]?(Modular|Rack)\b/i;

export const NO_CODEC_SETTINGS = { bypass: false, inputGain: false, outputGain: false, highPass: false, swap: false };

// The codec settings to offer for a firmware string such as 'Genius v22.6.0', or null before it is known.
export function codecSupport(firmware) {
	if (!firmware) return null;
	if (NO_CODEC.test(firmware)) return NO_CODEC_SETTINGS;
	if (CS4271.test(firmware)) return { bypass: true, inputGain: false, outputGain: true, highPass: true, swap: true };
	if (PCM3168A.test(firmware)) return { bypass: false, inputGain: true, outputGain: true, highPass: true, swap: true };
	if (WM8731.test(firmware)) return { bypass: true, inputGain: true, outputGain: true, highPass: true, swap: true };
	return { bypass: false, inputGain: false, outputGain: true, highPass: true, swap: true };
};

// The range the device takes for a gain. The CS4271 and WM8731 take 0 to 127 (127 loudest); the PCM3168A takes a
// signed byte in half dB steps from -128 to 127.
export function gainRange(firmware) {
	return PCM3168A.test(firmware || '') ? { min: -128, max: 127 } : { min: 0, max: 127 };
};

// MIDI channels as the device takes them: -1 is omni, 0 to 15 channels 1 to 16.
export const MIDI_CHANNELS = [-1, ...Array.from({ length: 16 }, (_, i) => i)];
export const midiChannelLabel = channel => (channel < 0 ? 'Omni' : `Channel ${channel + 1}`);

// A reported value as the page shows it: On or Off for a flag, a number with its unit otherwise, and a dash when
// the device has not reported it.
export function formatSetting(definition, value) {
	if (value === undefined || value === null) return '–';
	if (definition.flag) return value ? 'On' : 'Off';
	return definition.unit ? `${value} ${definition.unit}` : String(value);
};

// Block sizes the page offers. The list is a choice, not a report: a device keeps whatever size it reports, and
// that size is added to the choices when it is not one of these.
export const BLOCK_SIZES = [16, 32, 64, 128, 256, 512];

// A device that reports its block size (BS) is one whose firmware has the setting, and takes a new one the same
// way. Firmware older than that reports no block size at all, so no control is offered for it.
export function supportsBlockSize(settings) {
	return Number.isInteger(settings && settings.BS) && settings.BS > 0;
};

// The time the device takes to play one block of audio: block size divided by sample rate, in milliseconds.
// This is the delay of the output buffer alone; the codec and the device's input add to it. Null when either
// value is not known.
export function blockLatency(blockSize, sampleRate) {
	if (!(blockSize > 0) || !(sampleRate > 0)) return null;
	return blockSize / sampleRate * 1000;
};

export function formatLatency(ms) {
	return ms === null || ms === undefined ? '–' : `${ms.toFixed(ms < 10 ? 2 : 1)} ms`;
};

// The block sizes to list for a device that reports blockSize, in ascending order.
export function blockSizeChoices(blockSize) {
	const sizes = Number.isInteger(blockSize) && blockSize > 0 && !BLOCK_SIZES.includes(blockSize)
		? [...BLOCK_SIZES, blockSize] : BLOCK_SIZES;
	return [...sizes].sort((a, b) => a - b);
};
