#!/bin/sh
# PH3 in-browser web-build preview check (ci/full.d/73-preview.sh): for each compilation type's
# matrix-A build, open the patch's Emulate preview in the real, built SPA driven by a real browser,
# press Play, and check that the web build starts, shows the patch's name and parameters, and
# produces finite, non-silent audio. This is the in-browser counterpart to compiler/test/webjs.js
# (which runs a web build in a Node VM): PLAN.md PH3 asks for the preview to be exercised in the
# SPA with agent-browser. Fails on any agent-browser page/console error and on missing content.
#
#   test/preview-browser.sh      (from the repo root or anywhere)
#
# Brings the whole stack up through test/preview-stack.sh (the real compiler compiles the six
# fixtures at startup), serves it behind the single-origin front door on 127.0.0.1, and drives it
# headless in an agent-browser session/container named after $LOOP_SESSION. A screenshot per patch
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

PREVIEW_NAME=$(printf '%s' "${LOOP_SESSION:-opl-dev}" | tr 'A-Z' 'a-z' | tr -c 'a-z0-9_\n-' '-')-preview
PREVIEW_OUT="$ROOT/build/preview"
export PREVIEW_NAME PREVIEW_OUT
# shellcheck source=test/preview-stack.sh
. "$ROOT/test/preview-stack.sh"

# A browser session named after the loop session (its own container).
SESSION="${LOOP_SESSION:-local}-preview"
: "${AGENT_BROWSER_DEFAULT_TIMEOUT:=20000}"
export AGENT_BROWSER_DEFAULT_TIMEOUT
ab() { agent-browser --session "$SESSION" "$@"; }

status=0
step=""
cleanup() {
  ab close >/dev/null 2>&1
  # The loop wrapper only removes its container when `close` is the first argument (backlog c54b04f9).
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

# For each patch: open #Emulate, inject the audio hook, press Play, assert the build starts and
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
  ab open "$SITE/patch/$seo#Emulate" >/dev/null 2>&1 || fail "could not open $seo"
  wait_for "document.querySelectorAll('$TAB').length === 4" "the patch page for $seo"
  expect_text '.patch-library' "$name"
  # Make sure the Emulate tab is active (the #Emulate hash selects it; click to be safe).
  ab find role listitem click --name "Emulate" >/dev/null 2>&1 || ab click "$TAB:nth-child(3)" >/dev/null 2>&1
  wait_for "[...document.querySelectorAll('.patch-preview-buttons button')].some(b => b.textContent.trim() === 'Play' && !b.disabled)" "an enabled Play button for $seo"

  # The parameters the patch declares are listed in the preview; check each.
  if [ -n "$params" ]; then
    for p in $(printf '%s' "$params" | tr '|' '\n'); do
      pn=$(printf '%s' "$p" | tr '_' ' ')
      expect_text '.patch-library' "$pn"
    done
  fi
  check_errors

  step="patch $key ($seo) audio"
  # Inject the measuring hook before the build loads, then press Play.
  ab eval "$HOOK" >/dev/null 2>&1 || fail "could not inject the audio hook"
  ab find role button click --name Play >/dev/null 2>&1 || fail "could not press Play"
  # The build loads and starts; the analyser tap begins polling (blocks advance on a timer).
  wait_for "window.__previewAudio && window.__previewAudio.taps > 0 && window.__previewAudio.blocks > 2" "the preview to start for $seo"

  # Feed an input sample so pass-through patches (cpp, gen, pd, maximilian) produce output, as
  # test/smoke-spa.sh does; synths (faust with button A, soul with a MIDI note) also get their
  # stimulus below. Reset the measured peak so the non-silent check reflects audio after the input
  # and stimulus are applied.
  ab select '#patch-test-source' synth >/dev/null 2>&1 || fail "no audio input selector for $seo"
  wait_for "(a => a && a.readyState >= 2 && a.currentTime > 0 && !a.error)(document.getElementById('patch-test-audio'))" "the input sample to play for $seo"

  # Apply the per-type stimulus (a button or a MIDI note). The web build exports its WEB_* functions
  # on the global Module (spa/src/lib/webAudio.js uses the same), so drive them directly as
  # compiler/test/webjs.js does, from the per-type opts in the manifest (test/preview/patches.js).
  stim=$(node -e '
    const a=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));
    const w=(a[+process.argv[2]].web)||{};
    const js=[];
    (w.buttons||[]).forEach(b=>js.push("M.cwrap(\"WEB_setButton\",null,[\"number\",\"number\"])("+(+b)+",1)"));
    (w.midi||[]).forEach(m=>js.push("M.cwrap(\"WEB_processMidi\",\"number\",[\"number\",\"number\",\"number\",\"number\"])(0,"+(+m[0])+","+(+m[1])+","+(+m[2])+")"));
    process.stdout.write(js.join(";"));
  ' "$PATCHES" "$i")
  if [ -n "$stim" ]; then
    ab eval "(function(){var M=window.Module; if(!M||!M.cwrap){return 'no-module';} try{$stim;}catch(e){return 'stim-error: '+e.message;} return 'ok';})()" > "$OUT/$key-stim.out" 2>&1 \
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
  ab find role button click --name "Stop Audio" >/dev/null 2>&1 || ab click '.patch-preview-buttons button' >/dev/null 2>&1
  check_errors

  i=$((i + 1))
done

if [ $status -eq 0 ]; then
  echo "preview-browser ok ($count patches; screenshots in $OUT)"
else
  echo "preview-browser FAILED (screenshots in $OUT)"
fi
exit $status
