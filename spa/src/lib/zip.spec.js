import { describe, it, expect } from 'vitest';
import { makeZip, readZip } from './zip';
import crc32 from './crc32';

describe('zip', () => {
  it('stores each file whole, and reads it back', () => {
    const files = [
      { name: 'patches/01-One.bin', data: Uint8Array.from([1, 2, 3, 250]) },
      { name: 'resources/ünï.wav', data: new Uint8Array(0) },
      { name: 'big', data: Uint8Array.from({ length: 70000 }, (_, i) => i & 0xFF) }
    ];
    const back = readZip(makeZip(files));
    expect(back.map(f => f.name)).toEqual(files.map(f => f.name));
    back.forEach((f, i) => expect(Array.from(f.data)).toEqual(Array.from(files[i].data)));
  });

  it('writes the signatures, the checksum and the counts a zip reader checks', () => {
    const data = Uint8Array.from([9, 8, 7]);
    const zip = makeZip([{ name: 'a', data }], new Date(2026, 0, 2, 3, 4, 6));
    const view = new DataView(zip.buffer);
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    expect(view.getUint32(14, true)).toBe(crc32(data));
    expect(view.getUint32(18, true)).toBe(3);
    expect(view.getUint32(zip.length - 22, true)).toBe(0x06054b50);
    expect(view.getUint16(zip.length - 22 + 10, true)).toBe(1);
  });

  it('is an empty archive without files', () => {
    expect(makeZip([]).length).toBe(22);
    expect(readZip(makeZip([]))).toEqual([]);
  });
});
