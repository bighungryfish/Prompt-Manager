#!/bin/bash
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/.." && pwd)
mode=${1:-release}
if [[ $# -gt 1 || ( "$mode" != release && "$mode" != --app-only ) ]]; then
    echo "Usage: bash macos/build.sh [--app-only]" >&2
    exit 2
fi
if [[ $(uname -s) != Darwin ]]; then
    echo "Building requires macOS and the Xcode command line tools." >&2
    exit 1
fi

# CI can compile the MCP in its own temporary checkout.
mcp_source=${MCP_PACKAGE_DIR:-"$root/mcp"}
if [[ "$mode" == release ]]; then
    if [[ ! -s "$mcp_source/build/server.cjs" || ! -s "$mcp_source/skills/optimize/SKILL.md" ||
          ! -s "$mcp_source/skills/evaluate/SKILL.md" ]]; then
        echo "Missing MCP build/server.cjs or skills. See macos/README.md." >&2
        exit 1
    fi
fi

out="$here/build"
mkdir -p "$out"
temp=$(mktemp -d "$out/.build.XXXXXXXX")
trap 'rm -rf "$temp"' EXIT
package="$temp/package"
app="$package/Prompt Manager.app"
resources="$app/Contents/Resources"
mkdir -p "$resources" "$app/Contents/MacOS"
cp "$here/Info.plist" "$app/Contents/"
client_version=$(sed -nE 's/.*<strong id="client-version">([0-9]+\.[0-9]+\.[0-9]+)<\/strong>.*/\1/p' "$root/dist/index.html")
[[ -n "$client_version" ]] || { echo "Missing client version" >&2; exit 1; }
for key in CFBundleShortVersionString CFBundleVersion; do
    /usr/libexec/PlistBuddy -c "Set :$key $client_version" "$app/Contents/Info.plist"
done
plutil -lint "$app/Contents/Info.plist"
minimum=$(/usr/libexec/PlistBuddy -c 'Print LSMinimumSystemVersion' "$here/Info.plist")
sdk=$(xcrun --sdk macosx --show-sdk-path)
for arch in arm64 x86_64; do
    xcrun --sdk macosx swiftc -O -swift-version 5 -sdk "$sdk" -target "$arch-apple-macosx$minimum" \
        "$here"/Sources/*.swift -framework AppKit -framework WebKit -lsqlite3 -o "$temp/$arch"
done
binary="$app/Contents/MacOS/PromptManager"
xcrun lipo -create "$temp/arm64" "$temp/x86_64" -output "$binary"
xcrun lipo "$binary" -verify_arch arm64 x86_64

ditto "$root/dist" "$resources/dist"
cp "$here/bridge.js" "$resources/"
cp "$here/PromptManager.icns" "$resources/"
cp "$root/LICENSE" "$root/editor/THIRD-PARTY-LICENSES.txt" "$resources/"
# Restrict subresources as well as navigations. Only the packaged HTML copy is transformed.
csp="default-src 'none'; connect-src https://api.github.com https://raw.githubusercontent.com; script-src file:; style-src file: 'unsafe-inline'; img-src file: data:; font-src file: data:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"
sed "s|<head>|<head><meta http-equiv=\"Content-Security-Policy\" content=\"$csp\">|" \
    "$root/dist/index.html" > "$resources/dist/index.html"
grep -Fq "content=\"$csp\"" "$resources/dist/index.html"
codesign --force --sign - --timestamp=none "$app"
codesign --verify --strict "$app"

if [[ "$mode" == release ]]; then
    mkdir -p "$package/mcp/build"
    cp "$mcp_source/build/server.cjs" "$package/mcp/build/"
    for notice in "$mcp_source"/build/*LICENSE* "$mcp_source"/build/*NOTICE*; do
        [[ ! -f "$notice" ]] || cp "$notice" "$package/mcp/build/"
    done
    ditto "$mcp_source/skills" "$package/mcp/skills"
    cp "$mcp_source/README.md" "$package/mcp/"
    cp "$here/README.md" "$package/README.md"
    ditto -c -k --norsrc "$package" "$temp/Prompt-Manager-macOS-universal.zip"
    unzip -tq "$temp/Prompt-Manager-macOS-universal.zip"
    payload="$temp/installer-root"
    mkdir -p "$payload/Applications" "$payload/Library/Application Support/Prompt Manager"
    ditto "$app" "$payload/Applications/Prompt Manager.app"
    ditto "$package/mcp" "$payload/Library/Application Support/Prompt Manager/mcp"
    pkgbuild --analyze --root "$payload" "$temp/components.plist"
    /usr/libexec/PlistBuddy -c 'Set :0:BundleIsRelocatable false' "$temp/components.plist"
    pkgbuild --root "$payload" --component-plist "$temp/components.plist" --install-location / \
        --identifier app.promptmanager.installer --version "$client_version" --ownership recommended \
        "$temp/Prompt-Manager-macOS-universal.pkg"
    mv -f "$temp/Prompt-Manager-macOS-universal.pkg" "$out/"
    mv -f "$temp/Prompt-Manager-macOS-universal.zip" "$out/"
fi
# Move the complete signed bundle into place without merging old resources.
if [[ -e "$out/Prompt Manager.app" ]]; then mv "$out/Prompt Manager.app" "$temp/previous.app"; fi
mv "$app" "$out/"
echo "$out/Prompt Manager.app"
if [[ "$mode" == release ]]; then printf '%s\n' "$out/Prompt-Manager-macOS-universal.zip" "$out/Prompt-Manager-macOS-universal.pkg"; fi
