import { expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const scripts = import.meta.dir;

function sandbox() {
	const root = mkdtempSync(join(tmpdir(), "deploy-scripts-"));
	const bin = join(root, "bin");
	const capture = join(root, "capture");
	const runtime = join(root, "runtime");
	mkdirSync(bin);
	mkdirSync(capture);
	mkdirSync(runtime);
	return { bin, capture, root, runtime };
}

function tool(directory: string, name: string, body: string) {
	const file = join(directory, name);
	writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
	chmodSync(file, 0o755);
}

const environment = (bin: string, extra: Record<string, string>) => ({
	PATH: `${bin}:/usr/bin:/bin`,
	...extra,
});

test("deploy:compose decrypts to a temporary override, runs compose and cleans up", () => {
	const { root, bin, capture, runtime } = sandbox();
	try {
		tool(
			bin,
			"sops",
			`cat <<'JSON'
{"spec":{"secretTemplates":[{"stringData":{"SECRET_VALUE":"value$1\\nline2","EMPTY":""}}]}}
JSON`,
		);
		tool(
			bin,
			"docker",
			`override=""
previous=""
for arg in "$@"; do
  if [ "$previous" = "-f" ]; then override="$arg"; fi
  previous="$arg"
done
echo "$@" >> "$CAPTURE/docker.log"
if [ -n "$override" ]; then
  cp "$override" "$CAPTURE/override.json"
  stat -c %a "$override" > "$CAPTURE/mode.txt"
fi`,
		);

		const result = Bun.spawnSync(
			[process.execPath, join(scripts, "deploy-compose.ts"), "--env", "prod"],
			{
				env: environment(bin, { CAPTURE: capture, XDG_RUNTIME_DIR: runtime }),
				stderr: "pipe",
				stdout: "pipe",
			},
		);
		expect(result.stderr.toString()).toBe("");
		expect(result.exitCode).toBe(0);

		const override = JSON.parse(readFileSync(join(capture, "override.json"), "utf8"));
		for (const service of ["migrate", "backend", "frontend", "worker"]) {
			expect(override.services[service].environment.SECRET_VALUE).toBe("value$$1\nline2");
			expect(override.services[service].environment.EMPTY).toBe("");
		}
		expect(readFileSync(join(capture, "mode.txt"), "utf8").trim()).toBe("600");
		const log = readFileSync(join(capture, "docker.log"), "utf8");
		expect(log).toContain(" pull\n");
		expect(log).toContain(" up -d\n");
		expect(readdirSync(runtime)).toEqual([]);
	} finally {
		rmSync(root, { force: true, recursive: true });
	}
});

test("deploy:kubernetes applies the encrypted secret and the environment overlay", () => {
	const { root, bin, capture } = sandbox();
	try {
		tool(
			bin,
			"kubectl",
			`echo "$@" >> "$CAPTURE/kubectl.log"
if [ "$1" = "create" ]; then
  printf 'apiVersion: v1\\nkind: Namespace\\n'
  exit 0
fi
if [ "$1" = "apply" ] && [ "$3" = "-" ]; then cat >/dev/null; fi`,
		);

		const result = Bun.spawnSync(
			[process.execPath, join(scripts, "deploy-kubernetes.ts"), "--env", "staging"],
			{ env: environment(bin, { CAPTURE: capture }), stderr: "pipe", stdout: "pipe" },
		);
		expect(result.stderr.toString()).toBe("");
		expect(result.exitCode).toBe(0);
		const log = readFileSync(join(capture, "kubectl.log"), "utf8").split("\n");
		expect(log[0]).toBe("create namespace zaimu-staging --dry-run=client -o yaml");
		expect(log[1]).toBe("apply -f -");
		expect(log[2]).toMatch(/^apply -f .*infra\/secrets\/staging\.enc\.yaml$/);
		expect(log[3]).toMatch(/^apply -k .*infra\/kubernetes\/overlays\/staging$/);
	} finally {
		rmSync(root, { force: true, recursive: true });
	}
});
