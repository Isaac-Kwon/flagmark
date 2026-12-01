#!/usr/bin/env bash
# Rebuilds every fixture PDF from fixtures/src. Requires TeX Live (xelatex, pdflatex)
# and pdftoppm (poppler; shipped with TeX Live on Windows) for the scan fixture.
# The Korean fixtures use the UnBatang / UnDinaru fonts from TeX Live (unfonts-core).
set -euo pipefail
cd "$(dirname "$0")"
ROOT="$PWD"

# Deterministic output: fixed dates and trailer IDs.
export SOURCE_DATE_EPOCH=0
export FORCE_SOURCE_DATE=1

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
cp src/*.tex "$WORK"/

run() { # engine, name, passes, [skip-copy]
  local engine="$1" name="$2" passes="${3:-2}"
  for _ in $(seq "$passes"); do
    (cd "$WORK" && "$engine" -interaction=nonstopmode -halt-on-error "$name.tex" >"$name.stdout" 2>&1) \
      || { tail -30 "$WORK/$name.stdout"; echo "FAILED: $name" >&2; exit 1; }
  done
  [ -n "${4:-}" ] || cp "$WORK/$name.pdf" "$ROOT/$name.pdf"
}

run xelatex  ko-xelatex     2
run xelatex  ko-xelatex-rev 2
run pdflatex en-twocol      2
run pdflatex slides-169     2
run pdflatex link           2
run pdflatex long-60p       2
run pdflatex en-lineno      2

# scan-notext.pdf: rasterize scan-src (110 dpi, grayscale PNG), then embed only the images.
run xelatex scan-src 1 skip
(cd "$WORK" && pdftoppm -r 110 -gray -png scan-src.pdf page)
run pdflatex scan-notext 1

echo "Built:"
ls -l "$ROOT"/*.pdf
