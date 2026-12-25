"""Pack the built site so installed apps can update it without a new app (frontend/src-tauri/plugins/site-update).

Usage: python .github/scripts/site-update.py <fingerprint|bundle DIST OUTPUT>

  fingerprint  prints the native fingerprint: apps only take sites built with the same native code.
  bundle       writes OUTPUT/site.bin, every file of DIST gzipped on its own so apps fetch just the changed ones by
               byte range, and OUTPUT/site-payload.json, the description of it that must be signed.

Imported by build-native.py, which signs the payload with the updater key.
"""
import gzip
import hashlib
import json
import os
import re
import subprocess
import sys
from pathlib import Path

NATIVE = "frontend/src-tauri"
# The native build itself lives here too: permissions, Gradle versions and updater configuration.
SOURCES = (NATIVE, ".github/scripts/build-native.py")
# Settings that end up inside the app.
SETTINGS = ("ANDROID_TARGET_SDK", "RUST_TOOLCHAIN", "TAURI_UPDATER_PUBKEY", "VITE_CDN_URL")


def without_versions(name, data):
    """A release only changes version numbers, which must not make its native code look different."""
    if name.endswith("tauri.conf.json"):
        config = json.loads(data)
        config.pop("version", None)
        return json.dumps(config, sort_keys=True).encode()
    if name.endswith("Cargo.toml"):
        return re.sub(rb'(\[package\][^\[]*?\nversion = ")[^"]*', rb"\1", data, count=1)
    if name.endswith("Cargo.lock"):
        # Local crates have no source.
        blocks = data.split(b"\n\n")
        return b"\n\n".join(b if b"\nsource = " in b else re.sub(rb'\nversion = "[^"]*"', b"", b, count=1)
                            if b.startswith(b"[[package]]") else b for b in blocks)
    return data


def native_fingerprint(root=Path(".")):
    """Hash of the committed native sources: a build changes the working tree (generated Gradle files, signing)."""
    def git(*args, **options):
        return subprocess.run(["git", *args], cwd=root, check=True, stdout=subprocess.PIPE, **options).stdout
    digest = hashlib.sha256()
    def add(name, data):
        digest.update(f"{name}\0{len(data)}\0".encode() + data)
    names = [name for name in git("ls-tree", "-rz", "--name-only", "HEAD", "--", *SOURCES).decode().split("\0")
             if name and not name.endswith((".md", ".gitignore"))]
    blobs = git("cat-file", "--batch", input="".join(f"HEAD:{name}\n" for name in names).encode())
    position = 0
    for name in names:
        end = blobs.index(b"\n", position)
        size = int(blobs[position:end].split()[-1])
        add(name, without_versions(name, blobs[end + 1:end + 1 + size]))
        position = end + 1 + size + 1
    # Branding replaces this file before the build.
    config = root / NATIVE / "tauri.conf.json"
    add("prepared tauri.conf.json", without_versions(config.name, config.read_bytes()))
    for setting in SETTINGS:
        add(setting, os.environ.get(setting, "").strip().encode())
    return digest.hexdigest()


def bundle(dist, output, **release):
    files, offset = {}, 0
    with (output / "site.bin").open("wb") as packed:
        for file in sorted(p for p in dist.rglob("*") if p.is_file()):
            data = file.read_bytes()
            # No timestamp: equal sites give equal bundles.
            compressed = gzip.compress(data, 9, mtime=0)
            files[file.relative_to(dist).as_posix()] = {
                "sha256": hashlib.sha256(data).hexdigest(), "size": len(data), "offset": offset, "length": len(compressed)}
            packed.write(compressed)
            offset += len(compressed)
    if "index.html" not in files:
        raise ValueError(f"{dist} is not a built site")
    # `kind` tells this payload apart from the installers signed with the same key.
    payload = json.dumps({"kind": "site-update", **release, "files": files}, separators=(",", ":"))
    (output / "site-payload.json").write_text(payload, encoding="utf-8")


if __name__ == "__main__":
    if sys.argv[1:] == ["fingerprint"]:
        print(native_fingerprint())
    elif len(sys.argv) == 4 and sys.argv[1] == "bundle":
        bundle(Path(sys.argv[2]), Path(sys.argv[3]), build=int(os.environ["BUILD_NUMBER"]), channel=os.environ["CHANNEL"],
               native=native_fingerprint(), version=os.environ["EXPECTED_VERSION"])
    else:
        raise SystemExit(__doc__)
