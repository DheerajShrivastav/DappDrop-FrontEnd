#!/bin/bash
# Every check from CI except Lighthouse, plus the wallet-only pages CI doesn't run, on one build.
# usage: scripts/checks.sh [port]      FRESH=1 builds again even if nothing changed
#
# - Waits its turn (scripts/queue.sh), then runs one step at a time to keep memory low.
# - Starts no dev server: the wallet-only pages come from the same build (GATES_FIXTURES=1).
# - Keeps the build while nothing it is made from has changed. Tests, docs and .github don't count.
cd "$(dirname "$0")/.." || exit 1
[ -n "$CHECKS_HAS_PLACE" ] || CHECKS_HAS_PLACE=1 exec scripts/queue.sh "$BASH" scripts/checks.sh "$@"

if [ ! -d node_modules ]; then
  echo "the packages are missing. Run this once: npm ci"
  exit 1
fi
PORT=${1:-3100}
LOGS=node_modules/.cache/checks
mkdir -p "$LOGS"
if lsof -tiTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "port $PORT is taken: the tests would run against that server. Give another one: scripts/checks.sh 3150"
  exit 1
fi

# The same placeholders as CI (.github/workflows/landing.yml), so the real database is never used.
# They replace only the settings below: anything else in a local .env still applies.
export DATABASE_URL=postgresql://ci:ci@127.0.0.1:5432/ci
export NEXTAUTH_URL=http://localhost:3100 NEXTAUTH_SECRET=ci-placeholder-not-a-secret
export NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID=00000000000000000000000000000000
export NEXT_PUBLIC_HUMANITY_CLIENT_ID=ci-placeholder NEXT_PUBLIC_HUMANITY_REDIRECT_URI=http://localhost:3100/humanity-callback
export NEXT_TELEMETRY_DISABLED=1

# Browser: CHROME_PATH, or the installed Chrome on a Mac, or the one Playwright downloads.
chrome="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
[ -z "$CHROME_PATH" ] && [ -x "$chrome" ] && export CHROME_PATH=$chrome
if ! node -e 'require("@playwright/test").chromium.launch({ executablePath: process.env.CHROME_PATH || undefined }).then((b) => b.close()).catch(() => process.exit(1))'; then
  echo "no browser to test with. Run this once: npx playwright install --only-shell chromium"
  echo "or set CHROME_PATH to the Chrome program on this computer"
  exit 1
fi

failed=0
step() {
  local name=$1 start=$SECONDS
  shift
  if "$@" > "$LOGS/$name.log" 2>&1; then
    echo "ok    $name ($((SECONDS - start)) s)"
  else
    failed=1
    echo "FAIL  $name ($((SECONDS - start)) s), full log in $LOGS/$name.log"
    grep -m 3 'Error: ' "$LOGS/$name.log"
    tail -n 25 "$LOGS/$name.log"
    return 1
  fi
}

# What the build is made from: file names and contents, local settings, Node and installed packages.
made_from() {
  local files
  files=$(git ls-files -co --exclude-standard | grep -vE '^(tests/|docs/|\.github/|[^/]*\.md$)' | sort -u | while read -r f; do [ -f "$f" ] && echo "$f"; done)
  {
    node -v
    env | grep '^NEXT_PUBLIC_' | sort
    cat .env .env.local .env.production .env.production.local node_modules/.package-lock.json 2>/dev/null
    echo "$files"
    echo "$files" | git hash-object --stdin-paths
  } | shasum -a 256 | cut -c1-64
}
# The build itself: another build or a dev server in this folder replaces these files.
build_id() {
  cat .next/BUILD_ID .next/build-manifest.json .next/routes-manifest.json .next/server/app-paths-manifest.json 2>/dev/null | shasum -a 256 | cut -c1-64
}

step typecheck npm run typecheck || exit 1
step unit npm run test:unit
step contrast npm run check:contrast
step imports npm run check:imports

stamp=.next/checks-build
source=$(made_from)
if [ -z "$FRESH" ] && [ "$(cat $stamp 2>/dev/null)" = "$source $(build_id)" ]; then
  echo "ok    build (kept: nothing it is made from has changed)"
else
  rm -f $stamp
  step build npm run build || exit 1
  # Only if nothing was edited while it was building.
  [ "$(made_from)" = "$source" ] && echo "$source $(build_id)" > $stamp
fi

step claims npm run test:claims
step bundle npm run check:bundle
GATES_PORT=$PORT step pages npx playwright test
GATES_FIXTURES=1 GATES_PORT=$PORT GATES_DEV_URL=http://localhost:$PORT step wallet-pages npx playwright test -g "dev server"
grep -hE '^ +[0-9]+ (passed|failed|flaky)' "$LOGS/pages.log" "$LOGS/wallet-pages.log"
exit $failed
