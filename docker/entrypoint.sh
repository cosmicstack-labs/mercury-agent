#!/bin/sh
# Start a hosted Mercury Agent. First boot writes the minimum config; every
# boot then runs the agent in the foreground of this container.
set -eu

: "${MERCURY_HOME:=/data}"
export MERCURY_HOME

missing=""
[ -n "${MERCURY_CLOUD_AGENT_ID:-}" ] || missing="$missing MERCURY_CLOUD_AGENT_ID"
[ -n "${MERCURY_CLOUD_AGENT_API_KEY:-}" ] || missing="$missing MERCURY_CLOUD_AGENT_API_KEY"
if [ -n "$missing" ] && [ ! -f "$MERCURY_HOME/mercury.yaml" ]; then
  echo "mercury-hosted: missing required environment:$missing" >&2
  exit 64
fi

if [ ! -w "$MERCURY_HOME" ]; then
  echo "mercury-hosted: $MERCURY_HOME is not writable by uid $(id -u). Mount the data disk with that owner." >&2
  exit 73
fi

# Only on first boot: afterwards the owner may have renamed things in the app.
if [ ! -f "$MERCURY_HOME/mercury.yaml" ]; then
  mercury setup --headless \
    --owner "${MERCURY_OWNER_NAME:-Owner}" \
    --agent-name "${MERCURY_AGENT_NAME:-Mercury}"
fi

# --daemon is the no-terminal runtime (with its restart watchdog), kept in the
# foreground of this process so the container lives and dies with the agent.
exec mercury start --daemon
