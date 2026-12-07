#!/bin/bash
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
app="$here/build/Prompt Manager.app"
zip="$here/build/Prompt-Manager-macOS-universal.zip"
temp=$(mktemp -d)
trap 'rm -rf "$temp"' EXIT
if [[ ${1:-} != --app-only ]]; then
    ditto -x -k "$zip" "$temp/release"
    app="$temp/release/Prompt Manager.app"
    test -s "$temp/release/mcp/build/server.cjs"
    test -n "$(find "$temp/release/mcp/skills" -type f -name SKILL.md -print -quit)"
    TEST_MCP_SERVER="$temp/release/mcp/build/server.cjs" PROMPT_MANAGER_DB="$temp/mcp.sqlite3" \
        node --test "$here/tests/mcp.test.cjs"
    pkg="$here/build/Prompt-Manager-macOS-universal.pkg"
    xcrun --sdk macosx swiftc -parse-as-library -swift-version 5 \
        "$here/Sources/Workspace.swift" "$here/Sources/ReleasePackage.swift" \
        "$here/Sources/DesktopUpdater.swift" "$here/Sources/PortableUpdate.swift" "$here/tests/updater/main.swift" \
        -framework AppKit -lsqlite3 -o "$temp/update-smoke"
    "$temp/update-smoke" "$temp" "$zip" "$(shasum -a 256 "$zip" | cut -d' ' -f1)" \
        "$pkg" "$(shasum -a 256 "$pkg" | cut -d' ' -f1)"
fi
codesign --verify --strict "$app"
xcrun lipo "$app/Contents/MacOS/PromptManager" -verify_arch arm64 x86_64
PROMPT_MANAGER_DB="$temp/launch.sqlite3" "$app/Contents/MacOS/PromptManager" &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; rm -rf "$temp"' EXIT
for ((attempt=0; attempt<100; attempt++)); do
    kill -0 "$pid"
    if [[ -f "$temp/launch.sqlite3" ]] && [[ "$(sqlite3 -readonly "$temp/launch.sqlite3" \
        "SELECT count(*) FROM sqlite_master WHERE type='table' AND name='workspace'")" == 1 ]]; then break; fi
    sleep 0.2
done
test "$(sqlite3 -readonly "$temp/launch.sqlite3" "SELECT count(*) FROM sqlite_master WHERE name='workspace'")" = 1
kill "$pid"
wait "$pid" || true
trap 'rm -rf "$temp"' EXIT
xcrun --sdk macosx swiftc -swift-version 5 "$here/Sources/Workspace.swift" \
    "$here/Sources/WebHost.swift" "$here/Sources/ReleasePackage.swift" \
    "$here/Sources/DesktopUpdater.swift" "$here/Sources/PortableUpdate.swift" "$here/tests/main.swift" \
    -framework AppKit -framework WebKit -lsqlite3 -o "$temp/smoke"
"$temp/smoke" "$app/Contents/Resources"
