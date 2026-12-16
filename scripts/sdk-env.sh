# Owner: QA track. Sourced by check.sh, test.sh, build-app.sh and release.sh: pins the macOS SDK.
# The Command Line Tools 27.x (Swift 6.4.2, SDK 27.2) ship without the SwiftUIMacros plugin, so
# SwiftUI's @State fails to build against their default SDK. Unless SDKROOT is set already, use the
# newest MacOSX26*.sdk of the Command Line Tools; none: stop with what to install.
if [ -z "${SDKROOT:-}" ]; then
  _sdk=$(ls -d /Library/Developer/CommandLineTools/SDKs/MacOSX26*.sdk 2>/dev/null | sort -V | tail -1)
  if [ -z "$_sdk" ]; then
    echo "error: no MacOSX26 SDK in /Library/Developer/CommandLineTools/SDKs. The default SDK lacks SwiftUI's macros:" >&2
    echo "       install Xcode, or Command Line Tools that ship SwiftUI macros, or set SDKROOT to an SDK that has them." >&2
    exit 1
  fi
  export SDKROOT="$_sdk"
  echo "sdk: SDKROOT=$SDKROOT (pinned by scripts/sdk-env.sh; set SDKROOT to override)" >&2
  unset _sdk
fi
