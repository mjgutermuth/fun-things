#!/bin/sh
# Uses macOS's built-in JavaScriptCore, so there's nothing to install.
cd "$(dirname "$0")/.."
JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc
exec "$JSC" recipe.js --module-file=tests/test.mjs
