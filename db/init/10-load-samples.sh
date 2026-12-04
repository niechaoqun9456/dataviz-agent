#!/usr/bin/env bash
# Loads Pagila, Chinook, and Northwind into one database, one schema each.
set -euo pipefail
psql=(psql -v ON_ERROR_STOP=1 -q --username "$POSTGRES_USER" --dbname "$POSTGRES_DB")

# Pagila's dump hard-codes the public schema, so load it there and rename it.
echo "loading pagila"
"${psql[@]}" -f /dumps/pagila-schema.sql
"${psql[@]}" -f /dumps/pagila-data.sql
"${psql[@]}" -c "ALTER SCHEMA public RENAME TO pagila; CREATE SCHEMA public;"

# Chinook and Northwind use unqualified names, so a search_path places them.
# Chinook's script starts by creating and connecting to its own database; skip that part.
echo "loading chinook"
"${psql[@]}" -c "CREATE SCHEMA chinook;"
sed '1,/^\\c chinook;/d' /dumps/chinook.sql | PGOPTIONS="-c search_path=chinook" "${psql[@]}"

echo "loading northwind"
"${psql[@]}" -c "CREATE SCHEMA northwind;"
PGOPTIONS="-c search_path=northwind" "${psql[@]}" -f /dumps/northwind.sql

"${psql[@]}" -c "ANALYZE;"
