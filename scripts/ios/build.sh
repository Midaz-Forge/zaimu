#!/usr/bin/env bash
# Runs inside the toolchain container (bun ios build | package).
set -euo pipefail

mode=$1
project=/work/frontend
out=$project/src-tauri/out/ios
xcode=/state/.config/xtool/components/xcode/Xcode.app
export CARGO_HOME=/state/cargo CARGO_TARGET_DIR=/state/target/$PROJECT

if [[ $mode == build ]]; then
	[[ -d $xcode/Contents/Developer ]] || { echo "Apple SDK missing: run bun ios sdk <Xcode.xip>" >&2; exit 1; }
	tauri-xtool rust --project-dir "$project" --target-dir "$CARGO_TARGET_DIR" \
		--sdk-bundle "$xcode/Contents" --output-env /tmp/rust.env
	source /tmp/rust.env
else
	# Placeholders: enough to lay out the package and have SwiftPM parse its manifest.
	TAU_XTOOL_STATICLIB=/tmp/libapp.a TAU_XTOOL_NATIVE_LIBS=/tmp/native-libs.txt
	printf '!<arch>\n' >"$TAU_XTOOL_STATICLIB"
	: >"$TAU_XTOOL_NATIVE_LIBS"
fi

tauri-xtool generate --project-dir "$project" --out "$out" --lib "$TAU_XTOOL_STATICLIB" \
	--native-libs "$TAU_XTOOL_NATIVE_LIBS" --cache /state/cache
# The generator has no digest for this swift-rs release yet: verify it here, and update on a Tauri upgrade.
echo "62ef054858ea1424c081d2b7aa88fdefe59adb5d935710a250c9b9cabee74520  /state/cache/swift-rs-1.0.9.tar.gz" |
	sha256sum --check --quiet
# Upstream xtool takes a single PNG icon; asset catalogs need Xcode's actool.
cp "$project/src-tauri/icons/ios/AppIcon-512@2x.png" "$out/icon.png"
echo 'iconPath: "icon.png"' >>"$out/xtool.yml"
# xtool 2 writes PkgInfo itself; the generator's copy makes two commands produce the same file.
sed -i '/"Resources\/PkgInfo"/d' "$out/xtool.yml"

cd "$out"
if [[ $mode == build ]]; then
	xtool dev build --configuration release --ipa
	find "$out/xtool" -maxdepth 1 -name '*.ipa'
else
	swift package describe >/dev/null
	echo "Package manifest is valid: $out"
fi
