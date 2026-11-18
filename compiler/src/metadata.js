'use strict';
// metadata.h, as patch-builder.php wrote it into $BUILD/Source, but with every name escaped as a C
// string (names.cString) and every number checked before it gets here (request.js).

const { cString } = require('./names');

function control(id, io, name) {
  return '{' + id + ', ' + (io === 'output' ? 'CONTROL_OUTPUT' : 'CONTROL_INPUT') + ', ' + cString(name) + '},\n';
}

function metadataH(patch) {
  const params = patch.parameters.filter(p => p.type === 'float');
  const buttons = patch.parameters.filter(p => p.type === 'bool');
  let s = '#define OWL_METADATA 1\n';
  s += 'const char* PatchMetadata::name = ' + cString(patch.name) + ';\n';
  s += 'const int PatchMetadata::channels_in = ' + patch.inputs + ';\n';
  s += 'const int PatchMetadata::channels_out = ' + patch.outputs + ';\n';
  s += 'const int PatchMetadata::parameter_count = ' + params.length + ';\n';
  s += 'const int PatchMetadata::button_count = ' + buttons.length + ';\n';
  s += 'const PatchMetadata::Control PatchMetadata::parameters[] = {\n';
  params.forEach(p => { s += control(p.id, p.io, p.name); });
  s += '};\n';
  s += 'const PatchMetadata::Control PatchMetadata::buttons[] = {\n';
  // Button ids are stored as the OWL's button numbers (80 up); the firmware counts them from 4.
  buttons.forEach(b => { s += control(b.id - 80 + 4, b.io, b.name); });
  s += '};\n';
  return s;
}

module.exports = { metadataH };
