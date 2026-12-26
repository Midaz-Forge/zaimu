"""Plan explicit deployment targets; do not turn library builds into images."""
import json
import os
import re
import subprocess
import time
from pathlib import Path

ALL_PLATFORMS = "windows,linux,macos,android,ios"
# Nightly apps skip the 10x macOS runners by default; NIGHTLY_APP_PLATFORMS (.github/vars/staging.env) overrides.
DEFAULT_NIGHTLY_PLATFORMS = "windows,linux,android"

def variants():
    if not Path("branding/defaults").exists():
        return [{"slug": "", "suffix": ""}]
    requested = os.environ.get("REQUESTED_VARIANTS", "").replace(",", "\n")
    configured = requested.strip() or os.environ.get("VARIANTS", "")
    slugs = list(dict.fromkeys(s.strip() for s in configured.splitlines() if s.strip()))
    if any(not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", slug) for slug in slugs):
        raise ValueError("Invalid variant slug")
    return [{"slug": s, "suffix": f"-{s}" if s else ""} for s in (slugs or [""])]

def build_number():
    """Store build number (Android versionCode, iOS bundleVersion) of every build in this run.

    Tens of seconds since the epoch: nightly and stable are separate workflows with separate run counters, and Android
    refuses to install a lower code over a higher one, so both channels need one clock. Stays below Google Play's
    2,100,000,000 limit for centuries.
    """
    return int(time.time()) // 10

def plan_images(selected):
    affected = json.loads(os.environ["TASKS"]).get("build", [])
    target = os.environ.get("TARGET", "affected")
    services = [("backend", "backend", "backend/Dockerfile"),
                ("worker", "backend", "backend/Dockerfile.worker"),
                ("frontend", "frontend", "frontend/Dockerfile")]
    matrix = []
    for service, package, dockerfile in services:
        for variant in selected:
            build = target in ("all", service) or target == "affected" and package in affected
            # Unaffected: identical to the current nightly, so it only needs this commit's sha tag.
            if build or target == "affected":
                matrix.append(dict(service=service, dockerfile=dockerfile, variant=variant, build=build))
    return {"matrix": matrix, "builds": [item for item in matrix if item["build"]]}

def plan_apps(selected):
    platform = os.environ.get("PLATFORM", "all")
    publish = os.environ.get("PUBLISH", "false") == "true"
    channel = os.environ.get("CHANNEL", "stable")
    if channel not in ("nightly", "stable"):
        raise ValueError("CHANNEL must be nightly or stable")
    config_path = "branding/defaults/tauri.conf.json" if Path("branding/defaults").exists() else "frontend/src-tauri/tauri.conf.json"
    config = json.loads(Path(config_path).read_text())
    base = config["version"]
    if not isinstance(base, str) or not re.fullmatch(r"\d+\.\d+\.\d+", base):
        raise ValueError("Use a literal MAJOR.MINOR.PATCH version in tauri.conf.json (prereleases are generated for nightly)")
    outputs = {"base": base, "channel": channel, "name": config["productName"], "publish": publish,
               "build": str(build_number())}
    if channel == "stable":
        version, tag = base, "v" + base
        if publish:
            # The tag must already exist and point at the commit being built (stable.yml tags the release commit it builds).
            remote = subprocess.run(["git", "ls-remote", "origin", f"refs/tags/{tag}"], capture_output=True, text=True, check=True).stdout.split()
            if not remote or remote[0] != (os.environ.get("SOURCE_SHA") or os.environ["GITHUB_SHA"]):
                raise ValueError(f"Publishing requires the existing tag {tag} on the built commit, matching the native app version")
    else:
        # Independent of the next release's number, which nobody knows yet: 0.0.0-<rev> sorts above every earlier
        # nightly (numeric prerelease identifier) and below any stable release, so nightly installs always move on to
        # it. Each build gets its own `r<rev>` GitHub prerelease numbered by the git commit count.
        revision = subprocess.run(["git", "rev-list", "--count", "HEAD"], capture_output=True, text=True, check=True).stdout.strip()
        version, tag = f"0.0.0-{revision}", f"r{revision}"
    outputs.update(version=version, tag=tag, track="production" if channel == "stable" else "beta")
    platforms = [("windows", "ubuntu-latest", "desktop"),
                 ("linux", "ubuntu-latest", "desktop"),
                 ("macos", "macos-latest", "desktop"),
                 ("android", "ubuntu-latest", "android"),
                 ("ios", "macos-latest", "ios")]
    if channel == "nightly" and publish:
        wanted = os.environ.get("NIGHTLY_APP_PLATFORMS", "").strip() or DEFAULT_NIGHTLY_PLATFORMS
        wanted = set(wanted.replace("all", ALL_PLATFORMS).replace(" ", "").split(","))
        chosen = lambda p, k: p in wanted or k in wanted
    else:
        if publish and platform != "all":
            raise ValueError("Publishing a stable release requires every platform")
        chosen = lambda p, k: platform in ("all", p, k)
    matrix = [dict(platform=p, runner=r, kind=k, variant=v)
              for p, r, k in platforms for v in selected if chosen(p, k)]
    # The site is packed once per variant (build-native.py), by its first and therefore cheapest build.
    packed = set()
    for item in matrix:
        item["site"] = item["variant"]["slug"] not in packed
        packed.add(item["variant"]["slug"])
    outputs["matrix"] = matrix
    outputs["android"] = [m for m in matrix if m["platform"] == "android"]
    return outputs

def plan():
    selected = variants()
    outputs = {"variants": selected}
    if os.environ.get("CD_MODE", "images") == "images":
        outputs.update(plan_images(selected))
    else:
        outputs.update(plan_apps(selected))
    return outputs

if __name__ == "__main__":
    result = plan()
    lines = [f"{key}={json.dumps(value, separators=(',', ':')) if not isinstance(value, str) else value}\n"
             for key, value in result.items()]
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
        output.writelines(lines)
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as summary:
        summary.write(f"Commit: `{(os.environ.get('SOURCE_SHA') or os.environ['GITHUB_SHA'])}`\n\n")
        if "version" in result:
            summary.write(f"Channel: {result['channel']}, version `{result['version']}`\n\n")
        summary.write("Planned builds:\n\n")
        for item in result["matrix"]:
            summary.write(f"- {item.get('service', item.get('platform'))}{item['variant']['suffix']}"
                          f"{'' if item.get('build', True) else ' (retag only)'}\n")
        if not result["matrix"]:
            summary.write("No affected deployment targets.\n")
