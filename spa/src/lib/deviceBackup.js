import { makeZip } from './zip';
import { MIN_PATCH_SLOT, MAX_PATCH_SLOT } from './openWareMidi';

const fileName = name => String(name).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_') || '_';
const pad = slot => String(slot).padStart(2, '0');

// The files of a backup in the order they are read: patches in slots 1 to 39 as `patches/<slot>-<name>.bin`, then
// resources as `resources/<name>`. The patch that runs now (slot 0) is not in a slot and is left out, and so is
// slot 40, which the device cannot send as a patch (docs/device-loader-interface.md).
export function backupPlan(presets, resources) {
	const patches = presets
		.filter(p => p.slot >= MIN_PATCH_SLOT && p.slot <= MAX_PATCH_SLOT)
		.sort((a, b) => a.slot - b.slot)
		.map(p => ({ slot: p.slot, path: `patches/${pad(p.slot)}-${fileName(p.name)}.bin` }));
	const stored = resources
		.slice()
		.sort((a, b) => a.slot - b.slot)
		.map(r => ({ slot: r.slot, path: `resources/${fileName(r.name)}` }));

	return [...patches, ...stored];
};

// Reads each item of the plan with `read(slot)` (a promise of its bytes), one after the other, and resolves with
// [{ name, data }] for the zip. Rejects with the first failure, naming the item.
export function backupFiles(presets, resources, read, onProgress = () => {}) {
	const plan = backupPlan(presets, resources);

	if (plan.length === 0) return Promise.reject(new Error('The device lists no patches or resources to back up.'));

	const files = [];
	onProgress(0, plan.length);

	return plan.reduce((previous, item) => previous.then(() => read(item.slot).then(
		data => {
			files.push({ name: item.path, data });
			onProgress(files.length, plan.length);
		},
		err => {
			throw new Error(`${item.path}: ${err && err.message ? err.message : err}`);
		})), Promise.resolve())
		.then(() => files);
};

export const backupName = (date = new Date()) => {
	const two = n => String(n).padStart(2, '0');
	return `owl-backup-${date.getFullYear()}${two(date.getMonth() + 1)}${two(date.getDate())}-${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}.zip`;
};

// Offer the files to the user as a zip download.
export function downloadBackup(files, date = new Date()) {
	const blob = new Blob([makeZip(files, date)], { type: 'application/zip' });
	const url = URL.createObjectURL(blob);
	const link = document.createElement('a');

	link.href = url;
	link.download = backupName(date);
	document.body.appendChild(link);
	link.click();
	document.body.removeChild(link);
	window.setTimeout(() => URL.revokeObjectURL(url), 1000);
};
