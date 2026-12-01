#!/usr/bin/env bash
# Rebuilds the SyncTeX fixture (spec 10.1): main.pdf + main.synctex.gz from src/ (main.tex with
# \input{ch/intro}), and main-mismatch.synctex.gz from a modified build of the same project (top margin
# 2 mm larger: same page count, every baseline shifted by ~5.7 pt).
# Absolute paths inside the synctex files are rewritten so no build-machine path is committed:
#   <build dir>/  -> /home/author/project/
#   <drive>:/texlive/<year>/ or /usr/local/texlive/<year>/ -> /usr/local/texlive/2025/
# Requires TeX Live (pdflatex), gzip, sed.
set -euo pipefail
cd "$(dirname "$0")"
ROOT="$PWD"
export SOURCE_DATE_EPOCH=0
export FORCE_SOURCE_DATE=1

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

build() { # dir
  for _ in 1 2; do
    (cd "$1" && pdflatex -synctex=1 -interaction=nonstopmode -halt-on-error main.tex >main.stdout 2>&1) \
      || { tail -30 "$1/main.stdout"; echo "FAILED: $1" >&2; exit 1; }
  done
}

scrub() { # in.synctex.gz out.synctex.gz
  gzip -dc "$1" \
    | sed -E -e 's#^(Input:[0-9]+:).*/\./#\1/home/author/project/./#' \
             -e 's#^(Input:[0-9]+:)([A-Za-z]:)?(/usr/local)?/texlive/[0-9]+/#\1/usr/local/texlive/2025/#' \
    | gzip -n -9 >"$2"
  if gzip -dc "$2" | grep -Eiq '[U]sers/|App[D]ata|/tmp/' || gzip -dc "$2" | grep '/home/' | grep -vq '/home/author/'; then
    echo "personal path left in $2" >&2
    exit 1
  fi
}

mkdir -p "$WORK/a" "$WORK/b"
cp -r src/. "$WORK/a/"
cp -r src/. "$WORK/b/"
sed -i 's/margin=30mm\]/margin=30mm,top=32mm]/' "$WORK/b/main.tex"
grep -q 'top=32mm' "$WORK/b/main.tex"

build "$WORK/a"
build "$WORK/b"

cp "$WORK/a/main.pdf" "$ROOT/main.pdf"
scrub "$WORK/a/main.synctex.gz" "$ROOT/main.synctex.gz"
scrub "$WORK/b/main.synctex.gz" "$ROOT/main-mismatch.synctex.gz"

pa=$(gzip -dc "$ROOT/main.synctex.gz" | grep -c '^{' || true)
pb=$(gzip -dc "$ROOT/main-mismatch.synctex.gz" | grep -c '^{' || true)
[ "$pa" = "$pb" ] || { echo "page counts differ: $pa vs $pb" >&2; exit 1; }
echo "Built main.pdf ($pa pages), main.synctex.gz, main-mismatch.synctex.gz"
