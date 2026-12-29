#!/bin/bash
# Build a universal download on a Mac with the Xcode command line tools.
set -euo pipefail
cd "$(dirname "$0")/../.."
mkdir -p dist
scratch=$(mktemp -d "$PWD/dist/build.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
app="$scratch/Print Circuit.app"
bin="$app/Contents/MacOS"
resources="$app/Contents/Resources"
mkdir -p "$bin" "$resources/app"
cp launcher/macos/Info.plist "$app/Contents/"
plutil -lint "$app/Contents/Info.plist"

# Check both upstream archives against Node's v24.24.0 SHASUMS256.txt.
version=24.24.0
runtime() {
    local folder="node-v$version-darwin-$1"
    local archive="dist/$folder.tar.gz"
    if [[ ! -f "$archive" ]]; then
        curl --fail --location --silent --show-error --retry 3 "https://nodejs.org/dist/v$version/$folder.tar.gz" -o "$scratch/$1.tar.gz"
        mv "$scratch/$1.tar.gz" "$archive"
    fi
    echo "$2  $archive" | shasum -a 256 --check -
    tar -xzf "$archive" -C "$scratch" "$folder/bin/node" "$folder/LICENSE"
}
runtime arm64 a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14
runtime x64   584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272
base="$scratch/node-v$version-darwin"
cmp "$base-arm64/LICENSE" "$base-x64/LICENSE"
cp "$base-arm64/LICENSE" "$resources/NODE-LICENSE.txt"
# Keep each upstream Node slice and its JIT entitlements intact.
xcrun lipo -create "$base-arm64/bin/node" "$base-x64/bin/node" -output "$bin/node"
chmod 755 "$bin/node"
codesign --verify --strict --all-architectures "$bin/node"

# Same reviewed file list as Windows. Never copy the entire working folder.
while IFS= read -r file || [[ -n "$file" ]]; do
    mkdir -p "$resources/app/$(dirname "$file")"
    cp "$file" "$resources/app/$file"
done < launcher/files.txt

sdk=$(xcrun --show-sdk-path --sdk macosx)
for arch in arm64 x86_64; do
    xcrun swiftc -O -swift-version 5 -sdk "$sdk" -target "$arch-apple-macos13.5" \
        -module-name PrintCircuit launcher/macos/main.swift -o "$scratch/$arch"
done
xcrun lipo -create "$scratch/arm64" "$scratch/x86_64" -output "$bin/PrintCircuit"
chmod 755 "$bin/PrintCircuit"
xcrun swift launcher/macos/Icon.swift "$scratch/PrintCircuit.iconset"
iconutil -c icns -o "$resources/PrintCircuit.icns" "$scratch/PrintCircuit.iconset"
# Local integrity signature only. This is not a Developer ID or notarization.
codesign --force --sign - --timestamp=none "$app"
codesign --verify --deep --strict --all-architectures "$app"
ditto -c -k --norsrc --keepParent "$app" "$scratch/PrintCircuit-Mac.zip"
mv "$scratch/PrintCircuit-Mac.zip" dist/PrintCircuit-Mac.zip
shasum -a 256 dist/PrintCircuit-Mac.zip
