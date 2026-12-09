#!/bin/sh
# Swaps a staged BingWall.app in for the installed one once BingWall has exited, then reopens it if asked.
# Started detached by the Mac app swapper (main/macAppSwapper.ts) on Restart to update or on quit. Plain
# POSIX shell, because it runs while BingWall (and its Node) isn't running.
#
# Usage: swapMacApp.sh <BingWall pid> <installed app> <staged app> <relaunch: 1 or 0>

set -u

pid=$1
app=$2
staged=$3
relaunch=$4
old="$app.swap-old"
new="$app.swap-new"
staging_folder=$(dirname "$staged")

# Keep going if the session ends mid-swap: an interrupted swap could leave no app at all. (A shutdown that
# kills the helper outright can't be stopped this way; BingWall swaps nothing on quit at shutdown or logout.)
trap '' HUP INT TERM

log() {
  printf '%s %s\n' "$(date '+%Y-%m-%dT%H:%M:%S')" "$*"
}

reopen() {
  if [ "$relaunch" = 1 ]; then
    open "$app" || log "could not reopen $app"
  fi
}

log "waiting for BingWall ($pid) to exit"
tries=0
while kill -0 "$pid" 2>/dev/null; do
  tries=$((tries + 1))
  if [ "$tries" -gt 600 ]; then
    log "BingWall is still running after a minute; not updating"
    reopen
    exit 1
  fi
  sleep 0.1
done

# An earlier swap cut short between its two renames left only the old app aside: put it back first.
if [ ! -e "$app" ] && [ -d "$old" ]; then
  log "putting back the app an interrupted update left at $old"
  mv "$old" "$app" || log "could not put back $old"
fi

if [ ! -d "$staged" ]; then
  log "no staged app at $staged; not updating"
  reopen
  exit 1
fi

# Move the new app next to the installed one first: that may copy across volumes and take a while, so it
# stays out of the critical window below, which is two renames in the same folder.
rm -rf "$new" "$old"
if ! mv "$staged" "$new"; then
  log "could not move the new app next to $app; not updating"
  rm -rf "$new"
  reopen
  exit 1
fi

if ! mv "$app" "$old"; then
  log "could not move $app aside; not updating"
  rm -rf "$new"
  reopen
  exit 1
fi

if ! mv "$new" "$app"; then
  log "could not move the new app into place; putting the old one back"
  rm -rf "$app"
  if ! mv "$old" "$app"; then
    log "could not put the old app back; it is at $old"
    exit 1
  fi
  rm -rf "$new"
  reopen
  exit 1
fi

# Node's download sets no quarantine flag; clear one anyway, so the new app opens without a warning.
xattr -dr com.apple.quarantine "$app" 2>/dev/null || true
rm -rf "$old" || log "could not remove the old app at $old"
log "updated $app"
reopen
rm -rf "$staging_folder"
exit 0
