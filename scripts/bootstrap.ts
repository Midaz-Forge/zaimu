#!/usr/bin/env bun
/**
 * One command for the OpenTofu bootstrap (docs/development/cd.md), so nobody retypes the passphrase, the secret wrapper, the AWS
 * credentials export or the directory change. Usage: `bun scripts/bootstrap.ts <command> [tofu args...]`.
 *
 *   init    tofu init
 *   plan    tofu plan
 *   apply   tofu apply: creates everything, including the account-wide OIDC provider and R2 state bucket (first repository)
 *   adopt   tofu apply -var adopt_account=true: imports the account-wide objects that already exist, then applies the rest
 *   keys    only the SOPS key step below
 *   apps    create the GitHub Apps the workflows use, confirming each in the browser (scripts/github-apps.ts); then run `apply`
 *   <other> passed to tofu untouched (`import`, `state list`, `output`, ...)
 *
 * `plan`, `apply`, `adopt`, `destroy`, `import` and `refresh` run `tofu init` first, so providers added by a change (or still
 * needed by resources left in the state) are installed without a separate step.
 *
 * `apply` and `adopt` first run scripts/sops-keys.ts: when the per-project age keys of the staging and prod SOPS channels do not
 * exist yet it creates them, grants them on the SOPS files and stores them as the GitHub secrets SOPS_AGE_KEY_STAGING/PRODUCTION
 * (nothing is generated when they exist; pass `--no-keys` to skip the step). The private keys never enter the OpenTofu state.
 *
 * `apply` and `adopt` then create any GitHub App whose id/private key is not yet stored in
 * `infra/cloud/bootstrap.enc.env` (scripts/github-apps.ts `--if-missing`), confirming each new app in the browser. When every app
 * already exists nothing is printed and the step is skipped entirely; pass `--no-apps` to skip it without checking.
 *
 * After a successful `apply` or `adopt` it runs scripts/infra-outputs.ts, which saves the outputs of the environments already applied
 * to `tmp/infra/<env>.env`.
 *
 * `TF_SECRET` (state passphrase), `CLOUDFLARE_API_TOKEN` and `GITHUB_TOKEN` come from `infra/cloud/bootstrap.enc.env`, the
 * machine environment or `.env`, in that order (scripts/with-secrets.ts). Variables go through OpenTofu's own
 * `TF_VAR_<name>` (e.g. `TF_VAR_cloudflare_account_id`, `TF_VAR_prod_reviewer_ids='[123]'`), which can live in that same SOPS file.
 * `TF_VAR_github_owner`, `TF_VAR_github_repository` and `TF_VAR_name_prefix` (the repository name) come from the `origin` remote unless already set.
 * Without AWS credentials (no session, login cancelled with Ctrl+C, empty or wrong MFA code) `plan`, `apply` and `refresh` print a red
 * warning and go on without the AWS resources and whatever depends on them (`tofu -exclude`). `--no-aws` does the same without trying
 * to log in. The other commands, `adopt` included, stop.
 * AWS credentials: used as they are when `AWS_ACCESS_KEY_ID` is set, otherwise exported from the `tofu` profile (asks the MFA code).
 */
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const [command, ...rest] = process.argv.slice(2);

if (!command || command === "--help" || command === "-h") {
	console.error(
		"Usage: bun scripts/bootstrap.ts <init|plan|apply|adopt|keys|apps|tofu-subcommand...> [tofu args...]",
	);
	process.exit(command ? 0 : 2);
}

if (command === "apps") {
	const { exited } = Bun.spawn(["bun", resolve(root, "scripts/github-apps.ts"), ...rest], {
		stderr: "inherit",
		stdin: "inherit",
		stdout: "inherit",
	});
	process.exit(await exited);
}

const skipKeys = rest.includes("--no-keys");
const skipApps = rest.includes("--no-apps");
let skipAws = rest.includes("--no-aws");
const ownFlags = ["--no-keys", "--no-apps", "--no-aws"];
const tofuRest = rest.filter(arg => !ownFlags.includes(arg));

const awsOptional = ["plan", "apply", "refresh"].includes(command);
if (skipAws && !awsOptional) {
	console.error("bootstrap: --no-aws only works with plan, apply and refresh.");
	process.exit(2);
}

// Read from the configuration, so an AWS resource added later is left out too. OpenTofu also drops everything that depends on them.
function awsExclusions() {
	const dir = resolve(root, "infra/cloud/bootstrap");
	return readdirSync(dir)
		.filter(name => name.endsWith(".tf"))
		.flatMap(name => [
			...readFileSync(resolve(dir, name), "utf8").matchAll(
				/^(resource|data)\s+"(aws_\w+)"\s+"([\w-]+)"/gm,
			),
		])
		.map(([, kind, type, name]) => `-exclude=${kind === "data" ? "data." : ""}${type}.${name}`);
}

const env: Record<string, string | undefined> = { ...process.env };

async function exportAwsCredentials(profile: string) {
	if (!Bun.which("aws")) return { exitCode: 127, stderr: "", stdout: "" };
	const child = Bun.spawn(
		["aws", "configure", "export-credentials", "--profile", profile, "--format", "env"],
		{
			env: { ...env, AWS_PROFILE: undefined },
			stderr: "pipe",
			stdin: "inherit",
			stdout: "pipe",
		},
	);
	let stderr = "";
	const readStderr = (async () => {
		const decoder = new TextDecoder();
		for await (const chunk of child.stderr) {
			process.stderr.write(chunk);
			stderr += decoder.decode(chunk, { stream: true });
		}
		stderr += decoder.decode();
	})();
	const [stdout, exitCode] = await Promise.all([
		new Response(child.stdout).text(),
		child.exited,
		readStderr,
	]);
	return { exitCode, stderr, stdout };
}

function awsLoginProfile(profile: string) {
	const source = Bun.spawnSync(["aws", "configure", "get", "source_profile", "--profile", profile], {
		env: { ...env, AWS_PROFILE: undefined },
		stdout: "pipe",
	});
	const resolved = source.exitCode === 0 ? source.stdout.toString().trim() : "";
	return resolved || profile;
}

if (command !== "keys" && !skipAws && !env.AWS_ACCESS_KEY_ID) {
	const profile = env.AWS_BOOTSTRAP_PROFILE ?? "tofu";
	let exported = await exportAwsCredentials(profile);
	if (exported.exitCode !== 0) {
		const loginCmd = /\baws sso login\b/i.test(exported.stderr)
			? ["aws", "sso", "login"]
			: /\baws login\b/i.test(exported.stderr)
				? ["aws", "login"]
				: null;
		if (loginCmd) {
			const loginProfile = awsLoginProfile(profile);
			// Ctrl+C cancels only the login, not the bootstrap.
			const ignoreInterrupt = () => {};
			process.on("SIGINT", ignoreInterrupt);
			const loginStatus = await Bun.spawn([...loginCmd, "--profile", loginProfile], {
				env: { ...env, AWS_PROFILE: undefined },
				stderr: "inherit",
				stdin: "inherit",
				stdout: "inherit",
			}).exited;
			process.off("SIGINT", ignoreInterrupt);
			if (loginStatus === 0) exported = await exportAwsCredentials(profile);
		}
	}
	if (exported.exitCode !== 0) {
		const problem = `bootstrap: could not get AWS credentials from the "${profile}" profile (login or MFA code missing?)`;
		if (!awsOptional) {
			console.error(`${problem}.`);
			process.exit(exported.exitCode ?? 1);
		}
		console.error(`\x1b[31m${problem}: skipping every AWS resource.\x1b[0m`);
		skipAws = true;
	}
	for (const line of exported.stdout.split("\n")) {
		const match = /^export (\w+)=(.*)$/.exec(line.trim());
		if (match) env[match[1] as string] = match[2];
	}
	env.AWS_PROFILE = undefined;
}

// The repository the bootstrap manages is the one this checkout points at, so nobody has to repeat it as a variable.
const remote = Bun.spawnSync(["git", "-C", root, "remote", "get-url", "origin"]).stdout.toString().trim();
const repo = /[:/]([^/:]+)\/([^/]+?)(?:\.git)?$/.exec(remote);
if (repo) {
	env.TF_VAR_github_owner ??= repo[1];
	env.TF_VAR_github_repository ??= repo[2];
	env.TF_VAR_name_prefix ??= repo[2];
}

const tofuArgs =
	command === "adopt"
		? ["apply", "-var", "adopt_account=true", ...tofuRest]
		: [command, ...(skipAws ? awsExclusions() : []), ...tofuRest];

const withSecrets = (...cmd: string[]) => [
	"bun",
	resolve(root, "scripts/with-secrets.ts"),
	resolve(root, "infra/cloud/bootstrap.enc.env"),
	"--",
	...cmd,
];

async function spawn(cmd: string[]) {
	const child = Bun.spawn(cmd, { env, stderr: "inherit", stdin: "inherit", stdout: "inherit" });
	for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => child.kill(signal));
	return child.exited;
}

if (["plan", "apply", "adopt", "destroy", "import", "refresh"].includes(command)) {
	const status = await spawn(
		withSecrets("tofu", `-chdir=${resolve(root, "infra/cloud/bootstrap")}`, "init", "-input=false"),
	);
	if (status !== 0) process.exit(status);
}

if (command === "keys" || ((command === "apply" || command === "adopt") && !skipKeys)) {
	const status = await spawn(withSecrets("bun", resolve(root, "scripts/sops-keys.ts")));
	if (status !== 0 || command === "keys") process.exit(status);
}

if ((command === "apply" || command === "adopt") && !skipApps) {
	const status = await spawn(["bun", resolve(root, "scripts/github-apps.ts"), "--if-missing"]);
	if (status !== 0) process.exit(status);
}

const status = await spawn(
	withSecrets("tofu", `-chdir=${resolve(root, "infra/cloud/bootstrap")}`, ...tofuArgs),
);
if (status !== 0 || (command !== "apply" && command !== "adopt")) process.exit(status);

// Runs with the original environment: the state of the environments lives in R2, so the AWS session exported above stays out of it.
const outputs = Bun.spawn(["bun", resolve(root, "scripts/infra-outputs.ts")], {
	stderr: "inherit",
	stdin: "inherit",
	stdout: "inherit",
});
const outputsStatus = await outputs.exited;
if (outputsStatus !== 0) {
	console.error(
		"bootstrap: applied, but saving the outputs failed; fix it and run `bun run infra:outputs`.",
	);
}
process.exit(outputsStatus);
