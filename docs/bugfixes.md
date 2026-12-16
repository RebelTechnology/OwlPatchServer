# Bug fixes

Every bug fix made while moving the patch library, with what was wrong and the commit.

- The Source tab of a patch with a `github.com` source crashed with `ReferenceError: url is not defined` when the
  client could not fetch that source (a non-OK GitHub contents response, e.g. offline or a non-public repo):
  `fetchPatchSourceCodeFiles.js`'s GitHub error branch referenced an undefined `url` instead of `fileUrl`, so an
  uncaught ReferenceError leaked out of the thunk instead of the handled `FETCH_PATCH_SOURCE_FILE_ERROR`. Two
  sibling guards in the same file threw `new error(...)` (lowercase) with the same effect. Surfaced by the
  functional UI check on migrated data. Fixed in "Fix the GitHub source fetch error path: undefined `url` and
  `new error`".

- `lib/owlCmd.js` imported a named export (`availableParameterIds`) that does not exist and never used it;
  `lib/index.js` re-exported a default that `owlCmd.js` does not have. Babel let both through as `undefined`.
  Fixed in "Replace webpack 1, Babel 6 and karma with Vite".
- `SearchInput.spec.js` used an undefined `SET_PATCHLIST_SEARCH_TERM`; fixed in "Port the unit tests to Vitest,
  add tests for the dev proxy".
- The Source tab of every patch page crashed (React error #130, "element type is invalid: got object"):
  `react-ace` 3 is CommonJS with `exports.default`, and because `spa/package.json` is `"type": "module"`
  the bundler imports CommonJS as Node does, so `import AceEditor from 'react-ace'` gave the `exports`
  object. Fixed in "Fix the Source tab: unwrap react-ace's CommonJS default export".
- A patch page opened with a tab in its URL (`/patch/<name>#Source`, as the tabs link) threw
  `ReferenceError: _ is not defined` and rendered nothing; the Edit button had the same call.
  `PatchDetailsPage` passed a bare `_` as an unused argument, which only worked because WordPress
  loads underscore.js as a global. Fixed in "Fix patch pages opened with a #tab: do not rely on
  WordPress's global _".
- On the device page with no device connected, switching between the Patches and Resources tabs threw
  `TypeError: Cannot read properties of undefined (reading 'send')`: `DevicePage` asked the device for
  its lists over a MIDI output that does not exist. The lists only show when a device is connected.
  Fixed in "Fix the device page tabs without a device: only ask a connected device".
- `GET /patches?author.wordpressId=7` never matched anything: the filter value is a query-string (so a string), but
  the author's `wordpressId` is stored as a number. It is the filter a "My patches" link needs. Fixed in "Make the
  author.wordpressId filter of GET /patches match numbers".
- `POST /patches` and `PUT /patch/:id` answered every invalid patch with `500` and a bare message. `validate()` was
  called outside the promise chain (`Promise.resolve(patch.validate())`), so its error was thrown synchronously
  into Express instead of reaching `errorResponse`. The SPA reads `type: 'not_valid'` and `field` from the 400 body
  to mark the field in the form, so no field error was ever shown. Fixed in "Answer invalid patches with 400 and the
  field, not 500".
- `POST /patches` with a `name` that is not a string (a number, array or object), and `PUT /patch/:id` with no
  `name` or a non-string one, crashed in `generateSeoName()` (`this.name.replace is not a function`) and answered
  500. They now answer 400 with `field: 'name'`. Fixed in "Answer 400 for a patch name that is not a string".
- A user could star a patch any number of times. `addStar` guarded with `'starList.user': {$ne: userId}`, but stars
  are stored as `{userId, timeStamp}`, so the guard matched every patch, and `$addToSet` treated each star as new
  because of its different `timeStamp`. Fixed in "Stop a user starring the same patch more than once".
- `POST /patch/:id/sources` answered 500 instead of 400 with the list of failed files when WordPress refused every
  file: it then called `addSources` with an empty list, which rejects it. Fixed in "Answer 400, not 500, when
  every source file upload fails".
- `DELETE /patch/:id` with the API token threw instead of returning the error, so the 401 body lacked
  `success: false` and `status` like every other error. Fixed in "Return the API-user 401 of DELETE /patch/:id like
  the other errors".
- A malformed patch id answered `500 "Internal error."` (or a bare `500` with the driver's message on
  `GET /patch/:id`) on `GET /patch/:id`, `PUT /patch/:id` and the star routes, because the id reached the database
  driver before anything checked it; `DELETE /patch/:id` and the build routes already answered `400`. Every route that
  takes a patch id now answers `400 "Invalid patch ID."` in the standard error shape. Fixed in "api: sign in with
  OpenID Connect, sessions in Mongo, uploads and downloads in the API" (b7d400a).
- `GET /patch/` without a `seoName` (or with one that is not a string, such as `?seoName[$ne]=x`) answered `500
  { message, status }`, with no `success`, unlike every other error. It now answers `400 { success: false, status:
  400, message: "Invalid seoName." }`. Same commit.
- `POST /patch/:id/star` for a patch that does not exist answered `200` and stored nothing, so the SPA showed a star
  that was gone on reload. It now answers `404 "Patch not found."`. Same commit.
- `POST /patches` answered a `url` built from the WordPress base URL and the old `/patch-library/patch/<seoName>`
  path. It is now `<PUBLIC_BASE_URL>/patch/<seoName>`, a page of the new site. Same commit.
- A patch's source files stayed on the WordPress server for ever: deleting a patch left its uploaded files (nothing
  called the plugin's delete action). Deleting a patch now deletes its upload directory. Same commit.
- The source upload plugin refused every upload by a non-admin to an existing patch: its check needed
  `author.type === 'wordpress'`, which the API never stored. The owner may now upload to their own patch. Same
  commit.
- The upload extension check compared case-sensitively, so `Gain.CPP` was refused although `Gain.cpp` is allowed; it
  now compares in lowercase. Same commit.
- OwlProgram's `web.mk` compiles a Maximilian patch's main `.cpp` on its own as well as inside
  `MaximilianPatch` (`compile.mk` leaves it out, `web.mk` filters the wrong variable), so a Maximilian patch's web
  build failed with "unknown type name 'maxiOsc'". The compiler service writes that one file to the job's build
  directory, which is on the include path and never globbed, so the published image builds it without an OwlProgram
  change (`compiler/src/types.js`, "compiler: the remaining compilation types and the compile matrix").
- The Heavy build (`api/lib/patch-build-heavy.js`) ran a shell command with the patch name and every parameter name
  pasted in double quotes (`PATCHNAME="${patch.name}" ... sh compile-heavy.sh`), so a patch owner could run commands
  on the API host by naming a patch or parameter with `"`, `$(...)` or a backtick. It also only found uploaded
  sources under the WordPress URL form, so a Heavy patch with files stored by the new API (`/api/patch/<id>/files/`)
  could not be built. The API now sends the sources to the compiler service and runs no command at all. Fixed in
  "API: build patches with the compiler service instead of the PHP builder".
- The Source tab of a patch whose files were uploaded through the new API crashed (`TypeError: Cannot read
  properties of undefined (reading 'indexOf')`) and rendered blank: the API stores an uploaded file as a relative
  URL (`/api/patch/<id>/files/<name>`), and `PatchCode`'s `isGitHubfile`/`isHostedFile` (and the source fetch's
  `isGithubFile`) read `parseUrl(url).authority`, which a relative URL does not have. A URL with no host now counts
  as hosted, not GitHub (`spa/src/utils/sourceUrl.js`). Fixed in "spa: do not crash the Source tab on a relative
  (API-hosted) source URL".
- A new patch's uploaded files were never moved to the patch: the SPA did not send the `fileUploadToken` of
  `POST /api/uploads` with `POST /api/patches`, so the files stayed in the temporary directory (deleted after 24
  hours). The SPA then rewrote the tmp URLs itself with `/\/tmp-.+\//`, which also dropped the `/files/` segment,
  so the Source tab showed "file url error" and the next save of the patch was refused ("URL does not seem to
  belong to a source file hosted on our servers."). The SPA now sends the token and keeps the URLs the API
  answers; on the edit page uploads go straight to the patch. Fixed in "spa: send the upload token when creating
  a patch, keep the URLs the API answers".
- `GET /patches` listed every patch, including unpublished (private) ones, to everyone (a FIXME in the route): a
  public site showed drafts, and anyone could read another user's unsaved-for-publication patch from the list. The
  list now excludes unpublished patches, except that an authenticated caller still sees their own (so My Patches
  works); admins are not special in lists. Retrieval by direct link (`GET /patch/:id`, `?seoName=`) is unchanged, as
  the private-patch policy. Fixed in "api: exclude private patches from lists (private-patch list leak)".
- A SOUL patch whose `[[ main ]]` processor or graph is named differently from its main file did not build
  (`error: 'ctx' was not declared`): the compiler, as `patch-builder.php` did, left `SOULCLASS` to default to the
  main file's base name, so `SoulPatch.hpp` named a class `soul generate --cpp` had not produced. The SOUL example
  `DiodeClipper.soul` (graph `Diode`) is one. The compiler now reads the `[[ main ]]` name from the source (for a
  `.soulpatch`, from the `.soul` files its `source` names), checks it is an identifier and passes `SOULCLASS=`; with
  none marked, make's default is kept. Fixed in "compiler: take a SOUL patch's class from its [[ main ]] processor
  or graph".
- A patch with no `author` field answered `GET /patch/:id` and `?seoName=` with a 500 (`patch.author.wordpressId`
  of `undefined`), on the live API as here; deleting or compiling it as a non-admin did the same instead of a 401.
  The live data has one (Simple_Sampler, `56bb64169bb151272d3b7a32`, an unpublished draft of 2016); the parity
  run on the live-data subset found it. The routes now treat a missing author as no author: the page is
  returned without one, and only an admin may change the patch. Fixed in "api: answer a patch without an author
  instead of a 500".
- Signing in through the live WordPress failed at the callback with `OPError 401` at `Client.grant`: the API sent
  the client secret in an `Authorization: Basic` header (openid-client's default `client_secret_basic`), and
  WordPress core handles that header itself (application-password auth on REST requests) before the OpenID Connect
  Server plugin sees it, answering the token exchange with its own `invalid_username` 401. The API now sets
  `token_endpoint_auth_method: 'client_secret_post'`, so the secret travels in the request body and reaches the
  plugin. Found at the cutover bring-up; fixed in c3db949 "Use client_secret_post for the OIDC token request".
  The gate missed it because its local WordPress ran over plain HTTP on 127.0.0.1, where application-password
  auth is off; see the following test commits for the checks that now catch it.
- `sendNoteOn` sent MIDI status `0x80` (note off) and `sendNoteOff` sent `0x90` (note on), so notes played from the
  on-screen keyboard to a connected device were inverted. The live site's `owlCmd.js` has the same swap, so this is
  a fix over it, not parity. They now send `0x90` and `0x80`; `spa/test/owlCmdNotes.test.js` proves the bytes.
  Fixed in b7e1c43 "owlCmd: send note on as 0x90 and note off as 0x80".
- Navigating to a path that carried a query string (`/patches/x?ref=y#Play`) put the `?` inside the location pathname,
  which react-router rejects, so the query string was lost or the navigation failed. `customHistory` now splits the
  search from the pathname and keeps it. Fixed in ecf55a4 "Keep the query string when navigating to a path with ? and #".
- A compile whose answer lacked one of the wanted outputs (say the web build) still wrote the ones it had (the
  `.syx`) and then reported a failure, so a failed compile could replace the last good device build.
  `storeOutputs` now writes nothing unless every wanted output is there. Fixed in "API: build records per patch
  and platform; a failed compile keeps the last good build" (`api/test/build-records.test.js`, "an answer that lacks
  an output").
- OwlProgram v24.1 (hvcc 0.17.3) cannot build a Pd patch whose parameters are classic `[r Channel-A]` receivers:
  hvcc's OWL templates compute a default the generator never sets (`c2owl: unsupported operand type(s) for -:
  'NoneType' and 'int'`). OwlProgram's own templates, before v24.1, skipped it. Fixed upstream in hvcc
  be7acce47f108570aed432459f011cd838941d49 "c2owl: build parameters without a default value" (#489, in no
  release); the compiler runs on two local images (`owlprogram-local:v24.1-hvccfix-owl2|owl3`, pinned by id in
  `compiler/image.conf`) that carry it, and matrix B passes the four patches on both platforms.
- With the compiler on OwlProgram v24.1, no in-browser preview started: the v24.1 web builds call `TextDecoder`
  (and `TextEncoder`, `performance`) unconditionally, and the AudioWorkletGlobalScope that runs the preview has
  none of them ("TextDecoder is not defined"). The worklet now defines minimal UTF-8 versions where the scope lacks
  them. Fixed in c39d908 "Preview worklet: give v24.1 web builds TextDecoder, TextEncoder and performance"
  (`ci/full.d/73-preview.sh`).
- Load and Store on a device sent whatever the build URL answered as the program: a 404 or 202 body (no build
  yet) went to the device as SysEx, and the URL carried `&amp;` instead of `&`. The download now rejects unless
  the answer is 200 and the failure is shown in the error dialog. Fixed in 66bb4bd "SPA: OWL3 builds on demand,
  platform question, second device via the main button" (`spa/src/lib/owlCmd.spec.js`, `test/smoke-spa.sh`).
- `POST /patches` accepted `published: true`, which skipped the publish checks that `PUT` applies (a new patch has no
  build). It now answers the same `422 publish_checks`. Tests: `api/test/patches-write.test.js`, "refuses published: true".
- Opening another patch from a patch page (a link in More like this, or from a fork to its original) changed only the
  route parameter: the page kept the old patch's state and did not fetch the new one, and a cached patch was never
  refetched, so its fork count stayed stale. The page is now mounted afresh per patch and always fetches. Fixed with
  `test/smoke-fork.sh`.
- "More like this" matched the same author only by WordPress ID, so a patch whose author has a name and no ID got
  no same-author patches (19 published patches in the live dump had an empty row). Such a patch now matches
  published patches under the same author name. Tests (`api/test/related-fork.test.js`).
- Rack: removing the last Player left the rack's own source playing in its place: a device input with no cable heard it
  (stopped Players started to sound, playing ones played on), because the worklet only silenced such inputs while a
  Player was in the row. A rack that has had a Player now keeps them silent after it is removed; the patch page, which
  has no Player, still hears the source. Tests (`test/rack-worklet.mjs`, both cases, in the quick gate).
- Rack: removing a Player (or any module) still left its sound in the rack. The earlier fix remembered that the rack
  had had a Player, which kept only that case silent. The worklet now disconnects a removed module fully: the audio
  inputs its cables fed go silent instead of falling back to the rack's own source, whether the Player was stopped or
  playing, and the "has had a Player" memory is gone. The patch page, which has no Player and no removed module, still
  hears the source. Tests (`test/rack-worklet.mjs`: stopped, playing, a removed keyboard, one of two
  Players, and the patch page; in the quick gate).
- Rack: the Play button read Play, and stayed black (dark text on the accent) while it said Stop. It now reads Sound
  while stopped and Stop while running, as the patch page's button does, in the page's normal button colours in both
  states. Tests (`spa/src/containers/RackPage/playButton.spec.js`: both labels, the colours in both states,
  and no rule for a running look).
- Patch page: the More like this row on the About tab was white text on a white page (inline `#fff` over a 8% white
  background), so only the heading showed. Each related patch is now a tile in the patch title's own colours (white on
  `#231f20`). Tests (`test/smoke-related-colours.sh`, in the quick gate: fails when a related patch's text
  colour equals its background or its contrast is under 4.5:1, and saves a screenshot of the About tab).

- Rack: a removed Player still played its sound on a preview server. The two earlier fixes silenced the inputs
  a removed module's cables fed, but only when the worklet had known the module: it cut the inputs on the `unload`
  message. A Player removed before the audio started (Play not yet pressed, or a rack opened from a link without one)
  was never loaded into the worklet, so no input was cut and every device input with no cable fell back to the rack's
  own test signal (the bass line), which is the Player's sound. The rack page now tells the worklet its rack is one of
  modules (`modules {on}`, sent when the audio starts): a device input with no cable is silent whatever the row holds;
  the patch page, which does not send it, still hears the source. Tests (`test/rack-browser.mjs`, built SPA
  in Chrome: the Player removed while playing and before the audio starts, the speaker measured silent after;
  `test/rack-worklet.mjs`, in the quick gate).
- Rack: the keyboard's Saw, Sine and Square outputs ignored the note's velocity (always the full level). Their level now
  scales with the velocity of the note held (the last note on; the earlier note's again when the last is let go); the
  MIDI outs are unchanged. Tests (`test/rack-worklet.mjs`: each output at velocity 40 against 127, and the
  MIDI events as played).

- **Play tab meter, restored with sound off.** Minimising the meter row, turning the sound off and restoring
  the row left the meter area empty, because a display drew only when data arrived. A display with the sound off now
  draws itself at rest when it is mounted. Tests (`PlayDisplays.spec.js`, `PatchPreview.collapse.spec.js`).

- **Play tab knobs and buttons did nothing.** `PatchParameters.sendValue(parameter, value)` took the value as its second argument but the knob and the push button called it with one, so the emulated patch got `NaN` (a knob) or `undefined` (a button); the knob also sent `p.value || v`, so a stored value beat the new one; and with a device connected only the device was sent, without the new value. Each knob and button now sends its new value to the emulated patch (a float as 0 to 100 percent, divided to 0 to 1; a button as 1 or 0) and, with a device connected, to the device as well. Tests (`PatchParameters.send.spec.js`, `test/smoke-play-params.sh`, `ci/quick.d/39-play-params-smoke.sh`).

- **Switching between Compare and Play stopped the sound.** Leaving the Compare tab while a second patch
  ran unmounted the compare, whose cleanup was a passive effect: it ran after the page's `componentDidUpdate` had
  connected the first patch to the speakers again, and its `dispose()` disconnected the first patch, so the sound
  stopped while the page still counted it as playing. The cleanup is now a layout effect, which React runs before
  `componentDidUpdate`. The SOUND label itself could not be reproduced in the browser; the tests check that the button
  still reads STOP and that nothing sets the sound off in either direction. Tests
  (`PatchPreview.switch.spec.js`, `test/smoke-compare.sh`).

- **About tab: More like this and Instructions colours.** The More like this row was `#231f20` while the Instructions box was set to `grey` inline (`#808080`, which also has too little contrast with white text). Both now use `#5d5d5d` with white text, from `spa/src/lib/tileColours.js`. Tests (`RelatedPatches.spec.js`, `PatchDetailsPage.spec.js`).

- **About tab: no instructions for patches with an empty instructions field.** Patches such as Buchla288Delay keep their usage text in the description and have empty instructions, so the Instructions box was not shown. The data is left as it is; the display now shows the description in the box when the instructions are empty or blank (editing still edits the instructions field). Tests (`PatchDetailsPage.spec.js`).

- **Author names did not all open the author page.** The author in More like this, the "Forked from ... by" line, the collection page and a collection's patch cards was plain text. Each now opens `/patches/authors/<name>`, like the tile and patch page author links. Tests (`AuthorLink.spec.js`, `RelatedPatches.spec.js`, `PatchFork.spec.js`, `CollectionBody.spec.js`, `CollectionPage.spec.js`, `AuthorPage.spec.js`, `PatchTileSmall.spec.js`).

- **Author page: contact link without a community username.** With no community username the page showed a generic link to the forum home. It now shows nothing; with a username it shows "To get in touch, message <username> on the OWL community forum". Tests (`AuthorPage.spec.js`, `test/smoke-spa.sh`).

- **FORK button on every tab.** The button showed on About, Play, Compare and Code. It now shows only on the Code tab; the fork count and the "Forked from" link stay on every tab. Tests (`PatchFork.spec.js`, `PatchDetailsPage.spec.js`).

- **Licence line shown for patches with no licence.** The patch page showed "Licence: not specified" when the patch had no licence. It now shows no licence line at all in that case (no label, no placeholder); the licence field on the editor is unchanged. (`PatchTileSmall.spec.js`, `test/smoke-publish.sh`).

- **Keyboard: Sine and Saw ignored the pitch bend wheel.** In Sine and Saw modes the wheel moved but the tone did not change. The tone now bends by up to two semitones, springs back with the wheel, and a bend already applied carries to notes played afterwards (`keyTone.spec.js`, `MidiKeyboard.spec.js`).

- **Keyboard: held keys stayed drawn on the old key after an octave shift.** Keys held by shift-click, shift plus a computer key or the sustain pedal kept their colour on the key they were pressed on. A shift now moves each held note an octave (released and played again at the new pitch, in MIDI, Sine and Saw modes) and draws it on the key that now carries it (`MidiKeyboard.spec.js`).

- **Play tab: meter and audio input of different heights.** When the meter row wrapped (a narrow screen) the audio input was shorter than the meter beside it. It now has the height of the meter in every mode and at every width (`test/smoke-play-layout.sh`). The Play tab also gets a RACK button between RECORD and SHARE that does what Add to rack does on the About tab (`RackButton.spec.js`).

- A gate input driving a button showed nothing on a panel whose button has no LED (the Genius, the Modular's
  pushbutton): only a pointer press drew the button pressed. The worklet now reports the buttons its gate inputs
  hold, and the panel draws a button pressed while its gate input is high, as for a pointer press
  (`test/rack-signals.mjs`).

- **Rack keyboard: velocity did not follow OwlProgram's curve, and the header meter was only a lamp.** The keyboard's Saw, Sine and Square outputs turned velocity into level linearly (velocity / 127), where a device's patch uses OwlProgram's default velocity curve (`LibSource/VelocityCurve.h`, 72 dB range: gain = (0.00781072 v + 0.00803821)^2). They now use it. The header meter was lit while a note was held; it now shows the level of the audio outputs (-60..0 dBFS), with or without a cable on them. The two MIDI sockets A and B are one USB-C socket labelled MIDI; cables on A or B in a saved rack or link move to it. Fixed with `test/rack-modules.mjs` (in the quick gate: levels at six velocities against the curve, the meter, an old rack's cables), and `test/rack-worklet.mjs`.
- **Rack LFO: Random held each value as a step.** The Random shape now moves smoothly between random points, reaching each new point at the LFO's speed. The LFO also has three outputs (unipolar 0 to 10 V, bipolar -5 to +5 V, gate), a tap tempo button and a short trace of each output in its header in place of the level meter; a cable on its old single Out stays on the unipolar output. Fixed with `test/rack-modules.mjs` (each output's range and shape per LFO shape, the continuity of Random, the traces, the tap tempo).

- **Rack level meters were yellow at -15 dBFS and never red on clipping.** The meter's colour was a gradient over the bar's width, so a bar turned yellow at about three quarters of its width. It is now green at moderate levels, yellow from -6 dBFS, orange from -3 dBFS, and red only for half a second after a level above 0 dBFS (`test/rack-ui.mjs`).

- **Rack devices were offered with the Witch first.** The order is now Modular, Lich, Genius, Magus, Witch, Generic, and a new rack's default device is the Modular (`test/rack-ui.mjs`, `libraryCatalogue.spec.js`).

- **Generic device: selection highlights too big and overlapping.** A selected knob's and its CV jack's highlights overlapped. They are smaller and leave a gap (`test/rack-ui.mjs`).

- **Magus and Genius: mapped encoders highlighted while assigning.** While a parameter was being assigned to an encoder, every encoder that already had that parameter was highlighted too. Only the encoder being assigned (on the Magus, L and R) is highlighted now (`test/rack-ui.mjs`).

- **Rack panels: headers of different heights, controls crowding them, LFO outs and sliders.** Every header, of every device and module, now has three rows of one height (the title with the remove button, the picker, the meter), so the panels under them line up. A device's title opens its menu of devices (it was a select in the header). What the rows have no room for (the route switch, the keyboard's velocity, the sequencer's reseed, length and BPM) is in a strip between the header and the panel. The LFO has an out for each shape (sine, saw, triangle, square, random, 0 to 10 V) in place of the unipolar, bipolar and gate outs, its tap tempo is a button on the panel, first of the three in the top row, and its waveform display is gone from the header; cables of an older rack or link on its old outs load on the out of its shape (the gate: the square). The Player, Speaker and LFO have a bar across their two meters that works as one vertical slider (level, master volume, speed) in place of the sliders, with the meters still showing the signal. Checks: `test/rack-panels.mjs` (new, in the quick gate), `test/rack-modules.mjs`, `test/rack-ui.mjs`.

- **Play tab: the meter and its icons were missing until SOUND was pressed.** The meter, with its minimise and display icons, was only drawn once the sound had started. It is now there from the first view, drawn at rest, at the height of the Audio Input beside it (`test/smoke-play-layout.sh`, `PlayDisplays.spec.js`).

- **Compare tab: patch B showed no controls while the sound was off.** B's knobs and buttons appeared only once its patch ran. They now show as soon as B is chosen, with the sound off or on; a change made while stopped is sent to B when it starts (`Compare.spec.js`, `test/smoke-compare.sh`).

- **Level meters: the whole bar changed colour on a peak.** On the Play and Compare tabs and in the Rack, the whole bar turned yellow, orange or red. A bar is now green up to -6 dBFS, and only the part above -6 dBFS is yellow, above -3 dBFS orange (red after a clip) (`PlayDisplays.spec.js`, `test/rack-ui.mjs`, `test/smoke-play-layout.sh`, `test/smoke-compare.sh`, `test/smoke-rack-meters.sh`).

- **Play tab: the audio input was silent after switching to another tab and back.** The audio input's source node was made once for the Play tab's audio element and kept, but the tab makes a new audio element each time it is shown, so after About and back the input played into nothing and the meters stayed at zero. The source is now made again for the element the page has (`webAudio.spec.js`, `test/smoke-play-layout.sh`, which plays an input after four trips to About and back and sees the meter move).

- **RACK and Add to rack placed a patch on a Witch.** The default device skipped the Modular and took the first panel that mapped every parameter. A patch now goes on an OWL Modular (a screen patch, which needs the OLED, on the first OLED device that fits) (`libraryCatalogue.spec.js`, `RackPatches.spec.js`).

- **The Rack page described only the focused patch.** Below the rack, each patch now has its own section with its parameter, button and output assignments on its device and a link to its patch page; the instructions are much shorter (`RackPatches.spec.js`, `test/rack-browser.mjs`).

- **Device page: device information in Courier on a white box, long values overlapping their labels.** The firmware, storage, error, device UUID, loaded patch, status and size values used the global `code` styling. They now use the page font and wrap inside their box (`OwlControl.device.spec.js`, `test/smoke-device-page.sh`).

- **Resource upload failed for sizes that are a multiple of 210 bytes.** The 7-bit encoder wrote a header byte for the next group after every full group of 7 bytes, so data whose size is a multiple of 7 ended with an empty header byte. At a multiple of 210 bytes that byte was alone in a message with no data, the device took it for the checksum package and recorded "Missing checksum", and the resource was not saved while the app reported success. No header byte is written for an empty group (`test/loader.test.js`: sizes 0, 1, 6, 7, 8, 209, 210, 211, 419, 420, 421, 630 and 2100 bytes through a simulated device).

- **Resource upload was reported as done before it was sent.** The upload promise resolved when the first message was queued, and the save command went out afterwards, so a failure in it could not be shown. The promise now resolves after the save command (`test/loader.test.js`).

- **Resource names the device cannot store were uploaded.** A name of more than 15 characters, an empty name, or one with a character above 0x7F (or a 0x00) was sent as the name, the device dropped the resource or received an invalid byte, and the app reported success. The name is checked first; if it does not fit, nothing is sent and the dialog says why (`test/loader.test.js`).

- **Patches could be stored in slot 0 and slot 40, and in fractional or NaN slots.** Slot 40 can be stored but not erased (the device erases the first resource instead), and slot 0 is not a patch slot. The app stores patches in slots 1 to 39 only, one constant for the prompt, the check and the next free slot, and rejects other values, including `NaN`, before it uploads (`test/loader.test.js`).

- **Broken parsing of the device's firmware upload messages.** The log of a firmware upload message from the device read its index and size from the wrong bytes (a one byte slice and an empty slice). The app never asks the device for resources, so the case is removed.

- **A device set to a MIDI input channel other than 1 never answered.** The control changes and program changes the app sends (list, version and status requests, parameters, buttons, the active patch) all used channel 1, which the device ignores unless its input channel is omni or 1. The app now finds the channel the device answers on and uses it, and says on the device page when none answers (`test/loader.test.js`: a device on channel 5).

- **A patch or resource the device refused was reported as loaded, stored or saved.** The device does not acknowledge anything; it records an error and sends it only in answer to a program stats request. The app reported success as soon as the last message was sent, and the error then showed as an unrelated status line. After the last message and the store, save or run command, the app now requests the program stats, waits for the reply (5 seconds at most), and fails the action with the device's message when it is an error (`test/loader.test.js`: each message of the device's error list, for store, run and save, and a device that answers late).

- **The device lists were stale after a store, an erase or a reset.** After a store or a save the app did not request the lists again, so the page and the next free slot showed the old state until a refresh. After an erase or reset it requested them after a fixed second, while the device was still erasing and rebuilding its registry, and could get an old or incomplete list. The app now requests them when the device has confirmed the transfer or answers a stats request again (`test/deviceLists.test.js`: a device that is busy for three seconds).

- Two `POST /compositions/:id/build` requests for one composition at once each found the composition with no built
  patch and each stored a new one, leaving an orphan patch and a `built` link to whichever finished last. Builds of
  a composition now run one after another, the composition is read once the earlier build has finished, and the
  later build updates the first one's patch. Fixed in "Serialise the builds of one composition".

- **A composition did not build in the compile service, and not for the web anywhere.** The compiler's OwlProgram
  overlay still held the build files from before v24.2, which do not match the v24.2 image's prebuilt libraries, and
  OwlProgram's `web.mk` did not search `LibSource/` for `PatchParameter.cpp`, which a composition builds into the
  patch. The overlay is copied again from the OwlProgram branch, whose `web.mk` now searches the directories of the
  patch's own sources. Fixed in "Refresh the compiler's OwlProgram overlay for the v24.2 toolchain".
