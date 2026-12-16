# Device loader interface

How the web app loads patches and resources onto an OWL device, and what the device answers. The app
speaks to the device over Web MIDI with SysEx enabled. The code is `spa/src/lib/owlCmd.js` (commands,
upload encoding, replies), `spa/src/lib/openWareMidi.js` (command and controller numbers),
`spa/src/lib/midiClient.js` (ports) and the actions in `spa/src/actions/` that call them.

Every statement below was checked against the OpenWare firmware source (`Source/` in
`RebelTechnology/OpenWare`) at commit

    652f5d78b6efe406f5df5bc16f73d1d52663d147

References are `file:line` in that tree. "Device" means the firmware, "host" the web app.

## Messages

A SysEx message from the host is

    F0 7D 52 <command> <payload...> F7

`7D` is the manufacturer id (`MIDI_SYSEX_MANUFACTURER`, `OpenWareMidiControl.h:4`), `52` the omni device id
(`MIDI_SYSEX_OMNI_DEVICE`, `:5`). The device also accepts `20 | channel` in that position
(`MidiHandler.cpp:382-386`); the host always sends `52`. Messages with another manufacturer id or a size
under 5 bytes are ignored. Every byte between `F0` and `F7` is below `80`.

A whole message, `F0` and `F7` included, is at most 256 bytes (`MIDI_SYSEX_BUFFER_SIZE`, `device.h:68`;
`MidiReader.cpp:34-43`, `:96-104`). A longer message is dropped, and the device records the error
"SysEx buffer overflow". The host's upload messages are at most 250 bytes.

The device answers with the same framing, `F0 7D <20 | channel> <command> <payload...> F7`
(`MidiWriter.cpp:41-50`). The host does not check the device id byte of replies.

### Commands (`OpenWareMidiControl.h:100-123`)

| Number | Name | Direction | Used by the host |
|---|---|---|---|
| `01` | preset (patch) name | both: request is a CC, reply is the list | yes |
| `02` | parameter name | device to host | logged only |
| `03` | configuration | both: a setting to the device, the settings as a reply | yes |
| `04` | resource name | both: request is a CC, reply is the list | yes |
| `10` | firmware upload | host to device (device to host when sending a resource) | host to device only |
| `11` | store | host to device | yes |
| `12` | run | host to device | yes |
| `13` | flash (bootloader image) | host to device | no |
| `14` | flash erase | host to device | yes |
| `15`, `16` | settings reset, store | host to device | yes |
| `17` | save (resource) | host to device | yes |
| `18` | send (read a patch or resource back) | host to device; the device answers with upload messages (`10`) | yes |
| `20` | firmware version | device to host | yes |
| `21` | device id | device to host | yes |
| `22` | program message | device to host | yes |
| `23` | device stats | device to host | yes |
| `24` | program stats | device to host | yes |
| `25` | bootloader version | device to host | no |
| `30` | program error | device to host | yes |
| `7D` | device reset | host to device | yes |
| `7E` | bootloader | host to device | no |

Any other command makes the device record the error "Invalid SysEx Message" (`MidiHandler.cpp:431-433`).

## Encoding

**7-bit data.** Binary data is sent as groups of up to 7 bytes. Each group is a header byte followed by the
low 7 bits of each of its bytes; bit `k` of the header is the top bit of byte `k` of the group. A full group
is 8 bytes. A last group of `n` bytes (1 to 6) is `n + 1` bytes. A group with no bytes has no header: data
whose size is a multiple of 7 ends with its last full group, and no data is no bytes. The decoded length of `e` encoded bytes is
`e - ceil(e / 8)`. Device: `sysex.c:6-39`, `FirmwareLoader.hpp:139`; host: `encodeSysexData`
(`owlCmd.js:88-112`).

**Integers.** A 32-bit unsigned integer is 5 bytes: the 7-bit encoding of its four bytes, most significant
first. The header byte carries the top bits: bit 0 for the most significant byte, bit 3 for the least.
Device: `FirmwareLoader.hpp:110-115`, `MidiController.cpp:213-218`; host: `encodeInt`, `decodeInt`
(`owlCmd.js:63-85`). The slot in store and erase commands is sent as `00 00 00 00 <slot>`, which is the
same encoding for slots under 128.

**Checksum.** CRC-32 (reflected, polynomial `EDB88320`, initial value and final xor `FFFFFFFF`) over the
decoded data, not over the SysEx bytes and not including the resource header. Device: `crc32.c:93-103`,
accumulated message by message (`FirmwareLoader.hpp:143`); host: `crc32` (`owlCmd.js:50-60`), which
computes the same value.

## Uploading data (command `10`)

The host uploads the data of a patch or resource as a sequence of messages. Each payload starts with a
package index, a 5-byte integer.

| Package | Index | Payload after the index |
|---|---|---|
| first | 0 | the decoded data size, 5-byte integer |
| data | 1, 2, ... | a piece of the data in 7-bit encoding |
| last | next index | the CRC-32 of the data, 5-byte integer |

The device (`FirmwareLoader.hpp:202-218`):

- Starts a new upload on index 0, discarding any upload in progress and clearing its error status. The first
  message needs 13 bytes between `F0` and `F7`: manufacturer, device id and command, then the index and the size.
- Rejects a package whose index is not the next one ("SysEx package out of sequence"). There is no way to
  resume; the host starts again from index 0.
- Treats a package as data while fewer bytes than the announced size have been received, and as the last
  package once exactly the announced size has been received. A data package that would go past the announced
  size is refused ("SysEx package too big"). Any message that arrives after the data is complete is read as the
  last package: it needs a checksum of 5 bytes ("Missing checksum") that matches ("Invalid SysEx checksum").
  A message with no data at all is therefore not allowed between the data and the checksum.
- Refuses an announced size over the capacity of its load buffer ("SysEx too big"). The capacity depends on the
  device: it is the size of its patch memory or external memory less the 32 byte resource header, and never
  more than 1 MiB (`FirmwareLoader.hpp:64-79`, `device.h:116-118`).
- Is ready for `store`, `run` or `save` only after the checksum matched. Those commands clear the upload, so
  one upload serves one command.

The host puts 240 encoded bytes (30 groups of 8) in each data message, after `F0`, the three header bytes and
the 5-byte index, which makes 250 bytes with `F7`. This is below the device's 256 byte limit.

Uploads of patches come as a `.syx` build file from the API (`/api/builds/<id>?format=sysex&download=1`,
with `&platform=OWL3` for OWL3 devices). The host does not parse it: it takes every `F0 ... F7` run in the
file as one message and sends the messages in file order, one every millisecond (`chunkData`,
`sendDataChunks`, `owlCmd.js:608-635`). The messages in the file are expected to be the upload sequence above.
Resources are encoded by the host from the chosen file (`packageSysexData`, `owlCmd.js:114-166`) in the same
sequence.

## Commands that act on an upload

The host sends these after the checksum package.

**Store a patch (`11`).** `F0 7D 52 11 <slot, 5 bytes> F7`. The device needs a completed upload and a payload
of exactly 5 bytes ("Invalid STORE command"). It checks the slot ("Invalid STORE slot" over 40), that the data
is at least a program header ("Patch too small"), that it starts with the patch magic `DADAC0DE` ("Invalid
patch magic") and that it is at most `MAX_SYSEX_PROGRAM_SIZE` ("Patch too big": 144 KiB by default,
512 KiB on some devices) (`MidiHandler.cpp:359-368`, `FirmwareLoader.hpp:181-200`, `device.h:112-114`). It then
writes the patch to flash under the name in the patch header, replacing what is in that slot, and loads it.
Slots 1 to 40 are patch slots (`PatchRegistry.cpp:26`). The device does not refuse slot 0, which is not a patch slot; the data is then
not listed as a patch.

The app stores patches in slots 1 to 39 only (`MIN_PATCH_SLOT` and `MAX_PATCH_SLOT` in `openWareMidi.js`), because
the device cannot erase or send a patch in slot 40 (see Erasing). It rejects any other value, including a
fraction, `NaN` and a value that is not a number, before it sends anything.

**Run (`12`).** `F0 7D 52 12 F7`. The device runs the uploaded patch from memory without storing it. It
applies the same checks as store for slot 0 and answers "No program to run" without a completed upload
(`MidiHandler.cpp:290-303`).

**Save a resource (`17`).** `F0 7D 52 17 <name> 00 F7`, the name in ASCII. The device needs a completed upload
and a name of 1 to 15 bytes before the `00` ("Invalid SAVE name"), and data of at most 1 MiB ("Resource too
big"). It writes the data to flash as a resource of that name, replacing a resource of the same name
(`MidiHandler.cpp:370-379`, `FirmwareLoader.hpp:160-179`, `ResourceHeader.h:13-16`, `Storage.cpp:417-434`).
The app checks the name before it uploads: 1 to 15 characters, each an ASCII character from `01` to `7F`
(`resourceNameError`); for any other name it sends nothing and tells the user. At most 12 resources are listed (`MAX_NUMBER_OF_RESOURCES`, `device.h:134`, `PatchRegistry.cpp:29`).

## Limits the app checks

The app refuses these before it sends anything, with a message that names the limit. The constants are in
`openWareMidi.js`.

| Constant | Value | Device |
|---|---|---|
| `MAX_PATCH_SIZE` | 512 KiB | the largest `MAX_SYSEX_PROGRAM_SIZE` of any device (144 KiB by default, 512 KiB on Genius and Magus3; `device.h:112-114`) |
| `MAX_RESOURCE_SIZE` | 1 MiB | `FirmwareLoader.hpp:169-179` |
| `MAX_RESOURCES` | 12 | `MAX_NUMBER_OF_RESOURCES`, `device.h:134` |

A patch is checked against the size announced in the first upload message of its build. A device with a smaller
patch limit, or a smaller load buffer, refuses the upload itself and the app shows its error (see Errors). The
device page offers no new resource while 12 are listed; a resource of a name that is listed is not a new one.

The device does not acknowledge any of these. It writes to flash in a background task, and a failed check is
only recorded as an error (see Errors).

## Erasing

**Erase everything (`14`).** `F0 7D 52 14 F7`, no payload. Erases all patches and resources on the device.

**Erase one slot (`14`).** `F0 7D 52 14 <slot, 5 bytes> F7`. Any other payload length is an error ("Invalid
FLASH ERASE command"). The slot is the number the device reports in its lists: 1 to 39 for patches and 40
to 51 for resources (40 plus the position in the resource list). A slot with nothing in it is ignored.
Because the device tells patch slots from resource slots with `slot - 1 < 39`, a patch in slot 40 cannot be
erased, and erasing "slot 40" erases the first resource (`ProgramManager.cpp:495-515`,
`MidiHandler.cpp:305-314`). The same range is used when the device reads a patch back (`MidiHandler.cpp:345-357`).
Resources move up in the list when an earlier one is erased.

**Reset the device (`7D`).** `F0 7D 52 7D F7`. The device restarts (`MidiHandler.cpp:391-393`); its MIDI
ports disappear and come back.

## Requests and replies

A request is a control change `B0 43 <value>` (controller 67, `REQUEST_SETTINGS`). The device acts on a control
change, a program change or a note only when its input channel is omni (the default) or the message's channel
(`MidiHandler.cpp:44-57`, `:114-151`); SysEx commands do not depend on the channel (`:381-386`). The app does not
know the channel: the request that would return the device's configuration is a control change too. It sends on
channel 1. When the device has answered nothing 1.5 seconds after connecting, the app asks for the firmware
version on channels 2 to 16, 300 ms apart, and uses the channel whose request is answered for every control
change, program change and note it sends from then on, and asks for the device id again. A device that answers on
none of them is reported on the device page ("No reply"), and the app goes on with channel 1.
The value selects the reply:

| Value | Request | Reply |
|---|---|---|
| `01` | patch names | one message `01` per patch slot, then a program change with the running patch |
| `04` | resource names | one message `04` per resource |
| `20` | firmware version | `20`, a string |
| `21` | device id | `21`, a string `XXXXXXXX:XXXXXXXX:XXXXXXXX` |
| `22` | program message | `22`, a string, only when the patch has one pending |
| `23` | device stats | `23`, a string, only on firmware built with stack, storage or bootloader debug |
| `24` | program stats | `24`, a string such as `Memory: 1234`; or `30` when the device has an error |
| `00`, `7F` | everything | version, bootloader version, message, stats, status |

The device also answers `03` (settings, as configuration messages `03`) and `25` (bootloader version). It has
no reply for `02`; parameter names are sent by the device without a request (`MidiHandler.cpp:114-151`).

Replies with a name (`MidiController.cpp:206-221`, `:123-134`, `:102-121`):

    F0 7D 2x <01 | 04> <slot> <name> 00 <size, 5 bytes> <crc, 5 bytes> F7

The name is up to 16 characters, `size` the data size and `crc` its CRC-32. `slot` is 0 for the patch that
is running now (listed with its size and a checksum of 0), 1 to 40 for stored patches, and 40 plus the
position for resources. The host reads the slot, name and size; for patches it also decodes the checksum
and does not use it; for resources it does not read the checksum (`owlCmd.js:174-197`).

The strings in the other replies run from byte 4 to the byte before `F7` and are not zero terminated; a program
message has at most 62 characters (`MidiController.cpp:240-360`). The firmware version is
`<hardware> <version>`, for example `Genius v22.6.0` (`Owl.cpp:212`, `device.h:7`); the host uses it to tell OWL2 from OWL3
devices (`spa/src/lib/devicePlatform.js`).

The host asks for the firmware version and device id when it connects, for the patch names, resource names
and device stats when the device page opens or a list changes, and for program stats and program message
every two seconds while it is not uploading.

## Errors

When a check fails the device records an error status and message. The first error stays until it is
cleared, which a new upload does (`errorhandlers.c:32-35`, `FirmwareLoader.hpp:117-119`). A program stats request (`24`) is
answered with `30 Error 0x<code> <message>` while an error is recorded
(`MidiController.cpp:310-332`). The error is not sent unprompted: the host sees an error from an upload,
store, save or run only when it asks for the stats.

After the last message of an upload and its store, save or run command, the app asks for the program stats, and asks
again every 500 ms until the device answers or 5 seconds have passed. A normal stats reply completes the action. An
`30` reply fails it, and the dialog shows the device's text ("Error 0x0001 Invalid patch magic"). Without any reply in
5 seconds the action fails with a message that the transfer is not confirmed, and so does a device that is
disconnected meanwhile. "Completed" therefore means that the device took the data and the command and recorded no
error. The device writes flash in a background task, so a failure in that task is not seen.

Messages the loader records (`FirmwareLoader.hpp`, `MidiHandler.cpp`): "Invalid SysEx package", "SysEx too
big", "SysEx package out of sequence", "SysEx package too big", "Invalid SysEx size", "Missing checksum",
"Invalid SysEx checksum", "Invalid STORE command", "Invalid STORE slot", "Patch too small", "Invalid patch
magic", "Patch too big", "Invalid SAVE command", "Invalid SAVE name", "Resource too big", "No program to
run", "Invalid FLASH ERASE command", "SysEx buffer overflow".

## Order of a transfer

Patch to a slot:

1. Upload: package 0 (size), data packages, last package (checksum).
2. Store: `11` with the slot.
3. Request patch names (`01`) to see the result.

Patch to run:

1. Upload as above.
2. Run: `12`.

Resource:

1. Upload as above.
2. Save: `17` with the file name.
3. Request resource names (`04`).

When the device page lists patches or resources, the app does not wait a fixed time. After a successful store or
save it requests the list as soon as the program stats have confirmed the transfer. After an erase, a delete of one
slot or a reset it requests the list once the device answers a program stats request again (asked every 500 ms,
for at most 10 seconds, after which it asks anyway), because the device erases in a background task and rebuilds
its registry at the end (`ProgramManager.cpp:449-521`); a list requested earlier can be stale or incomplete. A
device that disconnects meanwhile is not asked.

Uploading takes the device out of its normal operation: it stops the running patch (`FirmwareLoader.hpp:81-107`;
only the Xibeca keeps it running for a small upload), and a store or erase stops it while flash is written.

## Settings

The host asks for the configuration with the request `B0 43 03`. The device answers with one message `03` per
setting, from a background task (`MidiController.cpp`, `SendSettingsTask`), after a program change and the patch
parameters:

    F0 7D 2x 03 <name, 2 characters> <value in hexadecimal> F7

The value has no prefix and no padding; a negative value may be written with a minus sign. The settings reported
are `FS` sample rate, `BD` bit depth, `DF` data format, `BS` block size, `BY` codec bypass, `SW` codec left/right
swap, `PC` program change button, `BL` bootloader lock, `IO` and `IS` CV input offset and scale, `OO` and `OS` CV
output offset and scale.

The host sets a setting with `F0 7D 52 03 <name> <value in hexadecimal> F7` (`handleConfigurationCommand`,
`MidiHandler.cpp`). The device does not acknowledge it. It also takes settings it never reports: `IG` and `OG` codec
input and output gain, `HP` input high-pass filter, `MI` and `MO` MIDI input and output channel (-1 is omni, 0 to 15
the channels), `BE` and `BM` digital bus, `EP` expression pedal. `MI` changes the channel on which the device then
listens, so the host moves to it. A codec setting (`BY`, `IG`, `OG`, `HP`, `SW`) is applied only on a device with a
codec, and each codec chip implements some of them (see `docs/device-page.md`).

Command `16` writes the settings the device holds to its flash; `15` returns them to the firmware defaults and
restarts the patch. Neither is acknowledged.

Command `18` with a slot (a 5-byte integer, as for erase) makes the device send that patch or resource as an upload
(`MidiController.cpp`, `SendResourceTask`): a message with index 0 and the size, messages with the data (203 bytes
each, 7-bit encoded), and a last message with the CRC-32, all as `F0 7D 2x 10 <index, 5 bytes> ... F7`. An empty
slot makes the device record "Invalid SEND command" and send nothing.
