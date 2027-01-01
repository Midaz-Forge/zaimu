#!/usr/bin/env bun
/**
 * Migrates existing plaintext `.env` files into the SOPS-encrypted per-person files (docs/development/secrets.md), unquoting
 * values first so Bun and Vite see the same values and SOPS keeps no quotes:
 *
 *   bun run sops:migrate-env [--force] [--shared] [package...]
 *
 * Without `--shared` each `<package>/.env` becomes `<package>/local.enc.env` (per-person variables, untracked); with
 * `--shared` it becomes `<package>/dev.enc.env` (team-shared development values, tracked). Packages default to the ones that
 * have a `.env` file (`backend`, `frontend`, `packages/sql`). The encrypted output replaces the target file and the plaintext
 * `.env` is shredded afterwards; an existing target is left alone unless `--force` is passed. Values are piped to `sops` from
 * memory and never printed.
 */
import { chmodSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { unquoteDotenv } from "./dotenv-unquote";

const root = resolve(import.meta.dir, "..");
const PACKAGES = ["backend", "frontend", "packages/sql"];

export interface Options {
	force: boolean;
	packages: string[];
	shared: boolean;
}

export function parseOptions(args: string[]): Options {
	const options: Options = { force: false, packages: [], shared: false };
	for (const arg of args) {
		if (arg === "--force") options.force = true;
		else if (arg === "--shared") options.shared = true;
		else if (arg.startsWith("-")) throw new Error(`unknown option ${arg}`);
		else options.packages.push(arg);
	}
	return options;
}

/** Number of `KEY=` lines in a dotenv text, without exposing values. */
export const keyCount = (text: string) =>
	text.split("\n").filter(line => /^\s*[A-Za-z_]\w*\s*=/.test(line)).length;

/** Encrypts an unquoted dotenv text for `target`, keeping the ciphertext in memory. */
export function encryptDotenv(text: string, target: string) {
	const result = Bun.spawnSync(
		[
			"sops",
			"encrypt",
			"--filename-override",
			target,
			"--input-type",
			"dotenv",
			"--output-type",
			"dotenv",
			"/dev/stdin",
		],
		{ cwd: root, stderr: "pipe", stdin: Buffer.from(text), stdout: "pipe" },
	);
	if (result.exitCode !== 0) {
		throw new Error(
			`sops encrypt failed for ${target}: ${result.stderr.toString().trim().split("\n")[0]}`,
		);
	}
	return result.stdout.toString();
}

function shred(path: string): void {
	if (Bun.which("shred") !== null) {
		const result = Bun.spawnSync(["shred", "-u", path], { stderr: "pipe", stdout: "pipe" });
		if (result.exitCode === 0) return;
	}
	rmSync(path, { force: true });
}

function main(): boolean {
	const options = parseOptions(process.argv.slice(2));
	const packages = options.packages.length > 0 ? options.packages : PACKAGES;
	const hasSops = Bun.which("sops") !== null;
	if (!hasSops) {
		console.error("sops:migrate-env: `sops` is not installed");
		return false;
	}
	let changed = 0;
	let failed = false;
	for (const pkg of packages) {
		const source = resolve(root, pkg, ".env");
		const targetName = options.shared ? "dev.enc.env" : "local.enc.env";
		const targetRelative = `${pkg}/${targetName}`;
		const target = resolve(root, targetRelative);
		if (!existsSync(source)) {
			console.log(`${pkg}: no .env, skipped.`);
			continue;
		}
		if (existsSync(target) && !options.force) {
			console.error(`${pkg}: ${targetRelative} already exists (pass --force to replace it), skipped.`);
			failed = true;
			continue;
		}
		let plaintext: string;
		try {
			plaintext = unquoteDotenv(readFileSync(source, "utf8"));
		} catch (error) {
			console.error(`${pkg}: ${error instanceof Error ? error.message : error}`);
			failed = true;
			continue;
		}
		let ciphertext: string;
		try {
			ciphertext = encryptDotenv(plaintext, targetRelative);
		} catch (error) {
			console.error(error instanceof Error ? error.message : String(error));
			failed = true;
			continue;
		}
		const temporary = resolve(dirname(target), `.${targetName}.tmp`);
		writeFileSync(temporary, ciphertext, { mode: 0o600 });
		chmodSync(temporary, 0o600);
		renameSync(temporary, target);
		shred(source);
		console.log(`${pkg}: ${targetRelative} (${keyCount(plaintext)} keys); .env removed.`);
		changed++;
	}
	if (changed === 0 && !failed) console.log("Nothing to migrate.");
	return !failed;
}

if (import.meta.main) process.exit(main() ? 0 : 1);
