// The rack component's interface: what a page needs to draw and keep a rack. GPL-3.0.
//
//   createRack(host, options)  draws the rack inside `host` and returns it (rack-component.js documents the
//                              options: catalogue, workletUrl, devices, parts, ids, ...; its events; destroy())
//   parseRack, formatRack      a rack's link text (rack-state.js)
//   DEVICES, PALETTE           the devices' definitions and the cable colours
//   defaultDevice              the device a catalogue patch is placed on by default
//
// The component is its own: it imports nothing from the app's pages, containers, store or components, only its own
// files (the check is ci/quick.d/19-rack-component.sh). Its styles (style.css, tables.css, rack.css) and its
// worklet (owl-worklet.js) are files the page loads as assets: `?raw` for the styles, `?url` for the worklet.
export { createRack } from './rack-component.js';
export { parseRack, formatRack } from './rack-state.js';
export { DEVICES } from './devices.js';
export { PALETTE } from './patching.js';
export { defaultDevice } from './rack-mapping.js';
