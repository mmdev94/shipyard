#!/usr/bin/env sh
# Makes the served font files from the full Geist fonts in fonts-src/ (SIL OFL).
# Each face is split into a "core" file (Latin, punctuation, arrows: what the
# site uses) and an "ext" file (more Latin) that browsers fetch only if a page
# shows such characters (unicode-range in src/index.css).
# Needs fonttools and brotli: pip install fonttools brotli
set -eu
cd "$(dirname "$0")/.."
CORE='U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+2074,U+20AC,U+2122,U+2190-21FF,U+2212,U+2215,U+FEFF,U+FFFD'
EXT='U+0100-0130,U+0132-0151,U+0154-024F,U+1E00-1EFF,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF'
sub() { python3 -m fontTools.subset "fonts-src/$1" --unicodes="$2" --layout-features='*' --flavor=woff2 --no-hinting --desubroutinize --output-file="public/fonts/$3"; }
sub Geist-Variable.woff2 "$CORE" Geist-core.woff2
sub Geist-Variable.woff2 "$EXT" Geist-ext.woff2
sub GeistMono-Variable.woff2 "$CORE,U+2500-259F" GeistMono-core.woff2
sub GeistMono-Variable.woff2 "$EXT" GeistMono-ext.woff2
ls -l public/fonts
