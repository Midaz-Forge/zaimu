"""Generate release notes from commits since the last nightly or stable release using OmniRoute."""
import json
import os
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path

MAX_COMMITS = 100
MAX_LOG_CHARS = 24_000
REQUEST_TIMEOUT_SECONDS = 60

SYSTEM_PROMPT = """You write concise GitHub release notes from a git commit log.

Rules:
- Summarize the changes since the previous release in clear, brief bullet points.
- Group bullets under short markdown headings (`### Features`, `### Fixes`, `### Improvements`, `### Other`) and only include headings that have items.
- Merge related commits into a single bullet when they belong to the same change.
- Skip noise such as version bumps, lockfile-only updates, or trivial formatting unless they have user-visible impact.
- Only describe changes supported by the commit log; never invent features or fixes.
- Return only the markdown body (no release title, no preamble, no surrounding code fences).
"""


def run_git(*args: str, cwd: str | None = None) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["git", *args],
        cwd=cwd,
        check=False,
        capture_output=True,
        text=True,
    )


def resolve_commit(ref: str, cwd: str | None = None) -> str | None:
    result = run_git("rev-parse", "--verify", "--quiet", f"{ref}^{{commit}}", cwd=cwd)
    return result.stdout.strip() if result.returncode == 0 and result.stdout.strip() else None


def find_previous_ref(channel: str, source_sha: str, cwd: str | None = None) -> tuple[str | None, str | None]:
    """Return (commit_sha, display_label) for the previous release of the given channel."""
    current = resolve_commit(source_sha, cwd=cwd) or source_sha
    if channel == "nightly":
        nightly_sha = resolve_commit("refs/tags/nightly", cwd=cwd)
        if nightly_sha:
            return nightly_sha, "nightly"

    parent = resolve_commit(f"{current}^", cwd=cwd)
    if not parent:
        return None, None
    described = run_git(
        "describe",
        "--tags",
        "--abbrev=0",
        "--match",
        "v[0-9]*.[0-9]*.[0-9]*",
        parent,
        cwd=cwd,
    )
    if described.returncode == 0 and described.stdout.strip():
        tag = described.stdout.strip()
        tag_sha = resolve_commit(tag, cwd=cwd)
        if tag_sha:
            return tag_sha, tag
    return None, None


def collect_commits(channel: str, source_sha: str, cwd: str | None = None) -> tuple[str, str | None]:
    """Collect a bounded git log since the previous release. Returns (log_text, previous_label)."""
    current = resolve_commit(source_sha, cwd=cwd) or source_sha
    prev_sha, prev_label = find_previous_ref(channel, current, cwd=cwd)
    if prev_sha == current:
        return "", prev_label

    rev_range = f"{prev_sha}..{current}" if prev_sha else current
    args = [
        "log",
        "--no-merges",
        f"-n{MAX_COMMITS}",
        "--stat=100,80,10",
        "--format=---%ncommit %h%n%s%n%b",
        rev_range,
    ]
    result = run_git(*args, cwd=cwd)
    if result.returncode != 0:
        return "", prev_label

    log_text = result.stdout.strip()
    if len(log_text) > MAX_LOG_CHARS:
        log_text = log_text[:MAX_LOG_CHARS].rstrip() + "\n\n[truncated]"
    return log_text, prev_label


def call_ai(
    *,
    base_url: str,
    api_key: str,
    model: str,
    channel: str,
    version: str,
    previous_label: str | None,
    commit_log: str,
) -> str:
    since = f"since `{previous_label}`" if previous_label else "for this release"
    user_prompt = (
        f"Channel: {channel}\n"
        f"Version: {version}\n"
        f"Write release notes summarizing the changes {since} based on these commits:\n\n"
        f"{commit_log}"
    )
    payload = json.dumps(
        {
            "model": model,
            "max_tokens": 2048,
            "system": SYSTEM_PROMPT,
            "messages": [{"role": "user", "content": user_prompt}],
        }
    ).encode("utf-8")

    endpoint = f"{base_url.rstrip('/')}/v1/messages"
    request = urllib.request.Request(
        endpoint,
        data=payload,
        method="POST",
        headers={
            "Authorization": f"Bearer {api_key}",
            "x-api-key": api_key,
            "anthropic-version": "2023-06-01",
            "content-type": "application/json",
        },
    )
    with urllib.request.urlopen(request, timeout=REQUEST_TIMEOUT_SECONDS) as response:
        data = json.loads(response.read().decode("utf-8"))

    parts = [block.get("text", "") for block in data.get("content", []) if block.get("type") == "text"]
    return "\n".join(part.strip() for part in parts if part.strip()).strip()


def main() -> int:
    channel = os.environ.get("CHANNEL", "nightly")
    source_sha = os.environ.get("SOURCE_SHA") or os.environ.get("GITHUB_SHA") or "HEAD"
    version = os.environ.get("VERSION") or os.environ.get("RELEASE_TAG") or source_sha[:7]
    output_file = os.environ.get("OUTPUT_FILE", "")
    base_url = os.environ.get("OMNIROUTE_URL", "").strip()
    api_key = os.environ.get("OMNIROUTE_API_KEY", "").strip()
    model = os.environ.get("AI_MODEL", "").strip()

    if not base_url or not api_key or not model:
        print("::warning::Skipping AI release notes: OMNIROUTE_URL, OMNIROUTE_API_KEY or AI_MODEL is unset.")
        return 0

    commit_log, prev_label = collect_commits(channel, source_sha)
    if not commit_log:
        print("No new commits found since the previous release; skipping AI release notes.")
        return 0

    try:
        notes = call_ai(
            base_url=base_url,
            api_key=api_key,
            model=model,
            channel=channel,
            version=version,
            previous_label=prev_label,
            commit_log=commit_log,
        )
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, KeyError, OSError) as exc:
        print(f"::warning::Failed to generate AI release notes: {exc}")
        return 0

    if not notes:
        print("::warning::AI returned empty release notes; falling back to default notes.")
        return 0

    if output_file:
        path = Path(output_file)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(notes + "\n", encoding="utf-8")
    else:
        print(notes)
    return 0


if __name__ == "__main__":
    sys.exit(main())
