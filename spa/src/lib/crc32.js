// CRC-32 (reflected, polynomial EDB88320, initial value and final xor FFFFFFFF), as the device and zip files use it.
const crcTable = (function() {
	let c;
	const t = [];

	for (let n = 0; n < 256; n++) {
		c = n;
		for (let k = 0; k < 8; k++)
			c = ((c&1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1));

		t[n] = c;
	}

	return t;
})();

export default function crc32(arr) {
	let crc = 0 ^ (-1);

	for (let i = 0; i < arr.length; i++)
		crc = (crc >>> 8) ^ crcTable[(crc ^ arr[i]) & 0xFF];

	return (crc ^ (-1)) >>> 0;
};
