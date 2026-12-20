#!/usr/bin/env bun
/**
 * Runs a command with the development secrets of a workspace, so no plaintext `.env` is required
 * (docs/development/secrets.md). Usage: `bun ../scripts/with-secrets.ts <file.enc.env> -- <command...>`.
 *
 * Each variable resolves independently, first match wins:
 *   1. the SOPS file (empty values are ignored),
 *   2. the machine environment,
 *   3. the local `.env` files, which Bun and Vite load themselves for variables the process does not define.
 * A missing file, a missing `sops` or a failed decryption (no key) only skips step 1, with a warning.
 */
const separator = process.argv.indexOf("--");
const file = process.argv[2];
const command = separator === -1 ? [] : process.argv.slice(separator + 1);

if (!file || command.length === 0) {
	console.error("Usage: bun scripts/with-secrets.ts <file.enc.env> -- <command...>");
	process.exit(2);
}

const env: Record<string, string | undefined> = { ...process.env };
const secrets = await loadSecrets(file);
for (const [key, value] of Object.entries(secrets)) if (value !== "") env[key] = value;

const child = Bun.spawn(command, { env, stderr: "inherit", stdin: "inherit", stdout: "inherit" });
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => child.kill(signal));
process.exit(await child.exited);

async function loadSecrets(path: string): Promise<Record<string, string>> {
	if (!(await Bun.file(path).exists())) return skip(`${path} not found`);
	if (Bun.which("sops") === null) return skip("sops is not installed");
	const result = Bun.spawnSync(
		["sops", "decrypt", "--input-type", "dotenv", "--output-type", "json", path],
		{
			stderr: "pipe",
		},
	);
	if (result.exitCode !== 0)
		return skip(`could not decrypt ${path}: ${result.stderr.toString().trim().split("\n")[0]}`);
	return JSON.parse(result.stdout.toString()) as Record<string, string>;
}

function skip(reason: string): Record<string, string> {
	console.warn(`with-secrets: ${reason}; using the machine environment and local .env`);
	return {};
}
