#!/usr/bin/env bun
/**
 * Creates the per-project age keys of the two SOPS channels when they do not exist yet, so nobody generates, registers or
 * distributes them by hand. Run by `bun run infra:bootstrap apply|adopt` (skip with `--no-keys`) and on its own:
 *
 *   bun run sops:keys
 *
 * For each channel (staging -> GitHub secret SOPS_AGE_KEY_BETA, prod -> SOPS_AGE_KEY_STABLE) that has rules in `.sops.yaml`:
 *   - key file and GitHub secret both exist: nothing to do;
 *   - neither exists: generate `<keys dir>/<repo>-<channel>.txt` (`age-keygen -pq=false`, mode 600), grant its public key on the
 *     channel's SOPS files with `sops:add` (re-keying them; you must be a current recipient), then store the private key as the
 *     GitHub secret (`gh secret set`, from stdin);
 *   - the secret exists but this machine has no key file: do NOT generate (that would silently rotate the key); say how to restore
 *     it or rotate on purpose;
 *   - the key file exists but the secret does not: grant (a no-op when already granted) and set the secret.
 *
 * The private keys never enter OpenTofu or its state and are never printed. Needs `age-keygen`, `sops` and an authenticated `gh`
 * (`GITHUB_TOKEN`/`GH_TOKEN` works). `SOPS_KEYS_DIR` overrides the keys directory (default `~/.config/sops/age`) and
 * `GITHUB_REPOSITORY=owner/name` the repository (default: parsed from the `origin` remote).
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { listRules } from "./sops-add";

export interface Channel {
	env: "prod" | "staging";
	secret: string;
	selectors: string[];
}

// Selectors are substrings of `.sops.yaml` rule paths; the ones no rule matches are ignored for projects that lack those files.
export const CHANNELS: Channel[] = [
	{ env: "staging", secret: "SOPS_AGE_KEY_BETA", selectors: ["beta", "staging"] },
	{ env: "prod", secret: "SOPS_AGE_KEY_STABLE", selectors: ["stable", "prod"] },
];

export function parseRepository(remote: string) {
	const match = /[:/]([^/:]+)\/([^/]+?)(?:\.git)?\/?$/.exec(remote.trim());
	return match ? { name: match[2] as string, owner: match[1] as string } : undefined;
}

function run(command: string[], options: { cwd?: string; stdin?: Blob } = {}) {
	return Bun.spawnSync(command, {
		cwd: options.cwd,
		env: { ...process.env, GH_TOKEN: process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN },
		stderr: "pipe",
		stdin: options.stdin,
		stdout: "pipe",
	});
}

function main() {
	const root = run(["git", "rev-parse", "--show-toplevel"]).stdout.toString().trim();
	const configPath = resolve(root, ".sops.yaml");
	if (!existsSync(configPath)) {
		console.log("sops:keys: no .sops.yaml; nothing to do.");
		return 0;
	}
	for (const tool of ["age-keygen", "sops", "gh"]) {
		if (Bun.which(tool) === null) {
			console.error(`sops:keys: \`${tool}\` is not installed; skipped.`);
			return 1;
		}
	}

	const repository = process.env.GITHUB_REPOSITORY
		? parseRepository(process.env.GITHUB_REPOSITORY)
		: parseRepository(run(["git", "remote", "get-url", "origin"], { cwd: root }).stdout.toString());
	if (!repository) {
		console.error("sops:keys: cannot tell the GitHub repository (set GITHUB_REPOSITORY=owner/name).");
		return 1;
	}
	const slug = `${repository.owner}/${repository.name}`;
	const keysDir = process.env.SOPS_KEYS_DIR ?? join(homedir(), ".config", "sops", "age");

	const listed = run(["gh", "secret", "list", "--repo", slug, "--json", "name", "--jq", ".[].name"]);
	if (listed.exitCode !== 0) {
		console.error(
			`sops:keys: cannot list the secrets of ${slug}: ${listed.stderr.toString().trim().split("\n")[0]}`,
		);
		return 1;
	}
	const secrets = new Set(listed.stdout.toString().split("\n").filter(Boolean));
	const rules = listRules(readFileSync(configPath, "utf8"));

	let failed = false;
	for (const channel of CHANNELS) {
		const selectors = channel.selectors.filter(selector =>
			rules.some(rule => rule.display.includes(selector)),
		);
		if (selectors.length === 0) {
			console.log(`${channel.env}: no SOPS rule for this channel; skipped.`);
			continue;
		}
		const keyFile = join(keysDir, `${repository.name}-${channel.env}.txt`);
		const hasFile = existsSync(keyFile);
		const hasSecret = secrets.has(channel.secret);

		if (hasFile && hasSecret) {
			console.log(`${channel.env}: ok (${keyFile}, secret ${channel.secret}).`);
			continue;
		}
		if (!hasFile && hasSecret) {
			console.warn(
				`${channel.env}: GitHub already has ${channel.secret} but this machine has no ${keyFile}. Restore the file from your password manager, or rotate on purpose: delete the secret in GitHub and run this again.`,
			);
			continue;
		}

		let generated = false;
		if (!hasFile) {
			mkdirSync(keysDir, { mode: 0o700, recursive: true });
			const made = run(["age-keygen", "-pq=false", "-o", keyFile]);
			if (made.exitCode !== 0) {
				console.error(
					`${channel.env}: age-keygen failed: ${made.stderr.toString().trim().split("\n")[0]}`,
				);
				failed = true;
				continue;
			}
			chmodSync(keyFile, 0o600);
			generated = true;
		}

		const publicKey = run(["age-keygen", "-y", keyFile]).stdout.toString().trim();
		const granted = run(
			["bun", resolve(import.meta.dir, "sops-add.ts"), publicKey, "--to", selectors.join(","), "--yes"],
			{ cwd: root },
		);
		process.stdout.write(granted.stdout);
		if (granted.exitCode !== 0) {
			process.stderr.write(granted.stderr);
			console.error(
				`${channel.env}: could not grant the new key on the SOPS files (are you a current recipient?).`,
			);
			if (generated) rmSync(keyFile); // never used anywhere, so a rerun may generate a fresh one
			failed = true;
			continue;
		}

		const stored = run(["gh", "secret", "set", channel.secret, "--repo", slug], {
			stdin: Bun.file(keyFile),
		});
		if (stored.exitCode !== 0) {
			console.error(
				`${channel.env}: gh secret set failed: ${stored.stderr.toString().trim().split("\n")[0]}`,
			);
			failed = true;
			continue;
		}
		console.log(
			`${channel.env}: ${generated ? "created" : "registered"} ${keyFile}, secret ${channel.secret} set on ${slug}.`,
		);
	}
	return failed ? 1 : 0;
}

if (import.meta.main) process.exit(main());
