# Device page

The Device page connects to an OWL over Web MIDI and shows what the device holds. The messages are in
`docs/device-loader-interface.md`.

## Layout

The left column keeps its tiles: Device Status (connect, disconnect, MIDI ports, firmware, device id), the user's
devices, and Device Commands (Refresh, Erase Storage, Reset Device, and Backup). The right column keeps its tab
bar, with one more tab after Patches and Resources: **Settings**. The tab uses the look of the lists: dark tables
with orange labels and the page's buttons, one table per group. It reuses `DeviceValue` for values the device
reports. Nothing shows without a connected device. Refresh asks again for the list of the open tab.

## Settings tab

The tab asks the device for its settings when it opens and when another device becomes the target.

**Block size and latency.** The Audio table shows the block size and the sample rate the device reports. On
firmware that reports a block size, the block size row also has a choice of sizes (16 to 512 samples, and the
reported size if it is another) and a Set button. The page sends the setting, asks for the settings again and shows
the block size the device reports afterwards. Firmware that reports no block size has no control, and the
Latency table is not shown. The Latency table lists each size with its latency, the block size divided by the
sample rate: one block of output, in milliseconds. The codec and the input add to it. Without a reported sample
rate the latency shows a dash.

**Read from the device, read-only.** Audio (sample rate, bit depth, data format), Controls (program
change button, bootloader lock) and CV (input and output offset and scale). A value that has not arrived shows a
dash. The page changes none of these. Bootloader lock and the other audio settings are shown only.

**Codec.** Bypass and left/right swap are reported by the device, so the page shows their state and a button that
switches to the opposite one. Input gain, output gain and the input high-pass filter can be set but are not
reported: the page has an input and a Set button (gains) or Enable and Disable (filter), the range, and a line saying
the device does not report it. After a change the page shows "Sent to the device: ...", which is a record of what was
sent, never a current value. The codec settings offered depend on the device (the firmware applies them only with a
codec, and each chip implements some; `lib/deviceSettings.js`, `codecSupport`):

| Device (from the firmware string) | Chip | Offered |
|---|---|---|
| Genius, Magus, Lich, Wizard, Alchemist, Witch, Prism, Player, Tesseract, Wavetable, EffectsBox | CS4271 | bypass, swap, output gain, high-pass |
| Xibeca, Noctua | PCM3168A | swap, input gain, output gain, high-pass |
| OWL Modular, OWL Rack | WM8731 | bypass, swap, input gain, output gain, high-pass |
| OWL Pedal and any other | not known (a Pedal has either chip) | swap, output gain, high-pass |
| Mussol | none | nothing |

Before the firmware version arrives nothing is offered. Output gain and the high-pass filter exist on every chip.
Gains are 0 to 127; the PCM3168A takes -128 to 127.

**MIDI.** Input channel and output channel, each a choice of Omni or channels 1 to 16 and a Set button. The device
does not report them, so the choice starts empty. Setting the input channel moves the app to that channel, because
the device then ignores control changes on others.

**Keep or reset.** Store writes the settings the device holds to flash. Reset returns them to the defaults, clears
the page's readings and reads them again when the device answers. Both ask for confirmation first.

## Backup

Backup in Device Commands reads every patch in slots 1 to 39 and every resource from the device, one at a time, and
downloads one zip file, `owl-backup-<date>-<time>.zip`, with `patches/<slot>-<name>.bin` and
`resources/<name>`. Each is checked against the checksum the device sends. The patch running from RAM (slot 0) has
no slot and a patch in slot 40 cannot be sent (the device takes slot 40 for the first resource), so neither is
included. If one slot fails nothing is downloaded and the error names it. The progress shows under the button. The
backup holds no settings.

## What the device reports

Sample rate, bit depth, data format, block size, codec bypass and swap, program change button, bootloader lock, and
CV input and output offset and scale. It does not report codec gains, high-pass, MIDI channels, digital bus or
expression pedal settings. The page never shows those as current values.

## Tests

`spa/test/deviceSettings.test.js` runs the settings, store and reset, channel, slot reading and backup against the
simulated device (`spa/test/simulatedDevice.js`), which answers the configuration request and the settings, store,
reset and send commands. Component tests are in `DeviceSettings.spec.js`; `test/smoke-device-page.sh` drives the page
in a browser with stubbed Web MIDI.
