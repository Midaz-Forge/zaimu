"""Guard the Android signing certificate: every channel must keep one key, or Android refuses the update.

Usage: python .github/scripts/android-certificate.py <check|print>

  check  compares the certificate of ANDROID_KEYSTORE_BASE64 with the one recorded in the `builds.json` of the latest
         stable release and of the latest `r<N>` nightly prerelease. Any difference fails. Needs `gh` (GH_TOKEN) and
         GITHUB_REPOSITORY. Releases without a recorded certificate (none published yet) have nothing to compare.
  print  writes the certificate's public SHA-256 fingerprint to stdout (build-native.py records it).
"""
import base64
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

RELEASES = {"stable": "latest", "nightly": "nightly"}


def fingerprint():
    """SHA-256 of the DER certificate of the signing alias, as `apksigner verify --print-certs` shows it."""
    alias = os.environ["ANDROID_KEY_ALIAS"]
    with tempfile.TemporaryDirectory() as folder:
        store = Path(folder) / "release.p12"
        store.touch(mode=0o600)
        store.write_bytes(base64.b64decode(os.environ["ANDROID_KEYSTORE_BASE64"], validate=False))
        # -legacy reads keystores written with the old PKCS#12 ciphers, which OpenSSL 3 disables by default.
        for extra in ([], ["-legacy"]):
            result = subprocess.run(["openssl", "pkcs12", "-in", str(store), "-nokeys", "-clcerts",
                                     "-passin", "env:ANDROID_KEYSTORE_PASSWORD", *extra],
                                    capture_output=True, text=True, check=False)
            if result.returncode == 0:
                break
        else:
            raise SystemExit("::error::Cannot read the Android keystore (wrong password or not PKCS#12)")
    certificates = {}
    for attributes, body in re.findall(r"(.*?)-----BEGIN CERTIFICATE-----(.*?)-----END CERTIFICATE-----", result.stdout, re.S):
        name = re.search(r"friendlyName: *(.*)", attributes)
        digest = hashlib.sha256(base64.b64decode("".join(body.split()))).hexdigest()
        certificates[name.group(1).strip().lower() if name else ""] = digest
    # Java keystore aliases are case-insensitive.
    found = certificates.get(alias.lower())
    if not found:
        raise SystemExit("::error::ANDROID_KEY_ALIAS is not in the Android keystore")
    return found


def github(path, *options):
    """Body of a GitHub API request, or None when it does not exist. Any other failure stops the run."""
    result = subprocess.run(["gh", "api", *options, f"repos/{os.environ['GITHUB_REPOSITORY']}/{path}"],
                            capture_output=True, text=True, check=False)
    if result.returncode == 0:
        return result.stdout
    if "HTTP 404" in result.stderr:
        return None
    raise SystemExit(f"::error::Cannot read the published releases: {result.stderr.strip()}")


def latest_nightly():
    """The newest published `r<N>` (or legacy `nightly`) prerelease carrying `builds.json`, or None."""
    body = github("releases?per_page=100")
    if not body:
        return None
    for item in json.loads(body):
        if item.get("draft") or not item.get("prerelease"):
            continue
        tag = item.get("tag_name", "")
        if (re.fullmatch(r"r\d+", tag) or tag == "nightly") and any(
            a["name"] == "builds.json" for a in item.get("assets", [])
        ):
            return item
    return None


def recorded_builds(release):
    """The `builds.json` of a published release; empty when there is none."""
    if release == "nightly":
        item = latest_nightly()
        assets = item["assets"] if item else []
    else:
        body = github(f"releases/{release}")
        assets = json.loads(body)["assets"] if body else []
    asset = next((item["id"] for item in assets if item["name"] == "builds.json"), None)
    if asset is None:
        return []
    return json.loads(github(f"releases/assets/{asset}", "-H", "Accept: application/octet-stream") or "[]")


def published(release):
    """Certificates recorded for the Android builds of a published release."""
    return {build["certificateSHA256"] for build in recorded_builds(release) if build.get("certificateSHA256")}


def check():
    actual = fingerprint()
    compared = []
    for channel, release in RELEASES.items():
        certificates = published(release)
        if certificates - {actual}:
            raise SystemExit(f"::error::The Android signing certificate {actual} differs from the published {channel} "
                             f"build ({', '.join(sorted(certificates))}): installed apps could not update to this one.")
        if certificates:
            compared.append(channel)
    print(f"Android signing certificate {actual}: " +
          (f"same as the published {' and '.join(compared)} builds." if compared else "no published build to compare."))


if __name__ == "__main__":
    commands = {"check": check, "print": lambda: print(fingerprint())}
    if len(sys.argv) != 2 or sys.argv[1] not in commands:
        raise SystemExit(__doc__)
    commands[sys.argv[1]]()
