#!/bin/sh
# Runs the tests with Node if installed, otherwise macOS's JavaScriptCore.
cd "$(dirname "$0")/.."
if command -v node >/dev/null 2>&1; then exec node tests/test.js; fi
JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc
exec "$JSC" stitches.js core.js pdftext.js tests/test.js
