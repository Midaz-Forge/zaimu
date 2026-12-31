"""Generate release notes from commits since the last nightly (`r<rev>`) or stable (`vX.Y.Z`) release using OmniRoute."""
import http.client
import json
import os
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path

DETAILED_COMMIT_LIMIT = 100
MAX_LOG_CHARS = 32_000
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


def describe_previous_tag(parent: str, pattern: str, cwd: str | None = None) -> tuple[str | None, str | None]:
    described = run_git("describe", "--tags", "--abbrev=0", "--match", pattern, parent, cwd=cwd)
    if described.returncode == 0 and described.stdout.strip():
        tag = described.stdout.strip()
        tag_sha = resolve_commit(tag, cwd=cwd)
        if tag_sha:
            return tag_sha, tag
    return None, None


def find_previous_ref(channel: str, source_sha: str, cwd: str | None = None) -> tuple[str | None, str | None]:
    """Return (commit_sha, display_label) for the previous release of the given channel."""
    current = resolve_commit(source_sha, cwd=cwd) or source_sha
    parent = resolve_commit(f"{current}^", cwd=cwd)
    if not parent:
        return None, None

    if channel == "nightly":
        rev_sha, rev_tag = describe_previous_tag(parent, "r[0-9]*", cwd=cwd)
        if rev_sha:
            return rev_sha, rev_tag

    return describe_previous_tag(parent, "v[0-9]*.[0-9]*.[0-9]*", cwd=cwd)


def chunk_lines(text: str, max_chars: int) -> list[str]:
    if len(text) <= max_chars:
        return [text]
    chunks: list[str] = []
    current: list[str] = []
    size = 0
    for line in text.splitlines():
        line_len = len(line) + 1
        if current and size + line_len > max_chars:
            chunks.append("\n".join(current))
            current = [line]
            size = line_len
        else:
            current.append(line)
            size += line_len
    if current:
        chunks.append("\n".join(current))
    return chunks


def collect_commit_chunks(channel: str, source_sha: str, cwd: str | None = None) -> tuple[list[str], str | None]:
    """Collect commit log chunks since the previous release. Uses compact oneline + chunking for large ranges."""
    current = resolve_commit(source_sha, cwd=cwd) or source_sha
    prev_sha, prev_label = find_previous_ref(channel, current, cwd=cwd)
    if prev_sha == current:
        return [], prev_label

    rev_range = f"{prev_sha}..{current}" if prev_sha else current
    count_res = run_git("rev-list", "--no-merges", "--count", rev_range, cwd=cwd)
    commit_count = int(count_res.stdout.strip()) if count_res.returncode == 0 and count_res.stdout.strip().isdigit() else 0
    if commit_count == 0:
        return [], prev_label

    if commit_count <= DETAILED_COMMIT_LIMIT:
        detailed = run_git(
            "log",
            "--no-merges",
            "--stat=100,80,10",
            "--format=---%ncommit %h%n%s%n%b",
            rev_range,
            cwd=cwd,
        )
        text = detailed.stdout.strip()
        if detailed.returncode == 0 and text and len(text) <= MAX_LOG_CHARS:
            return [text], prev_label

    compact = run_git("log", "--no-merges", "--format=%h %s", rev_range, cwd=cwd)
    text = compact.stdout.strip()
    if compact.returncode != 0 or not text:
        return [], prev_label
    return chunk_lines(text, MAX_LOG_CHARS), prev_label


def call_messages(*, base_url: str, api_key: str, model: str, user_prompt: str) -> str:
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
            "User-Agent": "zaimu-release-notes/1.0",
        },
    )
    with urllib.request.urlopen(request, timeout=REQUEST_TIMEOUT_SECONDS) as response:
        data = json.loads(response.read().decode("utf-8"))

    parts = [block.get("text", "") for block in data.get("content", []) if block.get("type") == "text"]
    return "\n".join(part.strip() for part in parts if part.strip()).strip()


def generate_notes(
    *,
    base_url: str,
    api_key: str,
    model: str,
    channel: str,
    version: str,
    previous_label: str | None,
    chunks: list[str],
) -> str:
    since = f"since `{previous_label}`" if previous_label else "for this release"
    if len(chunks) == 1:
        prompt = (
            f"Channel: {channel}\n"
            f"Version: {version}\n"
            f"Write release notes summarizing the changes {since} based on these commits:\n\n"
            f"{chunks[0]}"
        )
        return call_messages(base_url=base_url, api_key=api_key, model=model, user_prompt=prompt)

    partials = []
    for index, chunk in enumerate(chunks, start=1):
        prompt = (
            f"Channel: {channel}\n"
            f"Version: {version}\n"
            f"This is part {index} of {len(chunks)} of the commits {since}. "
            f"Summarize the notable changes in this batch as brief grouped bullet points:\n\n"
            f"{chunk}"
        )
        partial = call_messages(base_url=base_url, api_key=api_key, model=model, user_prompt=prompt)
        if partial:
            partials.append(partial)

    if not partials:
        return ""
    if len(partials) == 1:
        return partials[0]

    joined = "\n\n".join(f"Part {i}:\n{text}" for i, text in enumerate(partials, start=1))
    consolidate_prompt = (
        f"Channel: {channel}\n"
        f"Version: {version}\n"
        f"Merge and deduplicate these partial summaries of changes {since} into one cohesive, concise release notes body:\n\n"
        f"{joined}"
    )
    return call_messages(base_url=base_url, api_key=api_key, model=model, user_prompt=consolidate_prompt)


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

    chunks, prev_label = collect_commit_chunks(channel, source_sha)
    if not chunks:
        print("No new commits found since the previous release; skipping AI release notes.")
        return 0

    try:
        notes = generate_notes(
            base_url=base_url,
            api_key=api_key,
            model=model,
            channel=channel,
            version=version,
            previous_label=prev_label,
            chunks=chunks,
        )
    except urllib.error.HTTPError as exc:
        body = ""
        try:
            body = exc.read().decode("utf-8", errors="replace").strip()
        except (OSError, http.client.HTTPException):
            pass  # The connection broke before the whole body arrived.
        detail = f" — {body[:500]}" if body else ""
        print(f"::warning::Failed to generate AI release notes: {exc}{detail}")
        return 0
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
