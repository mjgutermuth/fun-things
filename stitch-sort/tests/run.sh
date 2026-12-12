#!/bin/sh
# Runs the unit tests, then the pattern corpus (tests/corpus.js), with Node if installed,
# otherwise macOS's JavaScriptCore.
#   sh tests/run.sh             run everything
#   sh tests/run.sh --update    accept the corpus's current output as its snapshots
cd "$(dirname "$0")/.."
PRIVATE=$(ls tests/private/*.txt tests/private/*.pdf.json tests/private/*.opts.json 2>/dev/null)
mkdir -p tests/snapshots
[ -d tests/private ] && mkdir -p tests/private/snapshots
if command -v node >/dev/null 2>&1; then
  node tests/test.js && node tests/corpus.js "$@" $PRIVATE
  exit $?
fi
JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc
"$JSC" stitches.js core.js pdftext.js tests/test.js || exit 1
exec "$JSC" stitches.js core.js pdftext.js examples.js tests/corpus.js -- "$@" $PRIVATE
