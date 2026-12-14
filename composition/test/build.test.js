'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { parseSize, parseRegionLength, explainFailure, sizeReport, formatReport, OVERLAY } = require('../src/build');

test('reads the size report of the linked patch', () => {
  const out = '   text\t   data\t    bss\t    dec\t    hex\tfilename\n   6448\t    220\t    780\t   7448\t   1d18\t/job/build/patch.elf\n';
  assert.deepStrictEqual(parseSize(out), { code: 6448, data: 220, bss: 780 });
  assert.strictEqual(parseSize('no such file'), null);
});

test('reads the length of the memory region the patch is linked into', () => {
  assert.strictEqual(parseRegionLength('  PATCHRAM (rwx)   : ORIGIN = 0x2000c000, LENGTH = 144K   /* total */'), 144 * 1024);
  assert.strictEqual(parseRegionLength('  PATCHRAM  (xrw) : ORIGIN = 0x24000000, LENGTH = 512K'), 512 * 1024);
  assert.strictEqual(parseRegionLength(''), null);
});

test('says that a patch which does not fit does not fit', () => {
  const log = "/opt/gcc/bin/ld: build/patch.elf section `.bss' will not fit in region `PATCHRAM'\n" +
    "/opt/gcc/bin/ld: region `PATCHRAM' overflowed by 4096 bytes\ncollect2: error: ld returned 1 exit status\n";
  assert.match(explainFailure(log), /the patch does not fit: memory region PATCHRAM is 4096 bytes too small/);
  assert.match(explainFailure("Foo.hpp:3:1: error: 'x' was not declared\nmake: *** [x] Error 1\n"), /^the build failed:\nFoo.hpp:3:1: error: 'x' was not declared/);
});

test('reports flash and RAM use, and whether the image fits', () => {
  const fits = sizeReport({ code: 100000, data: 2000, bss: 3000 }, 144 * 1024);
  assert.strictEqual(fits.ram, 105000);
  assert.strictEqual(fits.fits, true);
  assert.strictEqual(sizeReport({ code: 140000, data: 8000, bss: 1000 }, 144 * 1024).fits, false);
  assert.strictEqual(sizeReport({ code: 1, data: 1, bss: 1 }, null).fits, true);
  assert.match(formatReport('OWL2', 'patch.syx', 12345, fits), /^OWL2: patch\.syx 12345 bytes; RAM 105000 of 147456 bytes \(code and constants 100000, initialised data 2000, zeroed data 3000\)/);
});

test('the OwlProgram files a build needs are listed', () => {
  for (const f of ['compile.mk', 'web.mk', 'LibSource/CompositePatch.h', 'Source/Patch.cpp']) assert.ok(OVERLAY.includes(f), f);
});
