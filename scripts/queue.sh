#!/bin/bash
# Runs a heavy command (build, browser tests, dev server, forge) when this computer has room for it.
# One at a time by default, over every worktree and session: two browser runs at once fill 16 GB, and
# each then takes about twice as long.
# usage: scripts/queue.sh <command> [args...]      HEAVY_AT_ONCE=2 on a computer with more memory
dir="${TMPDIR:-/tmp}/heavy-commands"
mkdir -p "$dir"
said=
while :; do
  for i in $(seq 1 "${HEAVY_AT_ONCE:-1}"); do
    place="$dir/$i"
    if mkdir "$place" 2>/dev/null; then
      echo $$ > "$place/pid"
      trap 'rm -rf "$place"' EXIT
      trap 'exit 143' INT TERM
      "$@"
      exit $?
    fi
    # The command that held this place is gone (killed, or the computer restarted): free it.
    pid=$(cat "$place/pid" 2>/dev/null)
    if [ -n "$pid" ] && ! kill -0 "$pid" 2>/dev/null; then rm -rf "$place" && continue 2; fi
  done
  [ -z "$said" ] && echo "waiting for another heavy command to finish" >&2 && said=1
  sleep 2
done
