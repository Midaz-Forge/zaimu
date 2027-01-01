#!/usr/bin/env bun
/**
 * Recovers the values needed after the CI applies an OpenTofu environment (docs/development/cd.md, step 4), the way the
 * bootstrap writes `tmp/r2-credentials.env`. Usage: `bun run infra:outputs [bootstrap|staging|prod|all]` (default `all`).
 *
 * For each environment it runs `tofu init` in `infra/cloud/envs/<env>` against the remote state (mirroring `.github/workflows/infra.yml`)
 * and `tofu output -json`, then writes the gitignored `tmp/infra/<env>.env` (mode 600) with
 *   WEBHOOK_URL            stable `https://<webhook host>` (Cloudflare Worker in front of the Lambda), no path
 *   WEBHOOK_URL_POLP       `<WEBHOOK_URL>/polp`, registered once in the Polp dashboard (one line per webhook source)
 *   WEBHOOK_QUEUE_URL      `WEBHOOK_QUEUE_URL` of the worker
 *   AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_REGION   credentials of the worker's IAM user (consume policy only)
 * `bootstrap` writes `tmp/infra/bootstrap.env` with the `INFRA_ROLE_ARN` repository variable the bootstrap sets (the role CI assumes).
 * With `all`, an environment that was never applied (no outputs) is skipped. `infra:bootstrap apply` runs this at the end.
 * Only the file paths are printed; the file holds a secret and is gitignored. Read-only: nothing is applied and no remote state is changed.
 *
 * Pass `--write` to also store WEBHOOK_QUEUE_URL and the worker's AWS_* in the environment's committed SopsSecret
 * (`infra/secrets/<env>.enc.yaml`) through `sops set --value-stdin`, so nobody copies them from `tmp/infra/<env>.env` by hand.
 * Values are never printed.
 *
 * The state bucket and endpoint come from `TOFU_STATE_BUCKET` / `R2_ENDPOINT` (environment) or the repository variables of the same
 * name (`gh variable get`), and the S3 credentials from `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` or `tmp/r2-credentials.env`.
 * The environment modules have no state encryption, so no passphrase is needed.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
/** Webhook sources served by the edge; each gets a `WEBHOOK_URL_<SOURCE>=<host>/<source>` line. */
const webhookSources = ["polp"] as const;
const environments = ["staging", "prod"] as const;
type Environment = (typeof environments)[number];

/** Worker consumer variables `--write` stores in the environment's committed SopsSecret (values never printed). */
export const WORKER_SECRET_KEYS = [
	"AWS_ACCESS_KEY_ID",
	"AWS_REGION",
	"AWS_SECRET_ACCESS_KEY",
	"WEBHOOK_QUEUE_URL",
] as const;

type TofuOutputs = Record<string, { value?: unknown } | undefined>;

/** Maps `tofu output -json` to the contents of `tmp/infra/<env>.env`; throws naming every missing output. */
export function outputsToEnv(outputs: TofuOutputs): string {
	const read = (name: string) => {
		const value = outputs[name]?.value;
		return typeof value === "string" && value ? value : undefined;
	};
	const fields = [
		["AWS_ACCESS_KEY_ID", "worker_access_key_id"],
		["AWS_REGION", "region"],
		["AWS_SECRET_ACCESS_KEY", "worker_secret_access_key"],
		["WEBHOOK_QUEUE_URL", "queue_url"],
		["WEBHOOK_URL", "webhook_url"],
	] as const;
	const values = fields.map(([key, output]) => [key, output, read(output)] as const);
	const missing = values.filter(([, , value]) => !value).map(([, output]) => output);
	if (missing.length > 0) {
		throw new Error(`missing tofu outputs: ${missing.join(", ")} (was the environment applied?)`);
	}
	const host = (read("webhook_url") ?? "").replace(/\/+$/, "");
	const entries: [string, string][] = [
		...values.map(([key, , value]): [string, string] => [
			key,
			key === "WEBHOOK_URL" ? host : (value as string),
		]),
		...webhookSources.map((source): [string, string] => [
			`WEBHOOK_URL_${source.toUpperCase()}`,
			`${host}/${source}`,
		]),
	];
	entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
	return entries.map(([key, value]) => `${key}=${value}\n`).join("");
}

/** Parses the `KEY=value` lines of a dotenv file written by the bootstrap. */
export function parseDotenv(text: string): Record<string, string> {
	const values: Record<string, string> = {};
	for (const line of text.split("\n")) {
		const match = /^\s*(?:export\s+)?([A-Za-z_]\w*)=(.*)$/.exec(line);
		if (match) values[match[1] as string] = (match[2] as string).trim().replace(/^(["'])(.*)\1$/, "$2");
	}
	return values;
}

function ghVariable(name: string): string {
	const result = Bun.spawnSync(["gh", "variable", "get", name], {
		cwd: root,
		stderr: "pipe",
		stdout: "pipe",
	});
	if (result.exitCode !== 0) {
		throw new Error(
			`${name}: set it in the environment or fix \`gh variable get\` (${result.stderr.toString().trim()})`,
		);
	}
	return result.stdout.toString().trim();
}

function tofu(env: Record<string, string | undefined>, cwd: string, args: string[]) {
	return Bun.spawnSync(["tofu", `-chdir=${cwd}`, ...args], {
		env,
		stderr: "inherit",
		stdin: "inherit",
		stdout: "pipe",
	});
}

/** Writes `WORKER_SECRET_KEYS` into the environment's SopsSecret with `sops set --value-stdin`, never printing values. */
export function writeOutputsToSecrets(
	rootDir: string,
	environment: Environment,
	values: Record<string, string>,
): string[] {
	const file = `infra/secrets/${environment}.enc.yaml`;
	const written: string[] = [];
	for (const key of WORKER_SECRET_KEYS) {
		const value = values[key];
		if (value === undefined) continue;
		const indexPath = `["spec"]["secretTemplates"][0]["stringData"]["${key}"]`;
		const result = Bun.spawnSync(["sops", "set", "--value-stdin", file, indexPath], {
			cwd: rootDir,
			env: process.env,
			stderr: "pipe",
			stdin: Buffer.from(JSON.stringify(value)),
			stdout: "pipe",
		});
		if (result.exitCode !== 0) {
			throw new Error(
				`sops set failed for ${file} ${key}: ${result.stderr.toString().trim().split("\n")[0]}`,
			);
		}
		written.push(key);
	}
	return written.length ? [`${file} (${written.join(", ")})`] : [];
}

function save(name: string, content: string) {
	const file = resolve(root, "tmp/infra", `${name}.env`);
	writeFileSync(file, content, { mode: 0o600 });
	chmodSync(file, 0o600);
	console.log(`${name}: ${file}`);
}

function main() {
	const args = process.argv.slice(2);
	const write = args.includes("--write");
	const help = args.includes("--help") || args.includes("-h");
	const [selection = "all", ...extra] = args.filter(arg => arg !== "--write");
	if (extra.length > 0 || help || !["all", "bootstrap", ...environments].includes(selection)) {
		console.error("Usage: bun run infra:outputs [bootstrap|staging|prod|all] [--write]");
		process.exit(help ? 0 : 2);
	}
	mkdirSync(resolve(root, "tmp/infra"), { recursive: true });
	if (selection === "all" || selection === "bootstrap") {
		save("bootstrap", `INFRA_ROLE_ARN=${ghVariable("INFRA_ROLE_ARN")}\n`);
		if (selection === "bootstrap") return;
	}
	const selected = selection === "all" ? [...environments] : [selection as Environment];

	const credentialsFile = resolve(root, "tmp/r2-credentials.env");
	const stored = existsSync(credentialsFile) ? parseDotenv(readFileSync(credentialsFile, "utf8")) : {};
	const accessKey = process.env.R2_ACCESS_KEY_ID ?? stored.R2_ACCESS_KEY_ID;
	const secretKey = process.env.R2_SECRET_ACCESS_KEY ?? stored.R2_SECRET_ACCESS_KEY;
	if (!accessKey || !secretKey) {
		console.error(
			"infra:outputs: R2 credentials not found; run `bun run infra:bootstrap apply` or set R2_ACCESS_KEY_ID/R2_SECRET_ACCESS_KEY.",
		);
		process.exit(1);
	}
	const bucket = process.env.TOFU_STATE_BUCKET ?? ghVariable("TOFU_STATE_BUCKET");
	const endpoint = process.env.R2_ENDPOINT ?? ghVariable("R2_ENDPOINT");
	const env = { ...process.env, AWS_ENDPOINT_URL_S3: endpoint };

	for (const name of selected) {
		const cwd = resolve(root, "infra/cloud/envs", name);
		const init = tofu(env, cwd, [
			"init",
			"-input=false",
			`-backend-config=bucket=${bucket}`,
			`-backend-config=access_key=${accessKey}`,
			`-backend-config=secret_key=${secretKey}`,
		]);
		if (init.exitCode !== 0) throw new Error(`tofu init failed for ${name}`);
		const output = tofu(env, cwd, ["output", "-json"]);
		if (output.exitCode !== 0) throw new Error(`tofu output failed for ${name}`);
		const outputs = JSON.parse(output.stdout.toString()) as TofuOutputs;
		if (selection === "all" && Object.keys(outputs).length === 0) {
			console.log(`${name}: not applied yet, skipped`);
			continue;
		}
		const content = outputsToEnv(outputs);
		save(name, content);
		if (write) {
			const written = writeOutputsToSecrets(root, name, parseDotenv(content));
			if (written.length) console.log(`${name}: wrote ${written.join(", ")}`);
		}
	}
}

if (import.meta.main) {
	try {
		main();
	} catch (error) {
		console.error(`infra:outputs: ${error instanceof Error ? error.message : error}`);
		process.exit(1);
	}
}
