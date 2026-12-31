#!/bin/bash
# Whether an app can really be replaced by a newer one, on a Mac:
#   scripts/try-update.sh target/debug/bundle/macos/Relecta.app
# It works on copies, with a key that is only used here.
set -euo pipefail
dir=$(mktemp -d)
trap 'kill $(jobs -p) 2>/dev/null || true; rm -rf "$dir"' EXIT
mkdir "$dir/new" "$dir/downloads" "$dir/installed"
cp -R "$1" "$dir/installed/Relecta.app"
cp -R "$1" "$dir/new/Relecta.app"
echo new > "$dir/new/Relecta.app/Contents/Resources/newer.txt"
codesign --force --deep --sign - "$dir/new/Relecta.app"

COPYFILE_DISABLE=1 tar -C "$dir/new" -czf "$dir/downloads/Relecta.app.tar.gz" Relecta.app
# Only the one for Mac is used here.
touch "$dir/downloads/Relecta.deb" "$dir/downloads/Relecta.AppImage"
node_modules/.bin/tauri signer generate --ci -p "" -w "$dir/key" > /dev/null
export RELECTA_UPDATE_KEY=$(cat "$dir/key.pub") RELECTA_UPDATES_FROM=http://127.0.0.1:8799
TAURI_SIGNING_PRIVATE_KEY=$(cat "$dir/key") TAURI_SIGNING_PRIVATE_KEY_PASSWORD="" \
  node scripts/sign-updates.mjs "$dir/downloads" "$RELECTA_UPDATES_FROM"
python3 -m http.server 8799 --bind 127.0.0.1 --directory "$dir/downloads" 2> /dev/null &
sleep 2

RELECTA_PROGRAM="$dir/installed/Relecta.app/Contents/MacOS/relecta" \
  cargo test -p relecta --test update -- --ignored
test "$(cat "$dir/installed/Relecta.app/Contents/Resources/newer.txt")" = new
codesign --verify --deep --strict "$dir/installed/Relecta.app"
"$dir/installed/Relecta.app/Contents/MacOS/relecta" &
app=$!
sleep 10
kill -0 $app
echo "The app was replaced by the newer one, which starts and stays open."
