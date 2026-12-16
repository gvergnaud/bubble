#!/bin/bash
# Runs `swift test`. With only the Command Line Tools (no Xcode), Swift Testing needs these paths.
set -euo pipefail
cd "$(dirname "$0")/.."
. scripts/sdk-env.sh
CLT=/Library/Developer/CommandLineTools/Library/Developer
if [ -d "$CLT/Frameworks/Testing.framework" ] && ! xcode-select -p | grep -q Xcode.app; then
  F="$CLT/Frameworks"; L="$CLT/usr/lib"
  # With a pinned SDK (scripts/sdk-env.sh), swift test no longer finds Swift Testing's macro plugin by itself.
  P=/Library/Developer/CommandLineTools/usr/lib/swift/host/plugins/testing
  PLUGIN=(); [ -d "$P" ] && PLUGIN=(-Xswiftc -plugin-path -Xswiftc "$P")
  exec swift test -Xswiftc -F -Xswiftc "$F" "${PLUGIN[@]}" -Xlinker -F -Xlinker "$F" -Xlinker -rpath -Xlinker "$F" -Xlinker -rpath -Xlinker "$L" "$@"
fi
exec swift test "$@"
