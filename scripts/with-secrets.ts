#!/usr/bin/env bun
/**
 * Zaimu wrapper over `sops-run` (docs/development/secrets.md) for the OpenTofu bootstrap, which needs one derived variable.
 * Usage: `bun scripts/with-secrets.ts <file.enc.env> -- <command...>`; it takes the options of `sops-run --help`.
 *
 * Variables resolve exactly like `sops-run` (SOPS file, then machine environment, then `.env`). On top of that,
 * `TF_SECRET` (from any of those sources, `bootstrap.enc.env` included) is expanded into the `TF_ENCRYPTION` key provider that the
 * OpenTofu bootstrap modules expect, unless `TF_ENCRYPTION` is already set.
 */
import { parseCliArguments, resolveEnv, run, USAGE, UsageError } from "sops-run";

let args: ReturnType<typeof parseCliArguments>;
try {
	args = parseCliArguments(process.argv.slice(2));
} catch (error) {
	if (!(error instanceof UsageError)) throw error;
	console.error(`with-secrets: ${error.message}\n\n${USAGE}`);
	process.exit(2);
}

const env = resolveEnv({
	dotenv: args.dotenv,
	files: args.files,
	format: args.format,
	local: args.local,
	order: args.order,
});

const passphrase = env.TF_SECRET;
if (passphrase && !env.TF_ENCRYPTION) {
	// JSON.stringify escapes quotes and backslashes; `$${` and `%%{` stop HCL from treating them as templates.
	const hcl = JSON.stringify(passphrase)
		.replaceAll("${", () => "$${")
		.replaceAll("%{", () => "%%{");
	env.TF_ENCRYPTION = `key_provider "pbkdf2" "main" { passphrase = ${hcl} }`;
}

process.exit(await run(args.command, env));
