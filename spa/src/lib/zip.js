import crc32 from './crc32';

// A zip archive of files stored without compression: [{ name, data }] with data a Uint8Array, to a Uint8Array.
// Names are UTF-8. Sizes and counts over the 32 and 16 bit limits are not supported (a backup is far below them).
export function makeZip(files, date = new Date()) {
	const encoder = new TextEncoder();
	const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
	const day = ((Math.max(date.getFullYear(), 1980) - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
	const locals = [];
	const centrals = [];
	let offset = 0;

	files.forEach(({ name, data }) => {
		const nameBytes = encoder.encode(name);
		const crc = crc32(data);

		const local = new Uint8Array(30 + nameBytes.length);
		const lv = new DataView(local.buffer);
		lv.setUint32(0, 0x04034b50, true);
		lv.setUint16(4, 20, true);
		lv.setUint16(6, 0x0800, true); // names are UTF-8
		lv.setUint16(8, 0, true); // stored
		lv.setUint16(10, time, true);
		lv.setUint16(12, day, true);
		lv.setUint32(14, crc, true);
		lv.setUint32(18, data.length, true);
		lv.setUint32(22, data.length, true);
		lv.setUint16(26, nameBytes.length, true);
		local.set(nameBytes, 30);

		const central = new Uint8Array(46 + nameBytes.length);
		const cv = new DataView(central.buffer);
		cv.setUint32(0, 0x02014b50, true);
		cv.setUint16(4, 20, true);
		cv.setUint16(6, 20, true);
		cv.setUint16(8, 0x0800, true);
		cv.setUint16(12, time, true);
		cv.setUint16(14, day, true);
		cv.setUint32(16, crc, true);
		cv.setUint32(20, data.length, true);
		cv.setUint32(24, data.length, true);
		cv.setUint16(28, nameBytes.length, true);
		cv.setUint32(42, offset, true);
		central.set(nameBytes, 46);

		locals.push(local, data);
		centrals.push(central);
		offset += local.length + data.length;
	});

	const centralSize = centrals.reduce((sum, c) => sum + c.length, 0);
	const end = new Uint8Array(22);
	const ev = new DataView(end.buffer);
	ev.setUint32(0, 0x06054b50, true);
	ev.setUint16(8, files.length, true);
	ev.setUint16(10, files.length, true);
	ev.setUint32(12, centralSize, true);
	ev.setUint32(16, offset, true);

	const parts = [...locals, ...centrals, end];
	const zip = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
	let at = 0;
	parts.forEach(p => { zip.set(p, at); at += p.length; });
	return zip;
};

// The files of a zip made by makeZip (stored entries only): [{ name, data }]. For tests and checks.
export function readZip(zip) {
	const view = new DataView(zip.buffer, zip.byteOffset, zip.length);
	const count = view.getUint16(zip.length - 22 + 10, true);
	let at = view.getUint32(zip.length - 22 + 16, true);
	const files = [];

	for (let i = 0; i < count; i++) {
		const size = view.getUint32(at + 20, true);
		const nameLength = view.getUint16(at + 28, true);
		const local = view.getUint32(at + 42, true);
		const name = new TextDecoder().decode(zip.subarray(at + 46, at + 46 + nameLength));
		const start = local + 30 + view.getUint16(local + 26, true);
		files.push({ name, data: zip.slice(start, start + size) });
		at += 46 + nameLength;
	}

	return files;
};
