#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-only
set -eu
PATH=/usr/local/bin:/usr/bin:/bin
export PATH
umask 077
fail() { echo "Speech startup: $1" >&2; exit 78; }

case "${LUKAS_SPEECH_JOB:-disabled}" in
  disabled) echo 'No speech job selected. Exiting.'; exit 0 ;;
  offline|tests|mutations) ;;
  init|batch|speaker-labels|read-aloud)
    dir=/data/assemblyai
    [ "${NODE_ENV:-}" = test ] && [ "${LUKAS_ASSEMBLYAI_TRIAL:-}" = shared-50-free-only ] &&
      [ "${LUKAS_ASSEMBLYAI_LEDGER:-}" = "$dir/trial.sqlite" ] || fail 'Trial or ledger configuration missing.'
    [ -d "$dir" ] && [ ! -L "$dir" ] && [ ! -L /data ] &&
      mountpoint -q "$dir" || fail 'Private volume is not mounted at /data/assemblyai.'
    # Only the dedicated mount root. Never follow links or recursively change existing data.
    if [ "$(id -u)" = 0 ]; then
      case "$(stat -c %u "$dir")" in
        0|1000) ;;
        *) fail 'Unexpected volume owner.' ;;
      esac
      chmod 0700 "$dir" && chown --no-dereference 1000:1000 "$dir" ||
        fail 'Cannot prepare private volume for UID 1000.'
    fi ;;
  *) fail 'Unknown speech job.' ;;
esac
unset NODE_OPTIONS NODE_PATH
if [ "$(id -u)" = 0 ]; then
  exec setpriv --reuid=1000 --regid=1000 --clear-groups --no-new-privs \
    --inh-caps=-all --ambient-caps=-all --bounding-set=-all \
    /usr/bin/tini -g -- /usr/bin/timeout --kill-after=5s 300s /usr/local/bin/node /opt/speech/runner.mjs
fi
[ "$(id -u):$(id -g)" = 1000:1000 ] || fail 'Expected UID and GID 1000.'
exec /usr/bin/tini -g -- /usr/bin/timeout --kill-after=5s 300s /usr/local/bin/node /opt/speech/runner.mjs
