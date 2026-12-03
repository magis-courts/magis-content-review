#!/usr/bin/env bash
# Runs every test. Start these first, in separate terminals, from the repo root:
#   npx firebase emulators:start --only firestore,auth --project demo-magis-review
#   python3 -m http.server 8123 --bind 127.0.0.1 --directory build/dist/site
# Then: bash build/test/run_all.sh
# The tests use made up posts and fake passwords. Nothing here touches real data.
set -e
export NODE_PATH="$(npm root -g):$PWD/build/node_modules"
FX=build/dist/fixtures

echo "== Converter =="
python3 -I build/test/converter.py | grep -E "^(FAIL)|passed"

echo "== Fixtures and test build =="
python3 -I build/test/make_fixtures.py > /dev/null
python3 -I build/csv_to_posts.py --calendar $FX/calendar_magis.csv $FX/calendar_thaddeus.csv $FX/calendar_courtney.csv --month 2026-12 --batch-title "December 2026" --assets $FX/assets --out $FX/posts.json > /dev/null
CR_POSTS=$FX/posts.json CR_KEYS=$FX/tab_keys.json CR_ASSETS=$FX/assets python3 -I build/build.py dev --emulator

echo "== Rules =="
node build/test/rules.test.mjs 2>&1 | grep -E "^(FAIL)|passed"

echo "== Sheet script (Post IDs and comment sync) =="
node build/test/apps_script.test.js 2>&1 | grep -E "^(FAIL)|passed|Error"

echo "== Sign in, privacy, comments, bell, downloads =="
node build/test/seed.mjs > /dev/null
node build/test/e2e_portal.js 2>&1 | grep -E "^(FAIL|CRASH|PAGEERROR)|passed"

echo "== Accessibility, wording, phone, tour =="
node build/test/seed.mjs > /dev/null
node build/test/e2e_screens.js 2>&1 | grep -E "^(FAIL|CRASH|PAGEERROR)|passed"
