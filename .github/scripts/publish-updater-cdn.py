"""Mirror updater payloads and manifests into the public media bucket (CDN).

Private repositories cannot be read by installed apps, so each variant gets
`updates/<variant>/<version>/<payload>` plus `updates/<variant>/latest.json` for the stable channel, and the same
under `updates/<variant>/nightly/` for the nightly channel (manifest written last, so clients never see a manifest
whose files are missing). A stable release also becomes the nightly channel's latest, so nightly installs graduate to
it. Apps fall back to the GitHub release manifest when this is skipped.

Nightly payloads accumulate with every main build: add a lifecycle rule to the bucket for `updates/*/nightly/`.
"""
import json
import os
import subprocess
from pathlib import Path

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

def variant_of(stem: str, kind: str) -> str:
    return stem.removeprefix(kind).lstrip("-")

def manifest_files(kind: str) -> list[Path]:
    return [p for p in sorted(assets.glob(f"{kind}*.json")) if p.stem == kind or p.stem.startswith(f"{kind}-")]

manifests = manifest_files("updater")
for manifest_file in manifests:
    variant = variant_of(manifest_file.stem, "updater")
    manifest = json.loads(manifest_file.read_text())
    cdn_root = f"updates/{variant}" if variant else "updates"
    root = f"{cdn_root}/nightly" if nightly else cdn_root
    folder = f"{root}/{manifest['version']}"
    for platform in manifest["platforms"].values():
        payload = platform["url"].rsplit("/", 1)[-1]
        upload(assets / payload, f"{folder}/{payload}")
        platform["url"] = f"{cdn}/{folder}/{payload}"
    mirrored = Path(os.environ["RUNNER_TEMP"]) / manifest_file.name
    mirrored.write_text(json.dumps(manifest, indent=2) + "\n")
    latest = [f"{root}/latest.json"] + ([] if nightly else [f"{cdn_root}/nightly/latest.json"])
    for key in latest:
        upload(mirrored, key, "--content-type", "application/json", "--cache-control", "no-cache")
# Site-only updates: the bundle (answered by byte range) before the manifest that points at it.
for manifest_file in manifest_files("site"):
    variant = variant_of(manifest_file.stem, "site")
    manifest = json.loads(manifest_file.read_text())
    cdn_root = f"updates/{variant}" if variant else "updates"
    root = f"{cdn_root}/nightly" if nightly else cdn_root
    bundle = manifest["url"].rsplit("/", 1)[-1]
    key = f"{root}/{json.loads(manifest['payload'])['version']}/{bundle}"
    # Compressed already, file by file: a CDN must not transform it, or the byte ranges would no longer match.
    upload(assets / bundle, key, "--content-type", "application/octet-stream", "--cache-control", "public, max-age=31536000, immutable, no-transform")
    mirrored = Path(os.environ["RUNNER_TEMP"]) / manifest_file.name
    mirrored.write_text(json.dumps({**manifest, "url": f"{cdn}/{key}"}) + "\n")
    for latest in [f"{root}/site.json"] + ([] if nightly else [f"{cdn_root}/nightly/site.json"]):
        upload(mirrored, latest, "--content-type", "application/json", "--cache-control", "no-cache")
print(f"Mirrored {len(manifests)} updater manifest(s) to {cdn}")
