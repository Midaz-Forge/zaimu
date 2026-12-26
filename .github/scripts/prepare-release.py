"""Reject incomplete/mixed artifacts before any GitHub release mutation.

A stable release needs every planned platform. A nightly is published with the platforms that were built: the others are
reported in the `missing` output, and `android` lists the Android builds that can go to Google Play.
"""
import hashlib
import importlib.util
import json
import os
import shutil
from datetime import datetime, timezone
from pathlib import Path

matrix = json.loads(os.environ["MATRIX"])
nightly = os.environ.get("CHANNEL", "stable") == "nightly"


def artifact_of(item):
    return Path("downloaded") / f"app-{item['platform']}{item['variant']['suffix']}"


missing = [item for item in matrix if not artifact_of(item).exists()]
missing_names = ", ".join(item["platform"] + item["variant"]["suffix"] for item in missing)
if missing and not nightly:
    raise SystemExit(f"::error::A stable release needs every platform, missing: {missing_names}")
if len(missing) == len(matrix):
    raise SystemExit("::error::No platform was built, nothing to publish")
previous = []
if nightly:
    spec = importlib.util.spec_from_file_location("android_certificate", Path(__file__).with_name("android-certificate.py"))
    android_certificate = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(android_certificate)
    previous = android_certificate.recorded_builds(android_certificate.RELEASES["nightly"])
    # Re-running the failed jobs of an old run must not replace the nightly that came after it.
    if any(build.get("buildNumber", 0) > int(os.environ["BUILD_NUMBER"]) for build in previous):
        raise SystemExit("::error::A newer nightly is already published")
output = Path("release-assets")
output.mkdir()
records = []
manifests = {}
for item in matrix:
    if item in missing:
        continue
    artifact = artifact_of(item)
    metadata = json.loads((artifact / "metadata.json").read_text())
    expected = {"version": os.environ["EXPECTED_VERSION"], "commit": os.environ.get("SOURCE_SHA") or os.environ["GITHUB_SHA"],
                "platform": item["platform"], "variant": item["variant"]["slug"]}
    if any(metadata[key] != value for key, value in expected.items()):
        raise ValueError(f"Mismatched artifact metadata: {artifact}")
    if item["platform"] == "android" and not metadata["signed"]:
        raise ValueError("Cannot publish an unsigned Android release")
    files = list((artifact / "release").iterdir())
    if not files:
        raise ValueError(f"Empty artifact: {artifact}")
    for file in files:
        destination = output / file.name
        if destination.exists():
            raise ValueError(f"Duplicate asset: {file.name}")
        shutil.copy2(file, destination)
    updater_file = artifact / "updater.json"
    if updater_file.exists():
        fragment = json.loads(updater_file.read_text())
        if fragment["version"] != os.environ["EXPECTED_VERSION"]:
            raise ValueError(f"Invalid updater fragment: {artifact}")
        manifest = manifests.setdefault(item["variant"]["slug"], {})
        # Android entries also carry `versionCode` and `sha256`; the desktop updater ignores platforms it does not run on.
        for platform, entry in fragment["platforms"].items():
            asset = entry.pop("asset")
            if not (output / asset).exists():
                raise ValueError(f"Invalid updater fragment: {artifact}")
            manifest[platform] = {
                **entry,
                "url": f"https://github.com/{os.environ['GITHUB_REPOSITORY']}/releases/download/{os.environ['RELEASE_TAG']}/{asset}"}
    site_file = artifact / "site.json"
    if site_file.exists():
        site = json.loads(site_file.read_text())
        if site["version"] != os.environ["EXPECTED_VERSION"] or not (output / site["asset"]).exists():
            raise ValueError(f"Invalid site update: {artifact}")
        # The signed payload stays exactly as it is; the address is not signed because every file has its own hash.
        (output / f"site{item['variant']['suffix']}.json").write_text(json.dumps({
            "payload": site["payload"], "signature": site["signature"],
            "url": f"https://github.com/{os.environ['GITHUB_REPOSITORY']}/releases/download/{os.environ['RELEASE_TAG']}/{site['asset']}"}) + "\n")
    records.append(metadata)
# A nightly without Android keeps the last recorded build, whose certificate android-certificate.py compares.
absent = {item["variant"]["slug"] for item in missing if item["platform"] == "android"}
records += [build for build in previous if build["platform"] == "android" and build["variant"] in absent]
# Installed apps read updater.json (or updater-<variant>.json) from the repository's latest release (stable) or from the
# rolling `nightly` prerelease (nightly).
for slug, platforms in manifests.items():
    suffix = f"-{slug}" if slug else ""
    (output / f"updater{suffix}.json").write_text(json.dumps({
        "version": os.environ["EXPECTED_VERSION"],
        "pub_date": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "platforms": platforms}, indent=2) + "\n")
(output / "builds.json").write_text(json.dumps(records, indent=2) + "\n")
with (output / "SHA256SUMS").open("w") as checksums:
    for file in sorted(output.iterdir()):
        if file.name != "SHA256SUMS":
            checksums.write(f"{hashlib.sha256(file.read_bytes()).hexdigest()}  {file.name}\n")
with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as outputs:
    android = [item for item in matrix if item["platform"] == "android" and item not in missing]
    outputs.write(f"android={json.dumps(android, separators=(',', ':'))}\nmissing={missing_names}\n")
