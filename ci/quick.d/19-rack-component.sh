#!/bin/sh
# The rack component (spa/src/rack) is its own: its files import only each other (relative, same directory),
# nothing from the app's pages, containers, components, store or packages.
set -u
cd "$(dirname "$0")/../../spa/src/rack" || exit 2
bad=$(grep -nE "^[[:space:]]*(import|export)[^\"']*from[[:space:]]*[\"']|^[[:space:]]*import[[:space:]]*[\"']|import\(" *.js | grep -vE "[\"']\./[A-Za-z0-9._-]+\.js[\"']" | grep -v "^index.js.*//")
[ -z "$bad" ] || { echo "rack imports from outside itself:"; echo "$bad"; exit 1; }
echo "rack component imports only itself"
