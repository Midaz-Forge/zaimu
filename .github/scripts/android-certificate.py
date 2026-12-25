"""Guard the Android signing certificate: every channel must sign with the same key, or Android refuses the update.

Usage: python .github/scripts/android-certificate.py <check|print|pin>

  check  CI: compares the certificate of ANDROID_KEYSTORE_BASE64 with the committed fingerprint
         (.github/android-certificate.sha256). A mismatch fails; without a committed fingerprint, stable fails and
         nightly warns with the value to commit.
  print  writes the fingerprint of the keystore in the environment to stdout.
  pin    local (`bun run android:certificate`): reads both environments through `sops exec-env`, requires the same
         certificate in both and writes the fingerprint file. Fingerprints are public; keys are never printed.
"""
import base64
import hashlib
import os
import re
import shlex
import subprocess
import sys
import tempfile
from pathlib import Path

PINNED = Path(".github/android-certificate.sha256")
ENVIRONMENTS = ("staging", "prod")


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


def check():
    actual = fingerprint()
    pinned = PINNED.read_text(encoding="utf-8").strip().lower() if PINNED.exists() else ""
    if pinned == actual:
        print(f"Android signing certificate matches {PINNED}.")
    elif pinned:
        raise SystemExit(f"::error::Android signing certificate {actual} differs from {PINNED} ({pinned}): "
                         "installed apps could not update to this build.")
    else:
        message = f"{PINNED} is missing: run `bun run android:certificate` and commit it (this keystore: {actual})."
        if os.environ.get("CHANNEL") != "nightly":
            raise SystemExit(f"::error::{message}")
        print(f"::warning::{message}")


def pin():
    found = {}
    command = f"{shlex.quote(sys.executable)} {shlex.quote(__file__)} print"
    for environment in ENVIRONMENTS:
        result = subprocess.run(["sops", "exec-env", f".github/secrets/{environment}.enc.yaml", command],
                                stdout=subprocess.PIPE, text=True, check=False)
        if result.returncode != 0:
            raise SystemExit(f"Could not read the {environment} Android keystore.")
        found[environment] = result.stdout.strip()
        print(f"{environment}: {found[environment]}")
    if len(set(found.values())) != 1:
        raise SystemExit("The environments sign with different keys: a nightly APK could never update to stable. "
                         "Store the same ANDROID_KEYSTORE_* values in both files, then run this again.")
    PINNED.write_text(found[ENVIRONMENTS[0]] + "\n", encoding="utf-8")
    print(f"Wrote {PINNED}; commit it.")


if __name__ == "__main__":
    commands = {"check": check, "print": lambda: print(fingerprint()), "pin": pin}
    if len(sys.argv) != 2 or sys.argv[1] not in commands:
        raise SystemExit(__doc__)
    commands[sys.argv[1]]()
