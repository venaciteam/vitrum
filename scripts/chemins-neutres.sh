#!/usr/bin/env bash
# À sourcer avant une compilation destinée à être publiée : retire des binaires les chemins de la machine.
#   source scripts/chemins-neutres.sh <dossier de fabrication>
# Les compilateurs écrivent dans les binaires les chemins des sources (messages d'erreur internes des crates Rust,
# __FILE__ du C) : le dossier personnel devient /home, le dossier de fabrication /build. Quand plusieurs préfixes
# correspondent, rustc et clang appliquent le dernier : le plus précis vient donc en dernier.
# - Rust : CARGO_ENCODED_RUSTFLAGS (séparateur 0x1f, les espaces des chemins ne gênent pas), après les options déjà
#   présentes dans CARGO_ENCODED_RUSTFLAGS ou RUSTFLAGS (cargo ignore RUSTFLAGS quand la première existe).
# - C, C++, Objective-C : -ffile-prefix-map, lu par les crates qui compilent du C.
# macOS seulement. publier.sh contrôle ensuite le programme fabriqué, avant tout envoi.

_CN_HOME="$(cd "$HOME" && pwd -P)" || return 1
_CN_BUILD="$(cd "${1:?dossier de fabrication}" && pwd -P)" || return 1

case "$_CN_HOME$_CN_BUILD" in
  *[[:space:]]*) echo "chemins-neutres.sh : chemin avec une espace ($_CN_HOME, $_CN_BUILD), impossible à passer dans CFLAGS" >&2; return 1 ;;
esac

_CN_SEP=$'\x1f'
if [ -n "${CARGO_ENCODED_RUSTFLAGS:-}" ]; then _CN_RUST="$CARGO_ENCODED_RUSTFLAGS$_CN_SEP"
else
  _CN_RUST=""
  for _cn_opt in ${RUSTFLAGS:-}; do _CN_RUST="$_CN_RUST$_cn_opt$_CN_SEP"; done
fi
export CARGO_ENCODED_RUSTFLAGS="$_CN_RUST--remap-path-prefix=$_CN_HOME=/home$_CN_SEP--remap-path-prefix=$_CN_BUILD=/build"

_CN_C="-ffile-prefix-map=$_CN_HOME=/home -ffile-prefix-map=$_CN_BUILD=/build"
for _cn_var in CFLAGS CXXFLAGS OBJCFLAGS OBJCXXFLAGS; do export "$_cn_var=${!_cn_var:+${!_cn_var} }$_CN_C"; done

echo "    chemins retirés du programme : $_CN_HOME -> /home, $_CN_BUILD -> /build"
unset _CN_HOME _CN_BUILD _CN_SEP _CN_RUST _CN_C _cn_opt _cn_var
