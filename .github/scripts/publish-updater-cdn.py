"""Mirror updater payloads and manifests into the public media bucket (CDN).

Private repositories cannot be read by installed apps, so each variant gets
`updates/<variant>/<version>/<payload>` plus `updates/<variant>/latest.json` for the stable channel, and the same
under `updates/<variant>/nightly/` for the nightly channel (manifest written last, so clients never see a manifest
whose files are missing). A stable release also becomes the nightly channel's latest, so nightly installs graduate to
it. Apps fall back to the GitHub release manifest when this is skipped.

After updating the manifests, each published channel keeps only the latest two version folders (current + previous)
and deletes older ones.
"""
import json
import os
import re
import subprocess
from pathlib import Path

KEEP_VERSIONS = 2
VERSION_RE = re.compile(r"^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$")

required = ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "CDN_URL", "S3_BUCKET", "S3_ENDPOINT"]
if any(not os.environ.get(name) for name in required):
    print("::notice::CDN updater mirror skipped: S3/CDN secrets or variables are not configured.")
    raise SystemExit(0)

assets = Path("release-assets")
cdn = os.environ["CDN_URL"].rstrip("/")
nightly = os.environ.get("CHANNEL", "stable") == "nightly"
prefix = os.environ.get("S3_PREFIX", "").strip("/")
bucket = f"s3://{os.environ['S3_BUCKET']}/" + (f"{prefix}/" if prefix else "")
endpoint = os.environ["S3_ENDPOINT"]

def upload(source: Path, key: str, *extra: str):
    subprocess.run(["aws", "s3", "cp", str(source), bucket + key, "--endpoint-url", endpoint, *extra], check=True)

def version_key(version: str):
    core, _, pre = version.partition("-")
    core_parts = tuple(int(p) for p in core.split("."))
    if not pre:
        return (core_parts, 1, ())
    pre_parts = tuple((0, int(p)) if p.isdigit() else (1, p) for p in re.split(r"[.-]", pre))
    return (core_parts, 0, pre_parts)

def prune_old_versions(root: str, current: str):
    listing = subprocess.run(
        ["aws", "s3", "ls", f"{bucket}{root}/", "--endpoint-url", endpoint],
        capture_output=True,
        check=True,
        text=True,
    )
    versions = set()
    for line in listing.stdout.splitlines():
        parts = line.strip().split()
        if len(parts) == 2 and parts[0] == "PRE":
            name = parts[1].rstrip("/")
            if VERSION_RE.match(name):
                versions.add(name)
    others = sorted(versions - {current}, key=version_key, reverse=True)
    for old in others[KEEP_VERSIONS - 1:]:
        subprocess.run(
            ["aws", "s3", "rm", f"{bucket}{root}/{old}/", "--recursive", "--endpoint-url", endpoint],
            check=True,
        )

def variant_of(stem: str, kind: str) -> str:
    return stem.removeprefix(kind).lstrip("-")

def manifest_files(kind: str) -> list[Path]:
    return [p for p in sorted(assets.glob(f"{kind}*.json")) if p.stem == kind or p.stem.startswith(f"{kind}-")]

published: dict[str, str] = {}

manifests = manifest_files("updater")
for manifest_file in manifests:
    variant = variant_of(manifest_file.stem, "updater")
    manifest = json.loads(manifest_file.read_text())
    cdn_root = f"updates/{variant}" if variant else "updates"
    root = f"{cdn_root}/nightly" if nightly else cdn_root
    version = manifest["version"]
    folder = f"{root}/{version}"
    for platform in manifest["platforms"].values():
        payload = platform["url"].rsplit("/", 1)[-1]
        upload(assets / payload, f"{folder}/{payload}")
        platform["url"] = f"{cdn}/{folder}/{payload}"
    mirrored = Path(os.environ["RUNNER_TEMP"]) / manifest_file.name
    mirrored.write_text(json.dumps(manifest, indent=2) + "\n")
    latest = [f"{root}/latest.json"] + ([] if nightly else [f"{cdn_root}/nightly/latest.json"])
    for key in latest:
        upload(mirrored, key, "--content-type", "application/json", "--cache-control", "no-cache")
    published[root] = version
# Site-only updates: the bundle (answered by byte range) before the manifest that points at it.
for manifest_file in manifest_files("site"):
    variant = variant_of(manifest_file.stem, "site")
    manifest = json.loads(manifest_file.read_text())
    cdn_root = f"updates/{variant}" if variant else "updates"
    root = f"{cdn_root}/nightly" if nightly else cdn_root
    bundle = manifest["url"].rsplit("/", 1)[-1]
    version = json.loads(manifest["payload"])["version"]
    key = f"{root}/{version}/{bundle}"
    # Compressed already, file by file: a CDN must not transform it, or the byte ranges would no longer match.
    upload(assets / bundle, key, "--content-type", "application/octet-stream", "--cache-control", "public, max-age=31536000, immutable, no-transform")
    mirrored = Path(os.environ["RUNNER_TEMP"]) / manifest_file.name
    mirrored.write_text(json.dumps({**manifest, "url": f"{cdn}/{key}"}) + "\n")
    for latest in [f"{root}/site.json"] + ([] if nightly else [f"{cdn_root}/nightly/site.json"]):
        upload(mirrored, latest, "--content-type", "application/json", "--cache-control", "no-cache")
    published[root] = version

for root, version in published.items():
    prune_old_versions(root, version)

print(f"Mirrored {len(manifests)} updater manifest(s) to {cdn}")
