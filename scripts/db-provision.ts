#!/usr/bin/env bun
/**
 * Creates one credential per service and environment for the services listed in the SOPS destinations
 * (docs/development/onboarding.md, docs/development/secrets.md).
 *
 *   bun run services:provision [--rotate [env...]] [--admin-url-env service=NAME]
 *   bun run services:provision status
 *
 * PostgreSQL, MongoDB, Redis, RabbitMQ and Kafka each have an adapter. A service only runs when its connection URL key
 * (DATABASE_URL, MONGODB_URL, REDIS_URL, RABBITMQ_URL, KAFKA_URL) is present in the committed SOPS files; adding the key
 * there enables it. Each enabled service gets `<project>` (prod), `<project>_staging`, `<project>_dev` and `<project>_test`
 * credentials and URLs are written to every destination that already lists the key (plus the service's GitHub test secret).
 * The admin URLs come from the machine environment, or a `$NAME` prompt on onboarding, and are never stored or printed.
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { ask } from "./ask";
import { unquoteValue } from "./dotenv-unquote";
import {
	ADAPTERS,
	type Environment,
	ENVIRONMENTS,
	SERVICE_IDS,
	type ServiceAdapter,
	type ServiceId,
	SERVICES,
	serviceUsername,
} from "./service-adapters";

export { ENVIRONMENTS, type Environment, SERVICE_IDS, SERVICES, type ServiceId };

export const DATABASE_KEY = "DATABASE_URL";

export interface FileDestination {
	/** Committed file whose keys decide whether this destination accepts a service URL. Defaults to `file`. */
	declaredBy?: string;
	environment: Environment;
	file: string;
	format: "dotenv" | "yaml";
}

/** Every committed destination and local overlay that can hold a service URL, with the per-person dev overlays. */
export const FILE_DESTINATIONS: FileDestination[] = [
	// One runtime file per environment, shared by Kubernetes and the Compose deploy.
	{ environment: "prod", file: "infra/secrets/prod.enc.yaml", format: "yaml" },
	{ environment: "prod", file: ".github/secrets/prod.enc.yaml", format: "yaml" },
	{ environment: "staging", file: "infra/secrets/staging.enc.yaml", format: "yaml" },
	{ environment: "staging", file: ".github/secrets/staging.enc.yaml", format: "yaml" },
	{
		declaredBy: "backend/dev.enc.env",
		environment: "dev",
		file: "backend/local.enc.env",
		format: "dotenv",
	},
	{
		declaredBy: "packages/sql/dev.enc.env",
		environment: "dev",
		file: "packages/sql/local.enc.env",
		format: "dotenv",
	},
];

export function projectName(root: string): string {
	try {
		const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { name?: string };
		const name = (manifest.name ?? "")
			.split("/")
			.at(-1)
			?.toLowerCase()
			.replaceAll(/[^a-z0-9_]/g, "_");
		if (name && /^[a-z][a-z0-9_]*$/.test(name)) return name;
	} catch {
		// fall through to the project's fixed name
	}
	return "zaimu";
}

/** Production is the default and takes the bare project name; every other environment is suffixed. */
export const roleName = (project: string, environment: Environment) =>
	environment === "prod" ? project : `${project}_${environment}`;

/** `$NAME` reads the variable from the machine environment; a literal URL is used as given. Neither is stored. */
export function resolveAdminUrl(input: string | undefined, env: NodeJS.ProcessEnv = process.env) {
	const value = input?.trim();
	if (!value) return undefined;
	const variable = /^\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))$/.exec(value);
	if (variable) {
		const name = (variable[1] ?? variable[2]) as string;
		const resolved = env[name]?.trim();
		if (!resolved) throw new Error(`$${name} is not set in the environment`);
		return resolved;
	}
	return value;
}

/** Whether the encrypted source already assigns a value to `key` (SOPS keeps key names and empty values readable). */
export function looksFilled(text: string, key = DATABASE_KEY): boolean {
	const value = new RegExp(`^[ \\t]*(?:export[ \\t]+)?${key}[ \\t]*[:=][ \\t]*(.*)$`, "m")
		.exec(text)?.[1]
		?.trim();
	return Boolean(value && value !== '""' && value !== "''");
}

export function valueFromDotenv(text: string, key = DATABASE_KEY): string | undefined {
	const value = new RegExp(`^[ \\t]*(?:export[ \\t]+)?${key}[ \\t]*=[ \\t]*(.*)$`, "m").exec(text)?.[1];
	const unquoted = value === undefined ? "" : unquoteValue(value);
	return unquoted || undefined;
}

export function valueFromYaml(text: string, key = DATABASE_KEY): string | undefined {
	const raw = new RegExp(`^[ \\t]*${key}[ \\t]*:[ \\t]*(.*)$`, "m").exec(text)?.[1]?.trim();
	if (!raw || raw === '""' || raw === "''") return undefined;
	if (raw.startsWith('"') && raw.endsWith('"')) {
		try {
			return (JSON.parse(raw) as string) || undefined;
		} catch {
			return raw.slice(1, -1) || undefined;
		}
	}
	if (raw.startsWith("'") && raw.endsWith("'")) return raw.slice(1, -1).replaceAll("''", "'") || undefined;
	return raw;
}

const valueFrom = (text: string, format: FileDestination["format"], key: string) =>
	format === "dotenv" ? valueFromDotenv(text, key) : valueFromYaml(text, key);

export function setYamlScalar(text: string, key: string, value: string): string {
	const pattern = new RegExp(`^([ \\t]*)${key}[ \\t]*:.*$`, "gm");
	const matches = [...text.matchAll(pattern)];
	if (matches.length !== 1) throw new Error(`expected exactly one ${key} entry in the YAML file`);
	return text.replace(pattern, (_line, indent: string) => `${indent}${key}: ${JSON.stringify(value)}`);
}

/** Updates one dotenv key in place, keeping comments and every other line; a new key is inserted in alphabetical order. */
export function setDotenvValue(text: string, key: string, value: string) {
	const lines = text.split("\n");
	const pattern = new RegExp(`^[ \\t]*(?:export[ \\t]+)?${key}[ \\t]*=`);
	const index = lines.findIndex(line => pattern.test(line));
	const entry = `${key}=${value}`;
	if (index !== -1) {
		lines[index] = entry;
		return lines.join("\n");
	}
	for (let position = 0; position < lines.length; position++) {
		const match = /^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=/.exec(lines[position] ?? "");
		if (match && (match[1] as string) > key) {
			lines.splice(position, 0, entry);
			return lines.join("\n");
		}
	}
	if (lines.at(-1) === "") lines.splice(lines.length - 1, 0, entry);
	else lines.push(entry);
	return lines.join("\n");
}

export function repositorySlug(root: string, env: NodeJS.ProcessEnv = process.env) {
	const source =
		env.GITHUB_REPOSITORY?.trim() ||
		Bun.spawnSync(["git", "-C", root, "remote", "get-url", "origin"], {
			env: process.env,
			stderr: "pipe",
			stdout: "pipe",
		})
			.stdout.toString()
			.trim();
	const match = /([^/:]+)\/([^/]+?)(?:\.git)?\/?$/.exec(source);
	return match ? `${match[1]}/${match[2]}` : undefined;
}

function gh(root: string, args: string[], stdin?: string) {
	return Bun.spawnSync(["gh", ...args], {
		cwd: root,
		env: {
			...process.env,
			GH_TOKEN: process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN,
		},
		stderr: "pipe",
		stdin: stdin === undefined ? "inherit" : Buffer.from(stdin),
		stdout: "pipe",
	});
}

export function githubSecrets(root: string) {
	const slug = repositorySlug(root);
	if (!slug || Bun.which("gh") === null) return undefined;
	const listed = gh(root, ["secret", "list", "--repo", slug, "--json", "name", "--jq", ".[].name"]);
	if (listed.exitCode !== 0) return undefined;
	return new Set(listed.stdout.toString().split("\n").filter(Boolean));
}

function sops(root: string, args: string[], stdin?: string) {
	return Bun.spawnSync(["sops", ...args], {
		cwd: root,
		env: process.env,
		stderr: "pipe",
		stdin: stdin === undefined ? "inherit" : Buffer.from(stdin),
		stdout: "pipe",
	});
}

function decrypt(root: string, file: string): string {
	const result = sops(root, ["decrypt", file]);
	if (result.exitCode !== 0) throw new Error(`cannot decrypt ${file}: check that your age key opens it`);
	return result.stdout.toString();
}

function encrypt(root: string, file: string, format: FileDestination["format"], plaintext: string) {
	const result = sops(
		root,
		[
			"encrypt",
			"--filename-override",
			file,
			"--input-type",
			format,
			"--output-type",
			format,
			"/dev/stdin",
		],
		plaintext,
	);
	if (result.exitCode !== 0 || result.stdout.length === 0)
		throw new Error(`cannot encrypt ${file}: ${result.stderr.toString().trim().split("\n")[0]}`);
	return result.stdout.toString();
}

export function readDestination(
	root: string,
	destination: FileDestination,
	key = DATABASE_KEY,
): string | undefined {
	const path = join(root, destination.file);
	if (!existsSync(path)) return undefined;
	if (!looksFilled(readFileSync(path, "utf8"), key)) return undefined;
	return valueFrom(decrypt(root, destination.file), destination.format, key);
}

export function writeDestination(root: string, destination: FileDestination, key: string, url: string) {
	const path = join(root, destination.file);
	const existing = existsSync(path)
		? decrypt(root, destination.file)
		: destination.file.endsWith("local.enc.env")
			? ""
			: undefined;
	if (existing === undefined)
		throw new Error(`${destination.file} does not exist; create it or restore it from Git first`);
	const updated =
		destination.format === "dotenv"
			? setDotenvValue(existing, key, url)
			: setYamlScalar(existing, key, url);
	if (destination.file.endsWith("local.enc.env")) mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, encrypt(root, destination.file, destination.format, updated), {
		mode: destination.file.endsWith("local.enc.env") ? 0o600 : undefined,
	});
}

const declares = (text: string, key: string) =>
	new RegExp(`^[ \\t]*(?:export[ \\t]+)?${key}[ \\t]*[:=]`, "m").test(text);

export function destinationDeclares(root: string, destination: FileDestination, key: string) {
	const declared = join(root, destination.declaredBy ?? destination.file);
	if (existsSync(declared) && declares(readFileSync(declared, "utf8"), key)) return true;
	if (!destination.declaredBy) return false;
	const override = join(root, destination.file);
	return existsSync(override) && declares(readFileSync(override, "utf8"), key);
}

export function destinationsFor(root: string, service: ServiceId, environment?: Environment) {
	const key = SERVICES[service].urlKey;
	return FILE_DESTINATIONS.filter(
		destination =>
			(environment === undefined || destination.environment === environment) &&
			destinationDeclares(root, destination, key),
	);
}

/** Services whose URL key is listed in at least one committed SOPS destination. */
export function enabledServices(root: string): ServiceId[] {
	return SERVICE_IDS.filter(service => destinationsFor(root, service).length > 0);
}

function applicableEnvironments(root: string, service: ServiceId): Environment[] {
	return ENVIRONMENTS.filter(
		environment => environment === "test" || destinationsFor(root, service, environment).length > 0,
	);
}

function storedUrls(root: string, destinations: FileDestination[], service: ServiceId, role: string) {
	const urls: string[] = [];
	for (const destination of destinations) {
		const value = readDestination(root, destination, SERVICES[service].urlKey);
		if (!value) continue;
		try {
			if (serviceUsername(service, value) === role) urls.push(value);
		} catch {
			// An unrelated or malformed value is not a credential for this role.
		}
	}
	return [...new Set(urls)];
}

export interface MissingDestination {
	destinations: string[];
	environment: Environment;
	service: ServiceId;
}

/** Service environments whose destinations do not yet hold a credential for the project's role. */
export function missingDestinations(root: string): MissingDestination[] {
	const project = projectName(root);
	const secrets = githubSecrets(root);
	const missing: MissingDestination[] = [];
	for (const service of enabledServices(root)) {
		const meta = SERVICES[service];
		for (const environment of applicableEnvironments(root, service)) {
			const role = roleName(project, environment);
			const destinations = destinationsFor(root, service, environment).filter(destination => {
				try {
					const value = readDestination(root, destination, meta.urlKey);
					return !value || serviceUsername(service, value) !== role;
				} catch {
					return true;
				}
			});
			const names = destinations.map(destination => destination.file);
			if (environment === "test" && !secrets?.has(meta.testSecret))
				names.push(`GitHub secret ${meta.testSecret}`);
			if (names.length) missing.push({ destinations: names, environment, service });
		}
	}
	return missing;
}

export interface ProvisionOptions {
	adminUrls: Partial<Record<ServiceId, string>>;
	adapters?: Partial<Record<ServiceId, ServiceAdapter>>;
	root: string;
	rotate?: boolean;
	rotateEnvironments?: Environment[];
}

export interface ProvisionResult {
	messages: string[];
}

function redact(message: string, secrets: string[]) {
	let text = message;
	for (const secret of secrets) if (secret) text = text.replaceAll(secret, "[redacted]");
	return text;
}

export async function provisionServices(options: ProvisionOptions): Promise<ProvisionResult> {
	const { root } = options;
	const rotateAll = options.rotate ?? false;
	const rotateEnvironments = new Set(options.rotateEnvironments ?? []);
	const project = projectName(root);
	const enabled = enabledServices(root);
	if (!enabled.length) return { messages: ["No service URLs are listed in SOPS; nothing to provision."] };
	let secrets = githubSecrets(root);
	if (!secrets)
		throw new Error(
			"cannot list GitHub secrets; authenticate gh before provisioning service credentials",
		);
	const messages: string[] = [];
	const slug = repositorySlug(root);
	const writeGithubSecret = (name: string, value: string) => {
		if (!slug) throw new Error("cannot resolve the GitHub repository for the test secrets");
		const result = gh(root, ["secret", "set", name, "--repo", slug], value);
		if (result.exitCode !== 0)
			throw new Error(
				`could not set GitHub secret ${name}: ${result.stderr.toString().trim().split("\n")[0]}`,
			);
		secrets = new Set([...(secrets ?? []), name]);
	};

	for (const service of enabled) {
		const meta = SERVICES[service];
		const adapter = options.adapters?.[service] ?? ADAPTERS[service];
		const adminUrl = options.adminUrls[service] ?? process.env[meta.adminEnv];
		if (!adminUrl) throw new Error(`${meta.adminEnv} is not set for ${meta.label}`);
		const session = await adapter.connect(adminUrl);
		const secretsToRedact = [adminUrl];
		try {
			const environments = applicableEnvironments(root, service);
			const roles = environments.map(environment => roleName(project, environment));
			const existingRoles = await session.existing(roles);
			for (const environment of environments) {
				const role = roleName(project, environment);
				const destinations = destinationsFor(root, service, environment);
				const rotate = rotateAll || rotateEnvironments.has(environment);
				const urls = storedUrls(root, destinations, service, role);
				const existingUrl = urls[0];
				if (existingUrl) secretsToRedact.push(existingUrl);
				const roleExists = existingRoles.has(role);
				const testSecretExists = environment === "test" && Boolean(secrets?.has(meta.testSecret));
				const actions: string[] = [];
				let password: string | undefined;
				let credentialChanged = false;
				if (rotate) {
					password = randomBytes(24).toString("hex");
					credentialChanged = true;
				} else if (existingUrl) {
					const stored = session.passwordFromUrl(existingUrl);
					if (stored) password = stored;
				}
				if (!password) {
					if (roleExists && environment === "test" && testSecretExists) password = undefined;
					else {
						password = randomBytes(24).toString("hex");
						credentialChanged = true;
					}
				}
				if (password) secretsToRedact.push(password);
				if (roleExists && credentialChanged && password && !rotate)
					actions.push("password reset (no stored credential)");
				actions.push(
					...(await session.apply({
						credentialChanged,
						environment,
						exists: roleExists,
						password,
						role,
						rotate,
					})),
				);
				if (rotate && roleExists && password) actions.push("password rotated");

				let url = existingUrl;
				if (password && (rotate || credentialChanged || !url)) {
					url = session.buildUrl(adminUrl, role, password);
					secretsToRedact.push(url);
				}
				if (url) await session.verify(url);

				const written: string[] = [];
				if (url)
					for (const destination of destinations) {
						const current = readDestination(root, destination, meta.urlKey);
						if (current === url) continue;
						writeDestination(root, destination, meta.urlKey, url);
						written.push(destination.file);
					}
				if (environment === "test" && url && (credentialChanged || !testSecretExists)) {
					writeGithubSecret(meta.testSecret, url);
					written.push(`GitHub secret ${meta.testSecret}`);
				}
				if (written.length) actions.push(`wrote ${written.join(", ")}`);
				messages.push(
					`${meta.label} ${role} (${environment}): ${actions.length ? actions.join("; ") : "already up to date"}`,
				);
			}
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			throw new Error(redact(message, secretsToRedact));
		} finally {
			await session.close().catch(() => undefined);
		}
	}
	return { messages };
}

export function parseProvisionArgs(args: string[]) {
	let rotate = false;
	const adminUrlEnvs: Partial<Record<ServiceId, string>> = {};
	const rotateEnvironments: Environment[] = [];
	for (let index = 0; index < args.length; index++) {
		const arg = args[index] as string;
		if (arg === "--rotate") {
			rotate = true;
			while (index + 1 < args.length && !(args[index + 1] as string).startsWith("-")) {
				const name = args[++index] as string;
				if (!(ENVIRONMENTS as readonly string[]).includes(name))
					throw new Error(`unknown environment for --rotate: ${name}`);
				rotateEnvironments.push(name as Environment);
			}
		} else if (arg === "--admin-url-env" || arg.startsWith("--admin-url-env=")) {
			const value = arg === "--admin-url-env" ? args[++index] : arg.slice("--admin-url-env=".length);
			if (!value) throw new Error("--admin-url-env needs [service=]NAME");
			const [first, second] = value.split("=");
			if (second === undefined) {
				adminUrlEnvs.postgres = first;
			} else {
				if (!(SERVICE_IDS as readonly string[]).includes(first as string))
					throw new Error(`unknown service for --admin-url-env: ${first}`);
				adminUrlEnvs[first as ServiceId] = second;
			}
		} else throw new Error(`unknown option: ${arg}`);
	}
	return {
		adminUrlEnvs,
		rotate: rotate && rotateEnvironments.length === 0,
		rotateEnvironments,
	};
}

async function main() {
	const root = resolve(import.meta.dir, "..");
	const args = process.argv.slice(2);
	const command = args[0] === "status" ? "status" : "provision";
	if (command === "status") {
		const missing = missingDestinations(root);
		if (!missing.length) {
			console.log("Service credentials are present in every destination.");
			return 0;
		}
		for (const item of missing)
			console.log(`${item.service} ${item.environment}: missing ${item.destinations.join(", ")}`);
		return 1;
	}
	const optionArgs = args[0] === "provision" ? args.slice(1) : args;
	if (optionArgs[0] && !optionArgs[0].startsWith("-")) {
		console.error(
			"Usage: bun run services:provision [status | provision [--rotate [prod|staging|dev|test...]] [--admin-url-env [service=]NAME]]",
		);
		return 2;
	}
	if (Bun.which("sops") === null) {
		console.error("services:provision: `sops` is not installed.");
		return 1;
	}
	const { adminUrlEnvs, rotate, rotateEnvironments } = parseProvisionArgs(optionArgs);
	const adminUrls: Partial<Record<ServiceId, string>> = {};
	for (const service of enabledServices(root)) {
		const meta = SERVICES[service];
		const input =
			(adminUrlEnvs[service] ? `$${adminUrlEnvs[service]}` : undefined) ??
			process.env[meta.adminEnv] ??
			(await ask(`[${service}] ${meta.label} admin URL (or $NAME of an environment variable):`, {
				erase: true,
			}));
		const resolved = resolveAdminUrl(input);
		if (!resolved) {
			console.error(
				`services:provision: provide the ${meta.label} admin URL in ${meta.adminEnv}, a $NAME, or run it interactively on \`bun run onboard\`.`,
			);
			return 2;
		}
		adminUrls[service] = resolved;
	}
	const { messages } = await provisionServices({
		adminUrls,
		root,
		rotate,
		rotateEnvironments,
	});
	for (const message of messages) console.log(message);
	return 0;
}

if (import.meta.main) process.exit(await main());
