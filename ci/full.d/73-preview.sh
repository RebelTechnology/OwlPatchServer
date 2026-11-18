#!/bin/sh
# DEL4 in-browser web-build preview check (PH3): each compilation type's matrix-A build opened in
# the real SPA preview with agent-browser, checked that it starts, shows the patch's name and
# parameters and produces finite, non-silent audio. compiler/test/webjs.js checks a web build in a
# Node VM; this is the in-browser counterpart PLAN.md PH3 asks for. Slow (brings up the compiler,
# Mongo, the API and a browser, and compiles six patches): full gate only. Needs docker, node,
# python3 and agent-browser.
exec "$(dirname "$0")/../../test/preview-browser.sh"
