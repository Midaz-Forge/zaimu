#!/usr/bin/env bun
/**
 * Host entry point of the development stack (`compose.yaml`): `bun run dev:up [--no-update]` and `bun run dev:down`.
 *
 * 1. Updates the dependencies to the newest patch releases and commits them (`dev-patch-update.ts`; `--no-update` skips it).
 * 2. Decrypts the SOPS secrets on the host and gives each service only its own variables, through a compose override
 *    written to the user's tmpfs runtime directory and deleted as soon as compose has created the containers. The age
 *    key and `sops` never enter a container, and no plaintext `.env` exists in the repository.
 * 3. Starts the stack. Start it only through this script: a bare `docker compose up` would recreate the services without
 *    their variables.
 */
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { patchUpdate } from "./dev-patch-update";
import { composeOverride, serviceEnv } from "./secrets-env";

const root = resolve(import.meta.dir, "..");
const [command = "up", ...flags] = process.argv.slice(2);
const compose = (files: string[], ...args: string[]) =>
	Bun.spawnSync(
		[
			"docker",
			"compose",
			"--project-directory",
			root,
			"-f",
			join(root, "compose.yaml"),
			...files,
			...args,
		],
		{ stderr: "inherit", stdout: "inherit" },
	).exitCode ?? 1;

if (command === "down") process.exit(compose([], "down", "--remove-orphans"));
if (command !== "up") {
	console.error("Usage: bun scripts/dev-up.ts [up [--no-update] | down]");
	process.exit(2);
}

if (!flags.includes("--no-update")) await patchUpdate(root);

// The host's bun cache, mounted into `prepare` only (compose.yaml).
process.env.BUN_INSTALL_CACHE_DIR ??= join(homedir(), ".bun/install/cache");
mkdirSync(process.env.BUN_INSTALL_CACHE_DIR, { recursive: true });

const runtime = process.env.XDG_RUNTIME_DIR;
if (!runtime) {
	console.error(
		"dev-up: XDG_RUNTIME_DIR (a tmpfs) is required: the decrypted secrets are never written to disk",
	);
	process.exit(1);
}

// Per package: the shared `dev.enc.env`, then the untracked `local.enc.env` with the per-person variables (later wins).
// A missing file or a failed decryption only warns: the service then starts without those variables and fails loudly.
const files = (...paths: string[]) => paths.map(path => join(root, path));
const backend = serviceEnv(files("backend/dev.enc.env", "backend/local.enc.env"));
const services = {
	backend,
	// The only internet-facing service: nothing of the backend's secrets.
	frontend: serviceEnv(files("frontend/dev.enc.env", "frontend/local.enc.env")),
	// The migration runs with the SQL package's own credentials.
	prepare: { ...backend, ...serviceEnv(files("packages/sql/local.enc.env")) },
	worker: backend,
};

// Mount points under read-only bind mounts must already exist; all of them are gitignored build output.
const packages = readdirSync(join(root, "packages"), { withFileTypes: true }).filter(entry =>
	entry.isDirectory(),
);
for (const path of [
	"node_modules",
	"backend/node_modules",
	"backend/out",
	"frontend/.cache",
	"frontend/.tanstack",
	"frontend/node_modules",
	"frontend/src/lib/api/generated",
	"packages/sql/out",
	...packages.map(entry => `packages/${entry.name}/node_modules`),
])
	mkdirSync(join(root, path), { recursive: true });

const directory = join(runtime, "zaimu-dev");
const override = join(directory, "secrets.yaml");
let status = 1;
try {
	mkdirSync(directory, { mode: 0o700, recursive: true });
	writeFileSync(override, composeOverride(services), { mode: 0o600 });
	status = compose(["-f", override], "up", "-d", "--remove-orphans");
} finally {
	rmSync(directory, { force: true, recursive: true });
}
if (existsSync(override)) console.warn(`dev-up: could not remove ${override}`);
process.exit(status);
