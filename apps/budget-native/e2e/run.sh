#!/bin/sh
# Runs the iPhone tests: starts the fake Supabase, and has Maestro drive the app in the simulator
# that's booted. The app has to be built against the fake and installed first. See the README.
set -eu
cd "$(dirname "$0")/.."

node ../../packages/testing/src/serve-fake-supabase.ts &
fake=$!
trap 'kill $fake' EXIT
until curl -sf http://127.0.0.1:54331/health > /dev/null; do sleep 1; done

# Every flow, unless told which.
if [ $# -eq 0 ]; then set -- e2e; fi
# In milliseconds. Maestro gives its iOS driver two minutes to start, which a CI Mac can need all of.
export MAESTRO_DRIVER_STARTUP_TIMEOUT="${MAESTRO_DRIVER_STARTUP_TIMEOUT:-300000}"
maestro test "$@"
