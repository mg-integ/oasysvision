#!/usr/bin/env bash
# Runs the database tests against a throwaway database on a plain Postgres server.
#   PGHOST/PGPORT/PGUSER point at a server where PGUSER can create databases and roles.
#   Usage: npm run test:db
set -euo pipefail
cd "$(dirname "$0")/.."
DB="${TEST_DB_NAME:-oasys_vision_test}"
PSQL=(psql -X -v ON_ERROR_STOP=1 -q)

"${PSQL[@]}" -d postgres -c "drop database if exists $DB" -c "create database $DB"
"${PSQL[@]}" -d "$DB" -f tests/db/00_supabase_shim.sql
for f in supabase/migrations/*.sql; do
  echo "migrate: $f"
  "${PSQL[@]}" -d "$DB" -f "$f"
done
echo "seed: supabase/seed.sql"
"${PSQL[@]}" -d "$DB" -f supabase/seed.sql
"${PSQL[@]}" -d "$DB" -f tests/db/00_helpers.sql

status=0
for f in tests/db/*.test.sql; do
  echo "== $f"
  user="$PGUSER"; pass="${PGPASSWORD:-}"
  case "$f" in *api*) user=authenticator; pass=authenticator ;; esac
  if ! PGPASSWORD="$pass" "${PSQL[@]}" -U "$user" -d "$DB" -f "$f" 2>&1 | sed 's/^psql:[^ ]* NOTICE:  /  /'; then
    status=1
  fi
done
[ "$status" -eq 0 ] && echo "All database tests passed." || echo "Database tests FAILED."
exit "$status"
