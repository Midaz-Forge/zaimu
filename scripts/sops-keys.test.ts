import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseRepository } from "./sops-keys";

const script = resolve(import.meta.dir, "sops-keys.ts");
const tools = ["age-keygen", "sops", "git"].every(tool => Bun.which(tool) !== null);

describe("parseRepository", () => {
	test("reads ssh and https remotes", () => {
		expect(parseRepository("git@github.com:acme/widget.git")).toEqual({ name: "widget", owner: "acme" });
		expect(parseRepository("https://github.com/acme/widget")).toEqual({ name: "widget", owner: "acme" });
		expect(parseRepository("nonsense")).toBeUndefined();
	});
});

describe.skipIf(!tools)("sops:keys end to end", () => {
	let dir: string;
	let keys: string;
	let ghDir: string;
	let personal: string;
	const env = () => ({
		...process.env,
		FAKE_GH_DIR: ghDir,
		PATH: `${join(dir, "bin")}:${process.env.PATH}`,
		SOPS_AGE_KEY_FILE: personal,
		SOPS_KEYS_DIR: keys,
	});
	const keys$ = () =>
		Bun.spawnSync(["bun", script], { cwd: dir, env: env(), stderr: "pipe", stdout: "pipe" });
	const sh = (cmd: string[], extra: Record<string, string> = {}) =>
		Bun.spawnSync(cmd, { cwd: dir, env: { ...env(), ...extra }, stderr: "pipe", stdout: "pipe" });
	const canRead = (keyFile: string, file: string) =>
		sh(["sops", "decrypt", file], { SOPS_AGE_KEY_FILE: keyFile }).exitCode === 0;

	beforeAll(() => {
		dir = mkdtempSync(join(tmpdir(), "sops-keys-"));
		keys = join(dir, "keys");
		ghDir = join(dir, "gh");
		personal = join(dir, "personal.txt");
		mkdirSync(ghDir);
		mkdirSync(join(dir, "bin"));
		// A fake `gh`: `secret list` prints the names in $FAKE_GH_DIR/secrets, `secret set` stores stdin per secret name.
		const fake = join(dir, "bin", "gh");
		writeFileSync(
			fake,
			[
				"#!/bin/sh",
				'case "$1 $2" in',
				'  "secret list") cat "$FAKE_GH_DIR/secrets" 2>/dev/null; exit 0 ;;',
				'  "secret set") cat > "$FAKE_GH_DIR/$3.value"; echo "$3" >> "$FAKE_GH_DIR/secrets"; echo "$*" >> "$FAKE_GH_DIR/calls"; exit 0 ;;',
				"esac",
				"exit 1",
			].join("\n"),
		);
		chmodSync(fake, 0o755);

		sh(["age-keygen", "-pq=false", "-o", personal]);
		const me = sh(["age-keygen", "-y", personal]).stdout.toString().trim();
		sh(["git", "init", "-q", "."]);
		sh(["git", "remote", "add", "origin", "git@github.com:acme/widget.git"]);
		writeFileSync(
			join(dir, ".sops.yaml"),
			[
				"creation_rules:",
				"  - path_regex: ^dev\\.enc\\.env$",
				`    age: ${me}`,
				"  - path_regex: ^\\.github/secrets/staging\\.enc\\.yaml$",
				`    age: ${me}`,
				"  - path_regex: ^\\.github/secrets/production\\.enc\\.yaml$",
				`    age: ${me}`,
				"",
			].join("\n"),
		);
		mkdirSync(join(dir, ".github", "secrets"), { recursive: true });
		for (const [name, type] of [
			["dev.enc.env", "dotenv"],
			[".github/secrets/staging.enc.yaml", "yaml"],
			[".github/secrets/production.enc.yaml", "yaml"],
		] as const) {
			const body = type === "dotenv" ? "TOKEN=\n" : 'TOKEN: ""\n';
			const out = Bun.spawnSync(
				[
					"sops",
					"encrypt",
					"--filename-override",
					name,
					"--input-type",
					type,
					"--output-type",
					type,
					"/dev/stdin",
				],
				{ cwd: dir, env: env(), stderr: "pipe", stdin: new Blob([body]), stdout: "pipe" },
			);
			writeFileSync(join(dir, name), out.stdout);
		}
		sh(["git", "add", "-A"]);
	});

	afterAll(() => rmSync(dir, { force: true, recursive: true }));

	test("creates both keys, grants them per channel and stores the secrets", () => {
		const run = keys$();
		expect(run.exitCode).toBe(0);

		const staging = join(keys, "widget-staging.txt");
		const prod = join(keys, "widget-prod.txt");
		expect(statSync(staging).mode & 0o777).toBe(0o600);
		expect(statSync(prod).mode & 0o777).toBe(0o600);

		expect(readFileSync(join(ghDir, "SOPS_AGE_KEY_STAGING.value"), "utf8")).toContain("AGE-SECRET-KEY-");
		expect(readFileSync(join(ghDir, "SOPS_AGE_KEY_PRODUCTION.value"), "utf8")).toContain(
			"AGE-SECRET-KEY-",
		);
		expect(run.stdout.toString() + run.stderr.toString()).not.toContain("AGE-SECRET-KEY-");

		expect(canRead(staging, ".github/secrets/staging.enc.yaml")).toBe(true);
		expect(canRead(staging, ".github/secrets/production.enc.yaml")).toBe(false);
		expect(canRead(prod, ".github/secrets/production.enc.yaml")).toBe(true);
		expect(canRead(prod, ".github/secrets/staging.enc.yaml")).toBe(false);
		expect(canRead(staging, "dev.enc.env")).toBe(false);
		expect(canRead(personal, "dev.enc.env")).toBe(true);
	});

	test("does nothing when everything exists", () => {
		const before = readFileSync(join(ghDir, "calls"), "utf8");
		const run = keys$();
		expect(run.exitCode).toBe(0);
		expect(run.stdout.toString()).toContain("ok");
		expect(readFileSync(join(ghDir, "calls"), "utf8")).toBe(before);
	});

	test("never rotates silently when the secret exists but the key file is gone", () => {
		rmSync(join(keys, "widget-staging.txt"));
		const run = keys$();
		expect(run.exitCode).toBe(0);
		expect(run.stderr.toString()).toContain("has no");
		expect(existsSync(join(keys, "widget-staging.txt"))).toBe(false);
	});
});
