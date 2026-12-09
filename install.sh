#!/bin/sh
# Installs or updates BingWall on macOS (Apple silicon) to the latest release.
#
#   curl -fsSL https://raw.githubusercontent.com/mrvonwyl/BingWall/main/install.sh | bash
#
# Downloads the latest BingWall-<version>-arm64.zip, quits any running BingWall,
# installs the app into /Applications (or ~/Applications when /Applications isn't
# writable) and opens it. Running it again updates to the latest release and keeps
# settings and history. POSIX shell: runs under bash, zsh and sh.

set -eu

# Everything runs inside main, called on the last line, so a download cut short by
# the network never runs half a script.

REPO='mrvonwyl/BingWall'
APP_NAME='BingWall'
# Where BingWall stages a self-update (main/main.ts: stagingFolder). Its swap helper runs from there too.
STAGING_FOLDER="$HOME/Library/Application Support/$APP_NAME/update"

step() {
    printf '==> %s\n' "$1"
}

fail() {
    printf 'BingWall install failed: %s\n' "$1" >&2
    exit 1
}

is_running() {
    pgrep -x "$APP_NAME" >/dev/null 2>&1
}

# Waits up to $1 seconds for BingWall to exit. Succeeds once it's gone.
wait_for_exit() {
    waited=0
    while is_running; do
        if [ "$waited" -ge "$1" ]; then
            return 1
        fi
        sleep 1
        waited=$((waited + 1))
    done
}

# Waits up to $1 seconds for BingWall's self-update helper (main/swapMacApp.sh) to finish, so it and this
# script never move the app at the same time. Succeeds once none is running.
wait_for_swap_helper() {
    waited=0
    while pgrep -f 'swapMacApp\.sh' >/dev/null 2>&1; do
        if [ "$waited" -ge "$1" ]; then
            return 1
        fi
        sleep 1
        waited=$((waited + 1))
    done
}

# Reopens the app that was there before, if this script quit it, then fails with $1.
fail_and_reopen() {
    if [ "$was_running" = 1 ] && [ -d "$dest" ]; then
        open "$dest" </dev/null >/dev/null 2>&1 || true
    fi
    fail "$1"
}

quit_bingwall() {
    is_running || return 0
    step 'Quitting BingWall'
    osascript -e "tell application \"$APP_NAME\" to quit" </dev/null >/dev/null 2>&1 || true
    wait_for_exit 10 && return 0
    pkill -x "$APP_NAME" >/dev/null 2>&1 || true
    wait_for_exit 5 && return 0
    pkill -KILL -x "$APP_NAME" >/dev/null 2>&1 || true
    wait_for_exit 5 || fail 'BingWall is still running and could not be stopped. Quit it from its menu bar menu and try again.'
}

main() {
    if [ "$(uname -s)" != 'Darwin' ]; then
        fail 'this script installs the macOS app. On Windows, use install.ps1 (see the README).'
    fi
    # uname -m says x86_64 in a Terminal running under Rosetta, so ask the hardware too.
    if [ "$(uname -m)" != 'arm64' ] && [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" != '1' ]; then
        fail 'BingWall only runs on Macs with Apple silicon (M1 or later). There is no Intel build.'
    fi

    tmp_dir=$(mktemp -d "${TMPDIR:-/tmp}/BingWall-install.XXXXXX")
    # shellcheck disable=SC2064 # expand tmp_dir now, it is fixed from here on
    trap "rm -rf '$tmp_dir'" EXIT
    trap 'exit 130' INT TERM

    step 'Finding the latest BingWall release'
    release_json="$tmp_dir/release.json"
    curl -fsSL -H 'Accept: application/vnd.github+json' \
        -o "$release_json" "https://api.github.com/repos/$REPO/releases/latest" </dev/null ||
        fail 'could not reach GitHub to find the latest release. Check your internet connection and try again.'

    tag=$(grep -o '"tag_name": *"[^"]*"' "$release_json" | sed 's/^"tag_name": *"\(.*\)"$/\1/' | head -n 1 || true)
    # The Mac app's .zip, named as macZipName in main/updates.ts gives it (BingWall-<version>-arm64.zip).
    zip_url=$(grep -o '"browser_download_url": *"[^"]*/BingWall-[^"/]*-arm64\.zip"' "$release_json" |
        sed 's/^"browser_download_url": *"\(.*\)"$/\1/' | head -n 1 || true)
    if [ -z "$zip_url" ]; then
        fail "the latest release (${tag:-unknown}) has no BingWall-<version>-arm64.zip to install."
    fi
    zip_name=${zip_url##*/}

    step "Downloading $zip_name"
    zip_file="$tmp_dir/$zip_name"
    curl -fsSL -o "$zip_file" "$zip_url" </dev/null ||
        fail "could not download $zip_name. Check your internet connection and try again."

    step "Unpacking $zip_name"
    unpacked="$tmp_dir/unpacked"
    mkdir "$unpacked"
    ditto -x -k "$zip_file" "$unpacked" </dev/null || fail "could not unpack $zip_name."
    new_app="$unpacked/$APP_NAME.app"
    [ -d "$new_app" ] || fail "$zip_name does not contain $APP_NAME.app."

    if [ -w /Applications ]; then
        install_dir='/Applications'
    else
        install_dir="$HOME/Applications"
        mkdir -p "$install_dir" || fail "could not create $install_dir."
    fi
    dest="$install_dir/$APP_NAME.app"

    was_running=0
    if is_running; then
        was_running=1
    fi
    # Drop any update BingWall has downloaded, so quitting it below doesn't start its own swap of an
    # older version over this install.
    rm -rf "$STAGING_FOLDER"
    quit_bingwall
    # A swap started before that (e.g. Restart to update) finishes first; its own wait for BingWall to
    # exit is at most a minute.
    wait_for_swap_helper 90 ||
        fail_and_reopen "BingWall's own updater is still running. Try again in a minute."
    rm -rf "$STAGING_FOLDER"
    # That swap may have reopened BingWall.
    quit_bingwall

    # An interrupted self-update can leave the app moved aside: put it back so a failure below can reopen it.
    swap_old="$dest.swap-old"
    if [ ! -e "$dest" ] && [ -d "$swap_old" ]; then
        mv "$swap_old" "$dest" || true
    fi

    step "Installing BingWall $tag into $install_dir"
    old_app="$install_dir/.$APP_NAME.app.old.$$"
    if [ -e "$dest" ]; then
        mv "$dest" "$old_app" ||
            fail_and_reopen "could not replace $dest. Check you can write to $install_dir."
    fi
    if ! mv "$new_app" "$dest"; then
        if [ -e "$old_app" ]; then
            mv "$old_app" "$dest" || true
        fi
        fail_and_reopen "could not move $APP_NAME.app into $install_dir."
    fi
    rm -rf "$old_app" "$swap_old" "$dest.swap-new"

    # curl sets no quarantine flag; clear it anyway in case something else did.
    xattr -dr com.apple.quarantine "$dest" 2>/dev/null || true

    step 'Opening BingWall'
    open "$dest" </dev/null || fail "BingWall is installed in $install_dir but could not be opened."

    step "BingWall $tag is installed."
}

main "$@"
