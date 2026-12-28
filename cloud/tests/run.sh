#!/usr/bin/env bash
# 雲端同步資料庫的測試：建一個暫時的資料庫，跑 migration 和測試，最後刪掉
set -euo pipefail
cd "$(dirname "$0")/.."
DB=cloud_test_$$
createdb "$DB"; trap 'dropdb --if-exists "$DB"' EXIT
psql -q -v ON_ERROR_STOP=1 -d "$DB" -f tests/mock.sql
for f in migrations/*.sql; do psql -q -v ON_ERROR_STOP=1 -d "$DB" -f "$f"; done
psql -q -o /dev/null -v ON_ERROR_STOP=1 -d "$DB" -f tests/vault_test.sql 2>&1 | sed 's/^psql:[^ ]* NOTICE:  //'
