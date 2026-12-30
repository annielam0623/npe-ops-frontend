#!/bin/bash
# line.sh <worktree> <n> <distdir> suites...
W=$1; N=$2; D=$3; shift 3
HERE=$(cd "$(dirname "$0")"; pwd -W); cd $W || exit 1
export APP_PORT=330$N MOCK_PORT=$((8400+N*500)) CDP_PORT=950$N SUITE_TIMEOUT_S=${SUITE_TIMEOUT_S:-900} 
mkdir -p "$HERE/out"; export CHROME_PROFILE_DIR="$HERE/out/prof$N"
API_PROXY_TARGET=http://localhost:$MOCK_PORT NEXT_DIST_DIR=$D npx next dev --turbopack -p $APP_PORT > $CHROME_PROFILE_DIR.dev.log 2>&1 &
DEV=$!
sleep 6
node checks/headless/run-all.js "$@" > $CHROME_PROFILE_DIR.out.log 2>&1
sed -n '/SUMMARY/,$p' $CHROME_PROFILE_DIR.out.log
powershell -NoProfile -c "Get-NetTCPConnection -LocalPort $APP_PORT -State Listen -EA SilentlyContinue | Select -Expand OwningProcess -Unique | % { taskkill /PID \$_ /T /F }" >/dev/null
