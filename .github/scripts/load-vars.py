"""Export a committed dotenv file of non-secret settings through GITHUB_ENV.

Lines are KEY=value; blank lines and `#` comments are ignored, a value may be wrapped in single or double quotes and
empty values are skipped (an empty value means unset). Values are not secret, so the loaded keys are printed.
A missing file is not an error: the caller decides whether an environment has one.
"""

import os
import re
import secrets
import sys

path = sys.argv[1]
if not os.path.exists(path):
    print(f"No {path}; nothing to load.")
    raise SystemExit(0)
values = {}
with open(path, encoding="utf-8") as source:
    for number, raw in enumerate(source, 1):
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        match = re.fullmatch(r"(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)", line)
        if not match:
            raise SystemExit(f"::error::{path}:{number} is not KEY=value")
        key, value = match.groups()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "'\"":
            value = value[1:-1]
        values[key] = value
exported = []
with open(os.environ["GITHUB_ENV"], "a", encoding="utf-8") as env:
    for key, value in values.items():
        if not value:
            continue
        delimiter = f"EOF_{secrets.token_hex(16)}"
        env.write(f"{key}<<{delimiter}\n{value}\n{delimiter}\n")
        exported.append(key)
print(f"Loaded {len(exported)} of {len(values)} variables from {path}: {', '.join(exported)}")
