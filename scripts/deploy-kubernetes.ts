#!/usr/bin/env bun
/**
 * Applies one environment to Kubernetes from a clone of the repository:
 *
 *   bun run deploy:kubernetes --env <staging|prod>
 *
 * Creates the namespace when missing, applies the encrypted `infra/secrets/<env>.enc.yaml` (the sops-secrets-operator
 * decrypts it in the cluster and creates `zaimu-env`) and then applies the environment's kustomize overlay. Needs
 * `kubectl` access to the cluster; no age key is used on the machine.
 */
import { resolve } from "node:path";
import { parseEnvironment, secretPath } from "./deploy-env";

const root = resolve(import.meta.dir, "..");

function fail(message: string, code = 1): never {
	console.error(`deploy:kubernetes: ${message}`);
	process.exit(code);
}

function kubectl(args: string[], stdin?: string) {
	const result = Bun.spawnSync(["kubectl", ...args], {
		cwd: root,
		stderr: "inherit",
		stdin: stdin === undefined ? "inherit" : Buffer.from(stdin),
		stdout: "inherit",
	});
	return result.exitCode ?? 1;
}

async function main() {
	let environment: ReturnType<typeof parseEnvironment>;
	try {
		environment = parseEnvironment(process.argv.slice(2));
	} catch (error) {
		fail((error as Error).message, 2);
	}
	if (Bun.which("kubectl") === null) fail("`kubectl` is not installed");

	const namespace = `zaimu-${environment}`;
	const manifest = Bun.spawnSync(
		["kubectl", "create", "namespace", namespace, "--dry-run=client", "-o", "yaml"],
		{ cwd: root, stderr: "pipe", stdout: "pipe" },
	);
	if (manifest.exitCode !== 0) {
		fail(`could not render namespace ${namespace}: ${manifest.stderr.toString().trim().split("\n")[0]}`);
	}
	if (kubectl(["apply", "-f", "-"], manifest.stdout.toString()) !== 0) {
		fail(`could not create namespace ${namespace}`);
	}
	if (kubectl(["apply", "-f", resolve(root, secretPath(environment))]) !== 0) {
		fail(`could not apply ${secretPath(environment)}`);
	}
	if (kubectl(["apply", "-k", resolve(root, `infra/kubernetes/overlays/${environment}`)]) !== 0) {
		fail(`could not apply the ${environment} overlay`);
	}
}

if (import.meta.main) await main();
