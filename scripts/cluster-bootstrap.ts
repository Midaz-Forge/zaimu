#!/usr/bin/env bun
/**
 * One-time bootstrap of a Kubernetes cluster for the sops-secrets-operator and Argo CD (docs/development/secrets.md and
 * docs/development/cd.md), so nobody retypes the kubectl and argocd recipes:
 *
 *   bun run cluster:bootstrap keys                  create/refresh namespace `sops-operator` and Secret `sops-age-keys`
 *                                                   from `~/.config/sops/age/<repo>-<env>.txt` (every env with a key file)
 *   bun run cluster:bootstrap manifests             apply the AppProject, the operator and the environment Applications
 *   bun run cluster:bootstrap first-sync <env>      sync only the environment's SopsSecret in Argo CD, needed on a new
 *                                                   namespace or when migrating from a hand-made Secret
 *
 * `keys` reads the age private keys in memory and pipes them to `kubectl`; they are never printed. `SOPS_KEYS_DIR` overrides
 * the keys directory. Names (application, SopsSecret, namespaces) are read from `infra/kubernetes`, so a copied project needs
 * no edits. Traefik's cluster-wide NodePort config lives on the cluster node (`/var/lib/rancher/k3s/...`) and stays manual.
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const ENVIRONMENTS = ["staging", "prod"] as const;
type Environment = (typeof ENVIRONMENTS)[number];

export function repositoryName(remote: string, fallback: string): string {
	const match = /[:/]([^/:]+)\/([^/]+?)(?:\.git)?\/?$/.exec(remote.trim());
	return match?.[2] ?? fallback;
}

/** SopsSecret `metadata.name`, plaintext in the committed file (`metadata` is outside the encrypted suffix). */
export function sopsSecretName(text: string): string | undefined {
	const metadata =
		/^kind:\s*SopsSecret\s*$(.*?)^spec:/ms.exec(text) ?? /^metadata:(.*?)^spec:/ms.exec(text);
	return metadata ? /^ {2}name:\s*(\S+)/m.exec(metadata[1] as string)?.[1] : undefined;
}

/** `kind: Application` `metadata.name` of `infra/kubernetes/argocd/<env>.yaml`. */
export function applicationName(text: string): string | undefined {
	const metadata = /^metadata:(.*?)^spec:/ms.exec(text);
	return metadata ? /^ {2}name:\s*(\S+)/m.exec(metadata[1] as string)?.[1] : undefined;
}

function secretFile(environment: Environment): string | undefined {
	for (const candidate of [
		`infra/secrets/${environment}.enc.yaml`,
		`infra/kubernetes/overlays/${environment}/secret.enc.yaml`,
	]) {
		if (existsSync(resolve(root, candidate))) return candidate;
	}
	return undefined;
}

/** The age key files that exist for the project's channels, in channel order. */
export function keyFiles(keysDir: string, repo: string): { env: Environment; file: string }[] {
	return ENVIRONMENTS.flatMap(env => {
		const file = join(keysDir, `${repo}-${env}.txt`);
		return existsSync(file) ? [{ env, file }] : [];
	});
}

function kubectl(args: string[], stdin?: string, capture = false) {
	return Bun.spawnSync(["kubectl", ...args], {
		cwd: root,
		stderr: "pipe",
		stdin: stdin === undefined ? "inherit" : Buffer.from(stdin),
		stdout: capture ? "pipe" : "inherit",
	});
}

/** `kubectl create ... --dry-run=client -o yaml | kubectl apply -f -`, keeping the manifest (and any secret) in memory. */
function applyGenerated(createArgs: string[], stdin?: string, what = "resource"): void {
	const created = kubectl([...createArgs, "--dry-run=client", "-o", "yaml"], stdin, true);
	if (created.exitCode !== 0) {
		throw new Error(
			`could not render ${what}: ${created.stderr.toString().trim().split("\n")[0] ?? "kubectl failed"}`,
		);
	}
	const applied = kubectl(["apply", "-f", "-"], created.stdout.toString(), true);
	if (applied.exitCode !== 0) {
		throw new Error(
			`could not apply ${what}: ${applied.stderr.toString().trim().split("\n")[0] ?? "kubectl failed"}`,
		);
	}
}

function keys(repo: string): void {
	if (Bun.which("kubectl") === null) throw new Error("`kubectl` is not installed");
	const keysDir = process.env.SOPS_KEYS_DIR ?? join(homedir(), ".config", "sops", "age");
	const available = keyFiles(keysDir, repo);
	if (available.length === 0) {
		throw new Error(
			`no age key files for ${repo} in ${keysDir}; run \`bun run infra:bootstrap keys\` first (or set SOPS_KEYS_DIR).`,
		);
	}
	const keyText = `${available.map(({ file }) => readFileSync(file, "utf8").trimEnd()).join("\n")}\n`;
	applyGenerated(["create", "namespace", "sops-operator"], undefined, "namespace sops-operator");
	applyGenerated(
		[
			"-n",
			"sops-operator",
			"create",
			"secret",
			"generic",
			"sops-age-keys",
			"--from-file=keys.txt=/dev/stdin",
		],
		keyText,
		"secret sops-operator/sops-age-keys",
	);
	console.log(
		`sops-operator/sops-age-keys: ${available.length} key(s) from ${available
			.map(({ env, file }) => `${env} (${file})`)
			.join(", ")} (values not shown).`,
	);
}

function manifests(_repo: string): void {
	if (Bun.which("kubectl") === null) throw new Error("`kubectl` is not installed");
	const argocdDir = resolve(root, "infra/kubernetes/argocd");
	const files = ["project.yaml", "sops-operator.yaml", ...ENVIRONMENTS.map(env => `${env}.yaml`)].filter(
		name => existsSync(join(argocdDir, name)),
	);
	if (files.length === 0) throw new Error(`no manifests in ${argocdDir}`);
	for (const name of files) {
		const result = kubectl(["apply", "-f", join(argocdDir, name)]);
		if (result.exitCode !== 0)
			throw new Error(`kubectl apply failed for infra/kubernetes/argocd/${name}`);
	}
	console.log(`Applied: ${files.map(name => `infra/kubernetes/argocd/${name}`).join(", ")}.`);
}

function firstSync(environment: Environment): void {
	if (Bun.which("argocd") === null) throw new Error("`argocd` is not installed");
	const applicationFile = resolve(root, `infra/kubernetes/argocd/${environment}.yaml`);
	if (!existsSync(applicationFile)) throw new Error(`missing infra/kubernetes/argocd/${environment}.yaml`);
	const app = applicationName(readFileSync(applicationFile, "utf8"));
	if (!app) throw new Error(`no metadata.name in infra/kubernetes/argocd/${environment}.yaml`);
	const secret = secretFile(environment);
	const secretName = secret ? sopsSecretName(readFileSync(resolve(root, secret), "utf8")) : undefined;
	if (!secretName) throw new Error(`no SopsSecret found for ${environment}`);
	const result = Bun.spawnSync(
		["argocd", "app", "sync", app, "--resource", `isindir.github.com:SopsSecret:${secretName}`],
		{ cwd: root, stderr: "inherit", stdin: "inherit", stdout: "inherit" },
	);
	if (result.exitCode !== 0) throw new Error(`argocd app sync failed for ${app}`);
}

function usage(): never {
	console.error("Usage: bun scripts/cluster-bootstrap.ts <keys|manifests|first-sync <staging|prod>>");
	process.exit(2);
}

function main(): void {
	const [command, ...rest] = process.argv.slice(2);
	if (!command || command === "--help" || command === "-h") usage();
	const remote = process.env.GITHUB_REPOSITORY
		? `github.com/${process.env.GITHUB_REPOSITORY}`
		: Bun.spawnSync(["git", "-C", root, "remote", "get-url", "origin"], {
				stderr: "pipe",
				stdout: "pipe",
			}).stdout.toString();
	const repo = repositoryName(remote, root.split("/").pop() ?? "app");
	if (command === "keys" && rest.length === 0) keys(repo);
	else if (command === "manifests" && rest.length === 0) manifests(repo);
	else if (command === "first-sync" && rest.length === 1 && ENVIRONMENTS.includes(rest[0] as Environment)) {
		firstSync(rest[0] as Environment);
	} else usage();
}

if (import.meta.main) {
	try {
		main();
	} catch (error) {
		console.error(`cluster:bootstrap: ${error instanceof Error ? error.message : error}`);
		process.exit(1);
	}
}
