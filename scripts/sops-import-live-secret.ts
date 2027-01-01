#!/usr/bin/env bun
/**
 * Rebuilds `infra/secrets/<env>.enc.yaml` (the shared runtime env of the environment) from the live `zaimu-env`
 * Secret of that environment, so the sops-secrets-operator takes over a hand-made Secret without dropping or blanking
 * any variable.
 *
 *   bun run sops:import-live <staging|prod> [--context <kubectl context>] [--from-namespace <namespace>]
 *
 * `--from-namespace` reads the Secret from another namespace, such as the former `zaimu-prod`; the file always targets the
 * environment's own namespace.
 *
 * The values are read with `kubectl`, kept in memory and piped to `sops encrypt` (public recipients from `.sops.yaml`, so no
 * private key is needed). They are never printed or written in plaintext; the encrypted file replaces the overlay's one only
 * when sops succeeds. The command does not apply anything to the cluster and does not commit.
 */
import { resolve } from "node:path";

export type Environment = "prod" | "staging";

const ENVIRONMENTS: Environment[] = ["staging", "prod"];

/** Production is the default and takes the bare project name. */
export const namespaceOf = (environment: Environment) =>
	environment === "prod" ? "zaimu" : `zaimu-${environment}`;

export function buildSopsSecret(data: Record<string, string>, namespace?: string): string {
	const entries = Object.keys(data)
		.sort()
		.map(key => `        ${key}: ${JSON.stringify(data[key])}`)
		.join("\n");

	return [
		"apiVersion: isindir.github.com/v1alpha3",
		"kind: SopsSecret",
		"metadata:",
		"  name: zaimu-env",
		...(namespace ? [`  namespace: ${namespace}`] : []),
		"spec:",
		"  secretTemplates:",
		"    - name: zaimu-env",
		"      stringData:",
		entries,
		"",
	].join("\n");
}

export function decodeSecretData(json: string): Record<string, string> {
	const parsed = JSON.parse(json) as { data?: Record<string, string> };
	const decoded: Record<string, string> = {};
	for (const [key, value] of Object.entries(parsed.data ?? {})) {
		decoded[key] = Buffer.from(value, "base64").toString("utf8");
	}

	return decoded;
}

async function run(cmd: string[], stdin?: string) {
	const proc = Bun.spawn(cmd, {
		stderr: "pipe",
		stdin: stdin === undefined ? "ignore" : "pipe",
		stdout: "pipe",
	});
	if (stdin !== undefined) {
		proc.stdin?.write(stdin);
		await proc.stdin?.end();
	}
	const [stdout, stderr, code] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	if (code !== 0) {
		throw new Error(`${cmd.slice(0, 2).join(" ")} failed: ${stderr.trim()}`);
	}

	return stdout;
}

async function main() {
	const args = process.argv.slice(2);
	const environment = args[0] as Environment | undefined;
	if (!environment || !ENVIRONMENTS.includes(environment)) {
		throw new Error(
			`usage: bun run sops:import-live <${ENVIRONMENTS.join("|")}> [--context <name>] [--from-namespace <name>]`,
		);
	}
	const contextIndex = args.indexOf("--context");
	const context = contextIndex === -1 ? [] : ["--context", args[contextIndex + 1] ?? ""];

	const fromIndex = args.indexOf("--from-namespace");
	const source = fromIndex === -1 ? namespaceOf(environment) : (args[fromIndex + 1] ?? "");

	const live = await run(["kubectl", ...context, "-n", source, "get", "secret", "zaimu-env", "-o", "json"]);
	const data = decodeSecretData(live);
	const keys = Object.keys(data);
	if (keys.length === 0) {
		throw new Error(`${source}/zaimu-env has no data`);
	}

	const target = `infra/secrets/${environment}.enc.yaml`;
	const encrypted = await run(
		["sops", "encrypt", "--filename-override", target, "--input-type", "yaml", "--output-type", "yaml"],
		buildSopsSecret(data, namespaceOf(environment)),
	);
	await Bun.write(resolve(target), encrypted);

	console.log(`${target}: ${keys.length} keys encrypted from ${source}/zaimu-env (values not shown).`);
}

if (import.meta.main) {
	main().catch(error => {
		console.error(error instanceof Error ? error.message : error);
		process.exit(1);
	});
}
