#!/usr/bin/env bash
# Take a simulator screenshot across single- and multi-display devices.
#
# Xcode 27's "iPhone Duo" simulator exposes two displays. `simctl io <udid> screenshot`
# then fails with "Cannot choose between 2 displays. Specify one with --display:" and
# prints the available displays on stderr as:
#     --display=3  LCD-1 (primary-1) 2007x2853
#     --display=1  LCD (primary) 1398x2034
# The app renders on the plain "(primary)" display (1398x2034 is 466x678pt at 3x, the
# hierarchy bounds); "(primary-1)" is the other screen and screenshots black. Try the
# plain form first (single-display devices); on that specific failure retry on the
# primary display parsed from that error.
#
# Source this file and call `simctl_screenshot <udid> <output.png>`, or run it directly
# with the same two arguments.
simctl_screenshot() {
  local udid="${1:?usage: simctl_screenshot <udid> <output.png>}"
  local out="${2:?usage: simctl_screenshot <udid> <output.png>}"
  local err display_id

  if err="$(xcrun simctl io "$udid" screenshot "$out" 2>&1)"; then
    return 0
  fi

  # Only retry when the failure is the multi-display ambiguity; let any other
  # error (device gone, not booted) fail as it normally would.
  if ! printf '%s\n' "$err" | grep -q 'Cannot choose between .* displays'; then
    printf '%s\n' "$err" >&2
    return 1
  fi

  # Prefer the plain "(primary)" display the app renders on, else "(primary-1)", else the first.
  # The "(primary)" pattern cannot match a "(primary-1)" line: the closing paren must follow "primary".
  display_id="$(printf '%s\n' "$err" | sed -n 's/^ *--display=\([0-9][0-9]*\).*(primary).*/\1/p' | head -1)"
  if [ -z "$display_id" ]; then
    display_id="$(printf '%s\n' "$err" | sed -n 's/^ *--display=\([0-9][0-9]*\).*(primary-1).*/\1/p' | head -1)"
  fi
  if [ -z "$display_id" ]; then
    display_id="$(printf '%s\n' "$err" | sed -n 's/^ *--display=\([0-9][0-9]*\).*/\1/p' | head -1)"
  fi
  if [ -z "$display_id" ]; then
    echo "simctl_screenshot: multiple displays but none parseable from:" >&2
    printf '%s\n' "$err" >&2
    return 1
  fi

  echo "simctl_screenshot: multiple displays, using --display=$display_id" >&2
  xcrun simctl io "$udid" screenshot --display="$display_id" "$out"
}

# Allow direct execution as well as sourcing.
if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  set -euo pipefail
  simctl_screenshot "$@"
fi
