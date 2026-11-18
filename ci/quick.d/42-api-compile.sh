#!/bin/sh
# DEL4, the API side: PUT /builds/:id builds through the compiler service. api/test/compile.test.js runs the real
# app in-process against a stub compiler (and a stub GitHub) on 127.0.0.1: the POST /compile body, the time-out
# ordering (the client waits longer than COMPILE_TIMEOUT), 503 mapped to "try again", a compile error kept as
# HTTP 200 success:false, the response shape the SPA reads and where the builds are stored. Offline, seconds.
# The real compiler is ci/full.d/72-api-compiler-int.sh.
set -eu
cd "$(dirname "$0")/../../api"
[ -d node_modules ] || npm ci --no-audit --no-fund --prefer-offline
mkdir -p build
if ! npx vitest run test/compile.test.js > build/api-compile.log 2>&1; then
  tail -n 80 build/api-compile.log
  echo "42-api-compile: compile tests failed (full log: api/build/api-compile.log)" >&2
  exit 1
fi
grep -E "Test Files|Tests " build/api-compile.log | sed 's/\x1b\[[0-9;]*m//g'
# No PHP builder or child process is left on the build path.
if grep -rnE "child_process|child-process-promise|'php |PATCH_BUILDER_PATH|HEAVY_BUILD_SCRIPT_PATH|BUILD_SOURCE_PATH|BUILD_TEMP_PATH|patchBuilder" lib routes app.js; then
  echo "42-api-compile: the old build path is still in api/" >&2
  exit 1
fi
echo "42-api-compile: ok"
