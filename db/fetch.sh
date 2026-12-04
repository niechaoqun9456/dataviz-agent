#!/usr/bin/env bash
# Downloads the sample database dumps, pinned to specific upstream commits.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p dumps

fetch() {
  local out="dumps/$1" url="$2"
  if [[ -s "$out" ]]; then echo "have $out"; return; fi
  echo "fetching $out"
  curl -fsSL -o "$out.tmp" "$url" && mv "$out.tmp" "$out"
}

GH=https://raw.githubusercontent.com
fetch chinook.sql        "$GH/lerocha/chinook-database/7f67772503d71ba90f19283c38e93923addb43fa/ChinookDatabase/DataSources/Chinook_PostgreSql.sql"
fetch pagila-schema.sql  "$GH/devrimgunduz/pagila/6ea53f812254c91a602f61c0ef62beca3fa676b1/pagila-schema.sql"
fetch pagila-data.sql    "$GH/devrimgunduz/pagila/6ea53f812254c91a602f61c0ef62beca3fa676b1/pagila-data.sql"
fetch northwind.sql      "$GH/pthom/northwind_psql/cd0ef28d66369fbe177778e604e4be0f153c9e5c/northwind.sql"
