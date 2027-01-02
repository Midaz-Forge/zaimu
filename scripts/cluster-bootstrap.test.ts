import { expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applicationName, keyFiles, repositoryName, sopsSecretName } from "./cluster-bootstrap";

const scripts = import.meta.dir;
const root = join(scripts, "..");

function tool(directory: string, name: string, body: string) {
	const file = join(directory, name);
	writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
	chmodSync(file, 0o755);
}

test("reads names from the repository manifests", () => {
	expect(repositoryName("git@github.com:hyoretsu/ts-monorepo.git", "x")).toBe("ts-monorepo");
	expect(repositoryName("https://github.com/hyoretsu/ts-monorepo", "x")).toBe("ts-monorepo");
	expect(repositoryName("", "fallback")).toBe("fallback");
	expect(sopsSecretName(readFileSync(join(root, "infra/secrets/staging.enc.yaml"), "utf8"))).toBe(
		"zaimu-env",
	);
	expect(applicationName(readFileSync(join(root, "infra/kubernetes/argocd/staging.yaml"), "utf8"))).toBe(
		"zaimu-staging",
	);
});

test("keyFiles lists only the channels whose key file exists", () => {
	const directory = mkdtempSync(join(tmpdir(), "cluster-keys-"));
	try {
		writeFileSync(join(directory, "app-staging.txt"), "AGE-SECRET-KEY-STAGING\n");
		expect(keyFiles(directory, "app")).toEqual([
			{ env: "staging", file: join(directory, "app-staging.txt") },
		]);
	} finally {
		rmSync(directory, { force: true, recursive: true });
	}
});

test("keys pipes the age keys to sops-age-keys without printing them", () => {
	const sandbox = mkdtempSync(join(tmpdir(), "cluster-keys-"));
	try {
		const bin = join(sandbox, "bin");
		const capture = join(sandbox, "capture");
		const keys = join(sandbox, "keys");
		mkdirSync(bin);
		mkdirSync(capture);
		mkdirSync(keys);
		writeFileSync(join(keys, "demo-staging.txt"), "AGE-SECRET-KEY-STAGING\n");
		writeFileSync(join(keys, "demo-prod.txt"), "AGE-SECRET-KEY-PROD\n");
		tool(
			bin,
			"kubectl",
			`printf '%s\\n' "$*" >> "$CAPTURE/kubectl.log"
case "$*" in
  *"create namespace"*) printf 'apiVersion: v1\\nkind: Namespace\\n' ;;
  *"create secret"*) cat > "$CAPTURE/keys.txt"; printf 'apiVersion: v1\\nkind: Secret\\n' ;;
  *"apply -f -"*) cat > "$CAPTURE/applied-$RANDOM.txt" ;;
esac`,
		);
		const result = Bun.spawnSync([process.execPath, join(scripts, "cluster-bootstrap.ts"), "keys"], {
			env: {
				CAPTURE: capture,
				GITHUB_REPOSITORY: "hyoretsu/demo",
				PATH: `${bin}:/usr/bin:/bin`,
				SOPS_KEYS_DIR: keys,
			},
			stderr: "pipe",
			stdout: "pipe",
		});
		expect(result.exitCode).toBe(0);
		expect(result.stderr.toString()).toBe("");
		expect(result.stdout.toString()).not.toContain("AGE-SECRET-KEY");
		expect(readFileSync(join(capture, "keys.txt"), "utf8")).toBe(
			"AGE-SECRET-KEY-STAGING\nAGE-SECRET-KEY-PROD\n",
		);
		const log = readFileSync(join(capture, "kubectl.log"), "utf8");
		expect(log).toContain("create namespace sops-operator --dry-run=client -o yaml");
		expect(log).toContain(
			"-n sops-operator create secret generic sops-age-keys --from-file=keys.txt=/dev/stdin",
		);
	} finally {
		rmSync(sandbox, { force: true, recursive: true });
	}
});

test("manifests applies the AppProject, the operator and the environment Applications", () => {
	const sandbox = mkdtempSync(join(tmpdir(), "cluster-manifests-"));
	try {
		const bin = join(sandbox, "bin");
		const capture = join(sandbox, "capture");
		mkdirSync(bin);
		mkdirSync(capture);
		tool(bin, "kubectl", `printf '%s\\n' "$*" >> "$CAPTURE/kubectl.log"`);
		const result = Bun.spawnSync([process.execPath, join(scripts, "cluster-bootstrap.ts"), "manifests"], {
			env: { CAPTURE: capture, PATH: `${bin}:/usr/bin:/bin` },
			stderr: "pipe",
			stdout: "pipe",
		});
		expect(result.exitCode).toBe(0);
		const log = readFileSync(join(capture, "kubectl.log"), "utf8");
		expect(log).toContain("infra/kubernetes/argocd/project.yaml");
		expect(log).toContain("infra/kubernetes/argocd/sops-operator.yaml");
		expect(log).toContain("infra/kubernetes/argocd/staging.yaml");
		expect(log).toContain("infra/kubernetes/argocd/prod.yaml");
	} finally {
		rmSync(sandbox, { force: true, recursive: true });
	}
});

test("first-sync syncs only the environment SopsSecret", () => {
	const sandbox = mkdtempSync(join(tmpdir(), "cluster-sync-"));
	try {
		const bin = join(sandbox, "bin");
		const capture = join(sandbox, "capture");
		mkdirSync(bin);
		mkdirSync(capture);
		tool(bin, "argocd", `printf '%s\\n' "$*" >> "$CAPTURE/argocd.log"`);
		const result = Bun.spawnSync(
			[process.execPath, join(scripts, "cluster-bootstrap.ts"), "first-sync", "staging"],
			{ env: { CAPTURE: capture, PATH: `${bin}:/usr/bin:/bin` }, stderr: "pipe", stdout: "pipe" },
		);
		expect(result.exitCode).toBe(0);
		expect(readFileSync(join(capture, "argocd.log"), "utf8").trim()).toBe(
			"app sync zaimu-staging --resource isindir.github.com:SopsSecret:zaimu-env",
		);
	} finally {
		rmSync(sandbox, { force: true, recursive: true });
	}
});
