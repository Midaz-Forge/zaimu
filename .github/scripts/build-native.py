"""Build one native target and collect only distributable artifacts."""
import base64
import hashlib
import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
from pathlib import Path

spec = importlib.util.spec_from_file_location("site_update", Path(__file__).with_name("site-update.py"))
site_update = importlib.util.module_from_spec(spec)
spec.loader.exec_module(site_update)

root = Path.cwd()
frontend = root / "frontend"
native = frontend / "src-tauri"
platform = os.environ["PLATFORM"]
variant = os.environ.get("VARIANT", "")
# iOS is signed only with the complete set of signing material; none of it builds an unsigned simulator app.
IOS_SIGNING_KEYS = ("APPLE_DEVELOPMENT_TEAM", "IOS_CERTIFICATE", "IOS_CERTIFICATE_PASSWORD", "IOS_MOBILE_PROVISION")
ios_signed = False
if platform == "ios":
    present = [key for key in IOS_SIGNING_KEYS if os.environ.get(key)]
    if present and len(present) != len(IOS_SIGNING_KEYS):
        missing = ", ".join(key for key in IOS_SIGNING_KEYS if key not in present)
        raise ValueError(f"Partial iOS signing configuration, missing: {missing}")
    ios_signed = bool(present)
output = root / "native-artifacts"
output.mkdir()
public = output / "release"
public.mkdir()
bun = shutil.which("bun")

def run(*args, cwd=frontend):
    subprocess.run(args, cwd=cwd, check=True)

def tauri(*args):
    run(bun, "run", "tauri", *args)

config = json.loads((native / "tauri.conf.json").read_text(encoding="utf-8"))
# tauri.conf.json holds the last released MAJOR.MINOR.PATCH; the shipped version (`0.0.0-nightly.N` on the
# nightly channel) is injected through the config overlay so the file never changes between channels.
base_version = os.environ["BASE_VERSION"]
version = os.environ["EXPECTED_VERSION"]
channel = os.environ.get("CHANNEL", "stable")
if config["version"] != base_version:
    raise ValueError("Prepared variant version differs from the planned base version")
# Planned once per run from the clock (plan-cd.py), so it increases across the nightly and stable workflows.
build_number = int(os.environ["BUILD_NUMBER"])
if not 0 < build_number <= 2_100_000_000:
    raise ValueError("Android versionCode outside Google Play limits")
override = {"build": {"beforeBuildCommand": ""}, "version": version, "bundle": {
    "android": {"versionCode": build_number},
    "iOS": {"bundleVersion": str(build_number)}}}
if platform == "ios" and ios_signed:
    # App Store Connect rejects prerelease marketing versions; the build number tells nightlies apart.
    override["version"] = base_version
# In-app updates. Each channel follows its own manifests: stable reads the repository's latest release, nightly reads the
# rolling `nightly` prerelease (which a stable release also feeds, so nightly installs graduate to stable).
# Tried in order: the CDN mirror (works for private repositories) first, then the GitHub release.
# Variants share one release and tag, so each variant reads its own manifest asset.
def updater_endpoints(manifest="updater", mirrored="latest"):
    releases = f"https://github.com/{os.environ['GITHUB_REPOSITORY']}/releases"
    suffix = f"-{variant}" if variant else ""
    cdn_root = f"updates/{variant}" if variant else "updates"
    if channel == "nightly":
        endpoints = [f"{releases}/download/nightly/{manifest}{suffix}.json"]
        cdn_path = f"{cdn_root}/nightly/{mirrored}.json"
    else:
        endpoints = [f"{releases}/latest/download/{manifest}{suffix}.json"]
        cdn_path = f"{cdn_root}/{mirrored}.json"
    cdn_url = os.environ.get("VITE_CDN_URL", "").strip().rstrip("/")
    return ([f"{cdn_url}/{cdn_path}"] if cdn_url else []) + endpoints

# Desktop updater (Android has its own below). Enabled solely when the public key is configured, because
# `createUpdaterArtifacts` fails the build without TAURI_SIGNING_PRIVATE_KEY.
updater_pubkey = os.environ.get("TAURI_UPDATER_PUBKEY", "").strip()
updater = bool(updater_pubkey) and platform in ("windows", "linux", "macos")
if updater_pubkey and not os.environ.get("TAURI_SIGNING_PRIVATE_KEY"):
    raise ValueError("TAURI_UPDATER_PUBKEY requires the TAURI_SIGNING_PRIVATE_KEY secret")
plugins = override["plugins"] = {}
if updater:
    override["bundle"]["createUpdaterArtifacts"] = True
    plugins["updater"] = {
        "endpoints": updater_endpoints(),
        "pubkey": updater_pubkey,
        "windows": {"installMode": "passive"}}
if platform == "android":
    plugins["android-update"] = {"endpoints": updater_endpoints()}
# Site files update on their own, on every platform, while the native code stays the same (site-update.py).
if updater_pubkey:
    native_code = site_update.native_fingerprint(root)
    plugins["site-update"] = {"build": build_number, "channel": channel, "native": native_code,
                              "endpoints": updater_endpoints("site", "site"), "pubkey": updater_pubkey}
ci_config = Path(os.environ["RUNNER_TEMP"]) / "tauri-ci.json"
ci_config.write_text(json.dumps(override), encoding="utf-8")
signed = False
# RPM forbids the hyphen of a semver prerelease in its version. `0.0.0-nightly.16` is packaged the RPM way, as version
# `0.0.0` and release `0.nightly.16`, which sorts after earlier nightlies and before every stable release (`-1`).
rpm_version, _, prerelease = version.partition("-")
rpm_release = f"0.{prerelease}" if prerelease else "1"

product_name = config.get("productName", "app")
variant_prefix = f"{variant}-" if variant else ""
variant_suffix = f"-{variant}" if variant else ""

def asset_name(file, rename=None):
    if rename is not None:
        base = rename(file.name)
    else:
        # MSI adds a locale suffix; every file name carries the app version instead.
        base = file.name.replace("_en-US", "")
        # File names always carry the app version, including the one RPM splits in two.
        base = base.replace(f"-{rpm_version}-{rpm_release}.", f"-{version}-1.")
        if version not in base:
            stem, dot, ext = base.partition(".")
            base = f"{stem}_{version}{dot}{ext}"
    # GitHub rewrites unusual characters (spaces) in asset names; do it here so URLs are exact.
    return re.sub(r"[^\w.+-]", ".", f"{variant_prefix}{base}")


def collect(pattern, destination=public, rename=None):
    collected = []
    files = [p for p in native.glob(pattern) if p.is_file()]
    if not files:
        raise ValueError(f"No artifacts matched {pattern}")
    for file in files:
        name = asset_name(file, rename=rename)
        dest = destination / name
        if dest.exists():
            raise ValueError(f"Duplicate artifact: {name}")
        shutil.copy2(file, dest)
        collected.append(dest)
    return collected

if platform == "android":
    os.environ["NDK_HOME"] = os.environ["ANDROID_NDK_LATEST_HOME"]
    run("rustup", "target", "add", "aarch64-linux-android", "armv7-linux-androideabi",
        "i686-linux-android", "x86_64-linux-android")
    # Initialize after branding; generated package paths must use the actual identifier.
    if not (native / "gen/android/app/build.gradle.kts").exists():
        tauri("android", "init", "--ci")
    gradle = native / "gen/android/app/build.gradle.kts"
    text = gradle.read_text(encoding="utf-8")
    # Existing generated projects may carry an obsolete Play target SDK.
    # Keep changes ephemeral; release build configuration belongs to this pipeline.
    sdk = int(os.environ.get("ANDROID_TARGET_SDK", "36"))
    if sdk < 35:
        raise ValueError("Android release target SDK must be at least 35")
    text = re.sub(r"compileSdk\s*=\s*\d+", f"compileSdk = {sdk}", text)
    text = re.sub(r"targetSdk\s*=\s*\d+", f"targetSdk = {sdk}", text)
    gradle.write_text(text, encoding="utf-8")
    # API 36 requires AGP >= 8.9.1; old checked-in projects use AGP 8.5.1.
    # Pin a compatible wrapper together, rather than upgrading only targetSdk.
    project_gradle = native / "gen/android/build.gradle.kts"
    if project_gradle.exists():
        project_text = project_gradle.read_text(encoding="utf-8")
        project_text = re.sub(r"com\.android\.tools\.build:gradle:[0-9.]+",
                              "com.android.tools.build:gradle:8.9.1", project_text)
        project_gradle.write_text(project_text, encoding="utf-8")
    wrapper = native / "gen/android/gradle/wrapper/gradle-wrapper.properties"
    if wrapper.exists():
        wrapper_text = re.sub(r"gradle-[0-9.]+-(bin|all)\.zip", "gradle-8.11.1-bin.zip",
                              wrapper.read_text(encoding="utf-8"))
        wrapper.write_text(wrapper_text, encoding="utf-8")
    keystore = os.environ.get("ANDROID_KEYSTORE_BASE64", "")
    signed = bool(keystore)
    if signed:
        password = os.environ["ANDROID_KEYSTORE_PASSWORD"]
        alias = os.environ["ANDROID_KEY_ALIAS"]
        if not password or not alias:
            raise ValueError("Missing Android signing password or alias")
        key_path = Path(os.environ["RUNNER_TEMP"]) / "release.p12"
        key_path.write_bytes(base64.b64decode(keystore, validate=True))
        key_path.chmod(0o600)
        # A generated template project needs the signing block; Zaimu already has it.
        if 'rootProject.file("keystore.properties")' not in text:
            marker = "android {"
            signing = """
val releaseKeystore = java.util.Properties().apply {
    rootProject.file("keystore.properties").inputStream().use { load(it) }
}
android {
    signingConfigs {
        create("release") {
            storeFile = file(releaseKeystore.getProperty("storeFile"))
            storePassword = releaseKeystore.getProperty("password")
            keyAlias = releaseKeystore.getProperty("keyAlias")
            keyPassword = releaseKeystore.getProperty("password")
            storeType = "PKCS12"
        }
    }
"""
            if marker not in text:
                raise ValueError("Unknown generated Android Gradle layout")
            text = text.replace(marker, signing, 1)
            # Separate DSL block avoids relying on the generated release block layout.
            text += '\nandroid.buildTypes.getByName("release").signingConfig = android.signingConfigs.getByName("release")\n'
            gradle.write_text(text, encoding="utf-8")
        def property_value(value):
            return value.replace("\\", "\\\\").replace("\r", "\\r").replace("\n", "\\n").replace(" ", "\\ ")
        props = native / "gen/android/keystore.properties"
        props.write_text("\n".join(f"{k}={property_value(v)}" for k, v in {
            "storeFile": str(key_path), "password": password,
            "keyAlias": alias, "storeType": "PKCS12"}.items()) + "\n", encoding="utf-8")
        props.chmod(0o600)
        # One APK per architecture, which update themselves; the Play bundle stays whole (Play splits it per device) and
        # is updated by Play, so it is built apart without the install permissions: Play restricts them, and their absence turns
        # the in-app updater off (both builds share one compiled library).
        manifest = native / "gen/android/app/src/main/AndroidManifest.xml"
        store_manifest = manifest.read_text(encoding="utf-8")
        install_permissions = "".join(f'<uses-permission android:name="android.permission.{name}" />\n    '
                                      for name in ("REQUEST_INSTALL_PACKAGES", "UPDATE_PACKAGES_WITHOUT_USER_ACTION"))
        if "<application" not in store_manifest or "REQUEST_INSTALL_PACKAGES" in store_manifest:
            raise ValueError("Unknown Android manifest layout")
        manifest.write_text(store_manifest.replace("<application", f"{install_permissions}<application", 1), encoding="utf-8")
        tauri("android", "build", "--apk", "--split-per-abi", "--ci", "--config", str(ci_config))
        manifest.write_text(store_manifest, encoding="utf-8")
        tauri("android", "build", "--aab", "--ci", "--config", str(ci_config))
        # Read by the Android updater through the per-variant manifest that prepare-release.py merges.
        abis = {"arm64": "android-aarch64", "arm": "android-armv7", "x86": "android-i686", "x86_64": "android-x86_64"}
        def rename_apk(name, kind):
            match = re.fullmatch(rf"app-(.+)-{kind}\.apk", name)
            arch = match.group(1) if match else kind
            suffix = "" if kind == "release" else f"-{kind}"
            return f"{product_name}_{version}_android-{arch}{suffix}.apk"
        updates = {}
        for file in collect("gen/android/app/build/outputs/apk/**/*-release.apk", rename=lambda n: rename_apk(n, "release")):
            abi = next((key for name, key in abis.items() if file.name.endswith(f"_android-{name}.apk")), None)
            if abi is None or abi in updates:
                raise ValueError(f"Unexpected APK: {file.name}")
            updates[abi] = {"asset": file.name, "signature": "", "versionCode": build_number,
                            "sha256": hashlib.sha256(file.read_bytes()).hexdigest()}
        if len(updates) != len(abis):
            raise ValueError(f"Expected one APK per architecture, got {sorted(updates)}")
        (output / "updater.json").write_text(json.dumps({"version": version, "platforms": updates}), encoding="utf-8")
        store = output / "store"
        store.mkdir()
        collect("gen/android/app/build/outputs/bundle/**/*.aab", store, rename=lambda _: f"{product_name}_{version}_android.aab")
    else:
        tauri("android", "build", "--debug", "--apk", "--ci", "--config", str(ci_config))
        collect("gen/android/app/build/outputs/apk/**/*-debug.apk",
                rename=lambda n: f"{product_name}_{version}_android-{re.sub(r'^app-|-debug\\.apk$', '', n)}-debug.apk")
elif platform == "ios":
    signed = ios_signed
    run("rustup", "target", "add", "aarch64-apple-ios", "aarch64-apple-ios-sim")
    if not (native / "gen/apple").exists():
        tauri("ios", "init", "--ci")
    if signed:
        tauri("ios", "build", "--ci", "--target", "aarch64", "--export-method", "app-store-connect", "--config", str(ci_config))
        collect("gen/apple/build/**/*.ipa")
    else:
        tauri("ios", "build", "--ci", "--target", "aarch64-sim", "--no-sign", "--config", str(ci_config))
        apps = [p for p in native.glob("gen/apple/build/**/*.app") if p.is_dir()]
        if not apps:
            raise ValueError("iOS simulator build produced no .app bundle")
        archive = public / re.sub(r"[^\w.+-]", ".", f"{variant_prefix}{product_name}_{version}_ios-simulator.tar.gz")
        with tarfile.open(archive, "w:gz") as tar:
            for app in apps:
                tar.add(app, arcname=app.name)
else:
    # Bundle only what is published; the default "all" also builds unused formats.
    # Windows is cross-compiled from Linux (cargo-xwin + NSIS): MSI needs WiX, so only
    # the NSIS installer exists. Linux minutes cost 1x versus 2x for Windows runners.
    windows_target = "x86_64-pc-windows-msvc"
    extra = {
        "windows": ["--runner", "cargo-xwin", "--target", windows_target, "--bundles", "nsis"],
        "linux": ["--bundles", "deb,appimage"],
        # The updater archive is made from the .app bundle.
        "macos": ["--bundles", "app,dmg" if updater else "dmg"],
    }[platform]
    tauri("build", "--ci", "--config", str(ci_config), *extra)
    if platform == "linux":
        # Packages the binary built above, without compiling again.
        rpm_config = json.dumps({"version": rpm_version, "bundle": {"linux": {"rpm": {"release": rpm_release}}}})
        tauri("bundle", "--ci", "--config", str(ci_config), "--config", rpm_config, "--bundles", "rpm")
    patterns = {
        "windows": [f"target/{windows_target}/release/bundle/nsis/*.exe"],
        "linux": ["target/release/bundle/deb/*.deb", "target/release/bundle/rpm/*.rpm", "target/release/bundle/appimage/*.AppImage"],
        "macos": ["target/release/bundle/dmg/*.dmg"],
    }
    for pattern in patterns[platform]:
        collect(pattern)
    if updater:
        # NSIS setup and AppImage are their own update payloads; macOS ships a .app.tar.gz.
        # Signatures are embedded in updater.json rather than published as separate .sig release assets.
        updater_payloads = {
            "windows": ("windows-x86_64", None, f"target/{windows_target}/release/bundle/nsis/*-setup.exe.sig"),
            "linux": ("linux-x86_64", None, "target/release/bundle/appimage/*.AppImage.sig"),
            "macos": ("darwin-aarch64", "target/release/bundle/macos/*.app.tar.gz", "target/release/bundle/macos/*.app.tar.gz.sig"),
        }
        updater_key, extra_pattern, sig_pattern = updater_payloads[platform]
        if extra_pattern:
            collect(extra_pattern)
        sig_files = [p for p in native.glob(sig_pattern) if p.is_file()]
        if not sig_files:
            raise ValueError(f"No artifacts matched {sig_pattern}")
        sig_file = sig_files[-1]
        signature = sig_file.read_text(encoding="utf-8").strip()
        payload = asset_name(sig_file)[:-len(".sig")]
        if not (public / payload).exists():
            raise ValueError("Updater payload missing next to its signature")
        # Merged into the per-variant manifest by prepare-release.py.
        (output / "updater.json").write_text(json.dumps({
            "version": version,
            "platforms": {updater_key: {"signature": signature, "asset": payload}}}), encoding="utf-8")

# One bundle per variant: the site is the same on every platform, so plan-cd.py picks a single build to pack it.
if updater_pubkey and os.environ.get("PACK_SITE") == "true":
    packed = output / "site"
    packed.mkdir()
    site_update.bundle(frontend / "dist", packed, build=build_number, channel=channel, native=native_code, version=version)
    payload = packed / "site-payload.json"
    tauri("signer", "sign", str(payload))
    asset = re.sub(r"[^\w.+-]", ".", f"site{variant_suffix}_{version}.bin")
    shutil.move(packed / "site.bin", public / asset)
    # Published by prepare-release.py as `site.json` (or `site-<variant>.json`).
    (output / "site.json").write_text(json.dumps({
        "version": version, "asset": asset, "payload": payload.read_text(encoding="utf-8"),
        "signature": payload.with_name(payload.name + ".sig").read_text(encoding="utf-8").strip()}), encoding="utf-8")
    shutil.rmtree(packed)

metadata = {"platform": platform, "variant": variant, "version": version, "channel": channel,
            "identifier": config["identifier"], "commit": os.environ.get("SOURCE_SHA") or os.environ["GITHUB_SHA"],
            "signed": signed, "buildNumber": build_number}
if platform == "android" and signed:
    # Published in builds.json: later runs of both channels must sign with the same key (android-certificate.py).
    metadata["certificateSHA256"] = subprocess.run(
        [sys.executable, str(root / ".github/scripts/android-certificate.py"), "print"],
        stdout=subprocess.PIPE, text=True, check=True).stdout.strip()
metadata["storeSHA256"] = {p.name: hashlib.sha256(p.read_bytes()).hexdigest()
                           for p in (output / "store").glob("*.aab")}
(output / "metadata.json").write_text(json.dumps(metadata), encoding="utf-8")
with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as summary:
    summary.write(f"Built {platform}/{variant or 'default'} `{version}` ({channel}) from `{metadata['commit']}`.\n\n")
    if platform == "ios":
        summary.write("Signed IPA.\n" if signed else "Unsigned ARM64 iOS Simulator bundle (not installable on devices).\n")
