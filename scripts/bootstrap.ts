#!/usr/bin/env bun
/**
 * One command for the OpenTofu bootstrap (docs/development/cd.md), so nobody retypes the passphrase, the secret wrapper, the AWS
 * credentials export or the directory change. Usage: `bun scripts/bootstrap.ts <command> [tofu args...]`.
 *
 *   init    tofu init
 *   plan    tofu plan
 *   apply   tofu apply: creates everything, including the account-wide OIDC provider and R2 state bucket (first repository)
 *   adopt   tofu apply -var adopt_account=true: imports the account-wide objects that already exist, then applies the rest
 *   <other> passed to tofu untouched (`import`, `state list`, `output`, ...)
 *
 * Needs `TF_SECRET` (state passphrase) in the machine environment or `.env`; `CLOUDFLARE_API_TOKEN` and `GITHUB_TOKEN` come from
 * `infra/cloud/bootstrap.enc.env`, the machine environment or `.env` (scripts/with-secrets.ts). Variables go through OpenTofu's own
 * `TF_VAR_<name>` (e.g. `TF_VAR_cloudflare_account_id`, `TF_VAR_stable_reviewer_ids='[123]'`), which can live in that same SOPS file.
 * AWS credentials: used as they are when `AWS_ACCESS_KEY_ID` is set, otherwise exported from the `tofu` profile (asks the MFA code).
 */
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const [command, ...rest] = process.argv.slice(2);

if (!command || command === "--help" || command === "-h") {
	console.error(
		"Usage: bun scripts/bootstrap.ts <init|plan|apply|adopt|tofu-subcommand...> [tofu args...]",
	);
	process.exit(command ? 0 : 2);
}

const tofuArgs = command === "adopt" ? ["apply", "-var", "adopt_account=true", ...rest] : [command, ...rest];
const env: Record<string, string | undefined> = { ...process.env };

if (!env.AWS_ACCESS_KEY_ID) {
	const profile = env.AWS_BOOTSTRAP_PROFILE ?? "tofu";
	const exported = Bun.spawnSync(
		["aws", "configure", "export-credentials", "--profile", profile, "--format", "env"],
		{
			env: { ...env, AWS_PROFILE: undefined },
			stderr: "inherit",
			stdin: "inherit",
			stdout: "pipe",
		},
	);
	if (exported.exitCode !== 0) {
		console.error(
			`bootstrap: could not export AWS credentials from the "${profile}" profile (aws sso login / MFA?).`,
		);
		process.exit(exported.exitCode ?? 1);
	}
	for (const line of exported.stdout.toString().split("\n")) {
		const match = /^export (\w+)=(.*)$/.exec(line.trim());
		if (match) env[match[1] as string] = match[2];
	}
	env.AWS_PROFILE = undefined;
}

const child = Bun.spawn(
	[
		"bun",
		resolve(root, "scripts/with-secrets.ts"),
		resolve(root, "infra/cloud/bootstrap.enc.env"),
		"--",
		"tofu",
		`-chdir=${resolve(root, "infra/cloud/bootstrap")}`,
		...tofuArgs,
	],
	{ env, stderr: "inherit", stdin: "inherit", stdout: "inherit" },
);
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => child.kill(signal));
process.exit(await child.exited);
