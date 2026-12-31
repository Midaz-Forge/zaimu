#!/usr/bin/env bun
/**
 * Deploys the production Compose stack from a clone of the repository:
 *
 *   bun run deploy:compose --env prod
 *
 * The script decrypts `infra/secrets/prod.enc.yaml` in memory with `sops`, hands the variables to Compose through a
 * temporary override file (mode 600, in `XDG_RUNTIME_DIR` when available, always deleted on exit), then runs
 * `docker compose pull` and `docker compose up -d`. No plaintext `.env` is left on the deploy machine. Needs `sops`,
 * the prod age key (or SOPS_AGE_KEY_FILE) and `docker compose`.
 */
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseEnvironment, secretPath, sopsSecretData } from "./deploy-env";
import { composeOverride } from "./secrets-env";

const root = resolve(import.meta.dir, "..");

function fail(message: string, code = 1): never {
	console.error(`deploy:compose: ${message}`);
	process.exit(code);
}

async function main() {
	let environment: ReturnType<typeof parseEnvironment>;
	try {
		environment = parseEnvironment(process.argv.slice(2));
	} catch (error) {
		fail((error as Error).message, 2);
	}
	if (environment !== "prod") fail("compose.production.yaml only supports --env prod", 2);

	for (const tool of ["sops", "docker"]) {
		if (Bun.which(tool) === null) fail(`\`${tool}\` is not installed`);
	}

	const decrypted = Bun.spawnSync(["sops", "decrypt", "--output-type", "json", secretPath(environment)], {
		cwd: root,
		stderr: "pipe",
		stdout: "pipe",
	});
	if (decrypted.exitCode !== 0) {
		fail(
			`could not decrypt ${secretPath(environment)}: ${decrypted.stderr.toString().trim().split("\n")[0]}`,
		);
	}

	let data: Record<string, string>;
	try {
		data = sopsSecretData(JSON.parse(decrypted.stdout.toString()));
	} catch (error) {
		fail((error as Error).message);
	}

	const runtime = process.env.XDG_RUNTIME_DIR;
	const base = runtime && existsSync(runtime) ? runtime : tmpdir();
	const directory = mkdtempSync(join(base, "zaimu-compose-"));
	const override = join(directory, "secrets.json");
	const cleanup = () => rmSync(directory, { force: true, recursive: true });
	const stop = (signal: "SIGINT" | "SIGTERM") => {
		cleanup();
		process.exit(signal === "SIGINT" ? 130 : 143);
	};
	process.once("SIGINT", () => stop("SIGINT"));
	process.once("SIGTERM", () => stop("SIGTERM"));

	let status = 0;
	try {
		chmodSync(directory, 0o700);
		// JSON is valid YAML; the override carries multiline secrets that a dotenv env_file cannot.
		writeFileSync(
			override,
			composeOverride({ backend: data, frontend: data, migrate: data, worker: data }),
			{ mode: 0o600 },
		);
		for (const args of [["pull"], ["up", "-d"]]) {
			const result = Bun.spawnSync(
				[
					"docker",
					"compose",
					"--project-directory",
					root,
					"-f",
					join(root, "compose.production.yaml"),
					"-f",
					override,
					...(args as string[]),
				],
				{ cwd: root, stderr: "inherit", stdin: "inherit", stdout: "inherit" },
			);
			status = result.exitCode ?? 1;
			if (status !== 0) break;
		}
	} finally {
		cleanup();
	}
	process.exit(status);
}

if (import.meta.main) await main();
