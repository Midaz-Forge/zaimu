#!/usr/bin/env bun
/**
 * Runs a command with the development secrets of a workspace loaded from its SOPS file, so no plaintext `.env` is needed
 * (docs/development/secrets.md). Usage: `bun ../scripts/with-secrets.ts <file.enc.env> -- <command...>`.
 *
 * Falls back to running the command as is (Bun then reads a local `.env`, as before) when the file does not exist yet or
 * `sops` is not installed, so contributors and CI without the key are not blocked.
 */
const separator = process.argv.indexOf("--");
const file = process.argv[2];
const command = separator === -1 ? [] : process.argv.slice(separator + 1);

if (!file || command.length === 0) {
	console.error("Usage: bun scripts/with-secrets.ts <file.enc.env> -- <command...>");
	process.exit(2);
}

const sopsAvailable = Bun.which("sops") !== null;
const fileExists = await Bun.file(file).exists();
const argv = sopsAvailable && fileExists ? ["sops", "exec-env", file, command.map(quote).join(" ")] : command;

if (!fileExists) console.warn(`with-secrets: ${file} not found, using the local .env`);
else if (!sopsAvailable) console.warn("with-secrets: sops not installed, using the local .env");

const child = Bun.spawn(argv, { stderr: "inherit", stdin: "inherit", stdout: "inherit" });
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => child.kill(signal));
process.exit(await child.exited);

function quote(value: string): string {
	return `'${value.replaceAll("'", `'\\''`)}'`;
}
