#!/bin/sh
# in-browser web-build preview check (ci/full.d/73-preview.sh): for each compilation type's
# matrix-A build, open the patch's Play-tab preview in the real, built SPA driven by a real browser,
# press SOUND, and check that the web build starts, shows the patch's name and parameters, and
# produces finite, non-silent audio. This is the in-browser counterpart to compiler/test/webjs.js
# (which runs a web build in a Node VM): the preview is also exercised in the
# SPA with agent-browser. Fails on any agent-browser page/console error and on missing content.
#
#   test/preview-browser.sh      (from the repo root or anywhere)
#
# Brings the whole stack up through test/preview-stack.sh (the real compiler compiles the six
# fixtures at startup), serves it behind the single-origin front door on 127.0.0.1, and drives it
# headless in an agent-browser session/container named after $OPL_SESSION. A screenshot per patch
# and a contact grid go to test/out/preview/. Needs docker, node, python3 and agent-browser.
set -u
cd "$(dirname "$0")/.." || exit 2
ROOT=$(pwd)

command -v docker >/dev/null 2>&1 || { echo "preview-browser: docker not found" >&2; exit 1; }
command -v node >/dev/null 2>&1 || { echo "preview-browser: node not found" >&2; exit 1; }
command -v python3 >/dev/null 2>&1 || { echo "preview-browser: python3 not found" >&2; exit 1; }
command -v agent-browser >/dev/null 2>&1 || { echo "preview-browser: agent-browser not found" >&2; exit 1; }

OUT="$ROOT/test/out/preview"
rm -rf "$OUT"
mkdir -p "$OUT" || exit 2

PREVIEW_NAME=$(printf '%s' "${OPL_SESSION:-opl-dev}" | tr 'A-Z' 'a-z' | tr -c 'a-z0-9_\n-' '-')-preview
PREVIEW_OUT="$ROOT/build/preview"
export PREVIEW_NAME PREVIEW_OUT
# shellcheck source=test/preview-stack.sh
. "$ROOT/test/preview-stack.sh"

# A browser session named after $OPL_SESSION (its own container).
SESSION="${OPL_SESSION:-local}-preview"
: "${AGENT_BROWSER_DEFAULT_TIMEOUT:=20000}"
export AGENT_BROWSER_DEFAULT_TIMEOUT
ab() { agent-browser --session "$SESSION" "$@"; }

status=0
step=""
cleanup() {
  ab close >/dev/null 2>&1
  # The agent-browser wrapper only removes its container when `close` is the first argument.
  agent-browser container stop >/dev/null 2>&1
  preview_stack_cleanup
}
trap cleanup EXIT
trap 'exit 130' INT TERM

fail() {
  echo "FAIL [$step]: $*"
  status=1
  ab screenshot "$OUT/fail-$(echo "$step" | tr -c 'a-zA-Z0-9-' '_').png" >/dev/null 2>&1
}

check_errors() {
  errs=$(ab errors 2>&1)
  [ -n "$errs" ] && fail "page errors: $errs"
  cons=$(ab console 2>&1 | grep '^\[error\]')
  [ -n "${1:-}" ] && cons=$(printf '%s\n' "$cons" | grep -v -- "$1")
  [ -n "$cons" ] && fail "console errors: $cons"
  ab errors --clear >/dev/null 2>&1
  ab console --clear >/dev/null 2>&1
}

expect_text() {
  got=$(ab get text "$1" 2>&1) || { fail "no element $1"; return; }
  printf '%s' "$got" | grep -qiF -- "$2" || fail "$1 does not show '$2' (shows: $(printf '%s' "$got" | head -c 300))"
}

wait_for() { ab wait --fn "$1" >/dev/null 2>&1 || fail "timed out waiting for $2"; }

# --- bring the stack up ------------------------------------------------------------------
preview_stack_prepare || { echo "preview-browser: could not prepare the stack" >&2; exit 1; }
preview_stack_backends || { echo "preview-browser: could not start the backends" >&2; exit 1; }

PATCHES="$PREVIEW_OUT/patches.json"
[ -s "$PATCHES" ] || { echo "preview-browser: no patch manifest at $PATCHES" >&2; exit 1; }
count=$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).length)' "$PATCHES")
echo "preview-browser: $count patches on $SITE"

HOOK=$(cat "$ROOT/test/preview/audio-hook.js")
TAB='.patch-library > ul.tab-nav > li'

ab set viewport 1280 900 >/dev/null 2>&1 || { echo "agent-browser did not start" >&2; exit 1; }

# For each patch: open #Play, inject the audio hook, press SOUND, assert the build starts and
# produces finite non-silent audio, and that the patch name and parameters are shown. The web
# opts (buttons/midi) per type come from the manifest (test/preview/patches.js): a Faust patch
# needs button A pressed and a SOUL synth a MIDI note to be heard.
i=0
while [ "$i" -lt "$count" ]; do
  entry=$(node -e 'const a=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const e=a[+process.argv[2]];process.stdout.write([e.key,e.seoName,e.name,(e.paramNames||[]).join("|")].join("\t"))' "$PATCHES" "$i")
  key=$(printf '%s' "$entry" | cut -f1)
  seo=$(printf '%s' "$entry" | cut -f2)
  name=$(printf '%s' "$entry" | cut -f3)
  params=$(printf '%s' "$entry" | cut -f4)

  step="patch $key ($seo) load"
  ab open "about:blank" >/dev/null 2>&1; ab errors --clear >/dev/null 2>&1; ab console --clear >/dev/null 2>&1
  ab open "$SITE/patch/$seo#Play" >/dev/null 2>&1 || fail "could not open $seo"
  wait_for "document.querySelectorAll('$TAB').length === 4" "the patch page for $seo"
  expect_text '.patch-library' "$name"
  # Make sure the Play tab is active (the #Play hash selects it; click to be safe).
  ab find role listitem click --name "Play" >/dev/null 2>&1 || ab click "$TAB:nth-child(2)" >/dev/null 2>&1
  wait_for "[...document.querySelectorAll('.play-buttons button')].some(b => b.textContent.trim() === 'SOUND' && !b.disabled)" "an enabled SOUND button for $seo"

  # The parameters the patch declares are listed in the preview; check each.
  if [ -n "$params" ]; then
    for p in $(printf '%s' "$params" | tr '|' '\n'); do
      pn=$(printf '%s' "$p" | tr '_' ' ')
      expect_text '.patch-library' "$pn"
    done
  fi
  check_errors

  step="patch $key ($seo) audio"
  # Inject the measuring hook before the build loads, then press SOUND.
  ab eval "$HOOK" >/dev/null 2>&1 || fail "could not inject the audio hook"
  ab find role button click --name "SOUND" >/dev/null 2>&1 || fail "could not press SOUND"
  # The build loads and starts; the analyser tap begins polling (blocks advance on a timer).
  wait_for "window.__previewAudio && window.__previewAudio.taps > 0 && window.__previewAudio.blocks > 2" "the preview to start for $seo"

  # Feed an input sample so pass-through patches (cpp, gen, pd, maximilian) produce output, as
  # test/smoke-spa.sh does; synths (faust with button A, soul with a MIDI note) also get their
  # stimulus below. Reset the measured peak so the non-silent check reflects audio after the input
  # and stimulus are applied.
  # The mini player starts on Jazz Guitar (there is no No input); next steps Rock Beat, Synth Lead; play starts the input.
  for _ in 1 2; do ab click '.mini-player-next' >/dev/null 2>&1 || fail "no mini player"; done
  wait_for "document.querySelector('.mini-player-track').dataset.value === 'synth-lead'" "the mini player on Synth Lead"
  ab click '.mini-player-play' >/dev/null 2>&1 || fail "no mini player play button"
  wait_for "(a => a && a.readyState >= 2 && a.currentTime > 0 && !a.error)(document.getElementById('patch-test-audio'))" "the input sample to play for $seo"

  # Apply the per-type stimulus (a button or a MIDI note). The patch runs in an AudioWorklet, so drive it
  # through the page's patch instance (window.__owlPatchAudio, spa/src/lib/webAudio.js), from the per-type opts in the manifest (test/preview/patches.js).
  stim=$(node -e '
    const a=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));
    const w=(a[+process.argv[2]].web)||{};
    const js=[];
    (w.buttons||[]).forEach(b=>js.push("M.setButton("+(+b)+",1)"));
    (w.midi||[]).forEach(m=>js.push("M.processMidi("+(+m[0])+","+(+m[1])+","+(+m[2])+")"));
    process.stdout.write(js.join(";"));
  ' "$PATCHES" "$i")
  if [ -n "$stim" ]; then
    ab eval "(function(){var M=window.__owlPatchAudio; if(!M||!M.setButton){return 'no-module';} try{$stim;}catch(e){return 'stim-error: '+e.message;} return 'ok';})()" > "$OUT/$key-stim.out" 2>&1 \
      || fail "could not apply the stimulus"
    grep -q 'no-module\|stim-error' "$OUT/$key-stim.out" && fail "stimulus problem: $(cat "$OUT/$key-stim.out")"
  fi
  ab eval "window.__previewAudio.peak = 0" >/dev/null 2>&1

  # Require finite, non-silent output after the input/stimulus.
  wait_for "window.__previewAudio.blocks > 2 && window.__previewAudio.finite && window.__previewAudio.peak > 1e-4" \
    "finite, non-silent audio from $seo"
  peak=$(ab eval "window.__previewAudio ? window.__previewAudio.peak.toFixed(4) : 'none'" 2>&1)
  blocks=$(ab eval "window.__previewAudio ? window.__previewAudio.blocks : 0" 2>&1)
  echo "  $key: $blocks blocks, peak $peak"
  ab screenshot "$OUT/$key-$seo.png" >/dev/null 2>&1
  check_errors

  step="patch $key ($seo) stop"
  ab click '.toggle-sound' >/dev/null 2>&1 || fail "could not press SOUND to stop the audio"
  check_errors

  i=$((i + 1))
done

if [ $status -eq 0 ]; then
  echo "preview-browser ok ($count patches; screenshots in $OUT)"
else
  echo "preview-browser FAILED (screenshots in $OUT)"
fi
exit $status
