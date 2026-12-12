#!/bin/sh
# Adds a pattern PDF to the test corpus (tests/private/, never committed).
#   sh tests/add-pdf.sh ~/Downloads/Some_Pattern.pdf [name]
# Extracts its text the way the app's PDF reader does, saves tests/private/<name>.pdf.json,
# and snapshots it: read tests/private/snapshots/<name>*.txt to see what the app makes of it.
# From then on, sh tests/run.sh checks every change against it.
set -e
cd "$(dirname "$0")/.."
PDF="$1"
if [ -z "$PDF" ] || [ ! -f "$PDF" ]; then echo "usage: sh tests/add-pdf.sh path/to/pattern.pdf [name]"; exit 1; fi
NAME="$2"
if [ -z "$NAME" ]; then
  NAME=$(basename "$PDF" .pdf | tr '[:upper:]' '[:lower:]' | sed -E 's/[^a-z0-9]+/-/g; s/^-+|-+$//g')
fi
OUT="tests/private/$NAME.pdf.json"
if [ -e "$OUT" ] && [ "$FORCE" != 1 ]; then echo "$OUT already exists (FORCE=1 to replace it)"; exit 1; fi

# pdf.js, the same version the app loads, in its "legacy" build (fewer modern features needed).
# Downloaded once into tests/.pdfjs/, which git ignores.
VERSION=4.10.38
LIB=tests/.pdfjs
if [ ! -f "$LIB/pdf.worker.mjs" ] || [ "$(cat "$LIB/VERSION" 2>/dev/null)" != "$VERSION" ]; then
  echo "Downloading pdf.js $VERSION..."
  mkdir -p "$LIB"
  for f in pdf.mjs pdf.worker.mjs; do
    curl -fsSL "https://cdn.jsdelivr.net/npm/pdfjs-dist@$VERSION/legacy/build/$f" -o "$LIB/$f"
  done
  echo "$VERSION" > "$LIB/VERSION"
fi

mkdir -p tests/private/snapshots
JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc
"$JSC" -m tests/pdf-extract.mjs -- "$PDF" "$OUT"
echo "Saved $OUT"
"$JSC" stitches.js core.js pdftext.js examples.js tests/corpus.js -- --update --only="$NAME" "$OUT" 2>/dev/null | sed -n '/^corpus/,/^[0-9]* runs/p'
echo
echo "Read what the app makes of it:"
ls tests/private/snapshots/"$NAME".*txt tests/private/snapshots/"$NAME".txt 2>/dev/null | sed 's/^/  /'
