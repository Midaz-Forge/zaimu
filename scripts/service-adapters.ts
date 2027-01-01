import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RedisClient, SQL } from "bun";
import type { Admin, KafkaConfig, SASLOptions } from "kafkajs";
import type { MongoClient } from "mongodb";

export const ENVIRONMENTS = ["prod", "staging", "dev", "test"] as const;
export type Environment = (typeof ENVIRONMENTS)[number];

export const SERVICE_IDS = ["postgres", "mongodb", "redis", "rabbitmq", "kafka"] as const;
export type ServiceId = (typeof SERVICE_IDS)[number];

export interface ServiceMeta {
	adminEnv: string;
	id: ServiceId;
	label: string;
	testSecret: string;
	urlKey: string;
}

export const SERVICES: Record<ServiceId, ServiceMeta> = {
	kafka: {
		adminEnv: "KAFKA_ADMIN_URL",
		id: "kafka",
		label: "Kafka",
		testSecret: "KAFKA_TEST_URL",
		urlKey: "KAFKA_URL",
	},
	mongodb: {
		adminEnv: "MONGODB_ADMIN_URL",
		id: "mongodb",
		label: "MongoDB",
		testSecret: "MONGODB_TEST_URL",
		urlKey: "MONGODB_URL",
	},
	postgres: {
		adminEnv: "POSTGRES_ADMIN_URL",
		id: "postgres",
		label: "PostgreSQL",
		testSecret: "DATABASE_TEST_URL",
		urlKey: "DATABASE_URL",
	},
	rabbitmq: {
		adminEnv: "RABBITMQ_ADMIN_URL",
		id: "rabbitmq",
		label: "RabbitMQ",
		testSecret: "RABBITMQ_TEST_URL",
		urlKey: "RABBITMQ_URL",
	},
	redis: {
		adminEnv: "REDIS_ADMIN_URL",
		id: "redis",
		label: "Redis",
		testSecret: "REDIS_TEST_URL",
		urlKey: "REDIS_URL",
	},
};

export function serviceUsername(service: ServiceId, url: string): string {
	if (service === "kafka") return parseKafkaUrl(url).username ?? "";
	try {
		return decodeURIComponent(new URL(url).username);
	} catch {
		return "";
	}
}

export function servicePassword(service: ServiceId, url: string): string {
	if (service === "kafka") return parseKafkaUrl(url).password ?? "";
	try {
		return decodeURIComponent(new URL(url).password);
	} catch {
		return "";
	}
}

export interface ProvisionEntry {
	credentialChanged: boolean;
	environment: Environment;
	exists: boolean;
	password: string | undefined;
	role: string;
	rotate: boolean;
}

export interface ServiceSession {
	apply(entry: ProvisionEntry): Promise<string[]>;
	close(): Promise<void>;
	existing(roles: string[]): Promise<Set<string>>;
	passwordFromUrl(url: string): string;
	usernameFromUrl(url: string): string;
	verify(url: string): Promise<void>;
	buildUrl(adminUrl: string, role: string, password: string): string;
}

export interface ServiceAdapter {
	connect(adminUrl: string): Promise<ServiceSession>;
	meta: ServiceMeta;
}

// --- PostgreSQL ----------------------------------------------------------------------------------------------------------------

export interface RoleRow {
	bypassrls: boolean;
	createdb: boolean;
	createrole: boolean;
	superuser: boolean;
}

export interface PostgresAdmin {
	close(): Promise<void>;
	execute(sql: string): Promise<void>;
	executeInDatabase(database: string, sql: string): Promise<void>;
	existingDatabases(names: string[]): Promise<Map<string, string>>;
	existingRoles(names: string[]): Promise<Map<string, RoleRow>>;
	verify(url: string): Promise<void>;
}

interface SqlClient {
	close(): Promise<void>;
	unsafe(query: string, values?: unknown[]): Promise<unknown>;
}

const sqlClient = (url: string) => new SQL(url) as unknown as SqlClient;

/** Cluster administration connects to the maintenance database, whatever database the admin URL names (e.g. local dev). */
export function postgresMaintenanceUrl(adminUrl: string) {
	const url = new URL(adminUrl);
	url.pathname = "/postgres";
	return url.toString();
}

export function bunPostgresAdmin(adminUrl: string): PostgresAdmin {
	const admin = sqlClient(postgresMaintenanceUrl(adminUrl));
	const clients = new Set<SqlClient>([admin]);
	const databaseUrl = (database: string) => {
		const url = new URL(adminUrl);
		url.pathname = `/${database}`;
		return url.toString();
	};
	return {
		async close() {
			for (const client of clients) await client.close().catch(() => undefined);
		},
		async execute(statement) {
			await admin.unsafe(statement);
		},
		async executeInDatabase(database, statement) {
			const client = sqlClient(databaseUrl(database));
			clients.add(client);
			try {
				await client.unsafe(statement);
			} finally {
				clients.delete(client);
				await client.close().catch(() => undefined);
			}
		},
		async existingDatabases(names) {
			const rows = (await admin.unsafe(
				"SELECT datname, pg_get_userbyid(datdba) AS owner FROM pg_database WHERE datname = ANY($1)",
				[names],
			)) as { datname: string; owner: string }[];
			return new Map(rows.map(row => [row.datname, row.owner]));
		},
		async existingRoles(names) {
			const rows = (await admin.unsafe(
				"SELECT rolname, rolsuper, rolcreatedb, rolcreaterole, rolbypassrls FROM pg_roles WHERE rolname = ANY($1)",
				[names],
			)) as {
				rolbypassrls: boolean;
				rolcreatedb: boolean;
				rolcreaterole: boolean;
				rolname: string;
				rolsuper: boolean;
			}[];
			return new Map(
				rows.map(row => [
					row.rolname,
					{
						bypassrls: row.rolbypassrls,
						createdb: row.rolcreatedb,
						createrole: row.rolcreaterole,
						superuser: row.rolsuper,
					},
				]),
			);
		},
		async verify(url) {
			const client = sqlClient(url);
			try {
				await client.unsafe("SELECT 1");
			} finally {
				await client.close().catch(() => undefined);
			}
		},
	};
}

const quoteIdentifier = (name: string) => `"${name.replaceAll('"', '""')}"`;
const quoteLiteral = (value: string) => `'${value.replaceAll("'", "''")}'`;
const attributes = (createdb: boolean) =>
	`LOGIN NOSUPERUSER ${createdb ? "CREATEDB" : "NOCREATEDB"} NOCREATEROLE NOBYPASSRLS`;

export class PostgresSession implements ServiceSession {
	private readonly admin: PostgresAdmin;
	private readonly adminUrl: string;
	private databaseOwners = new Map<string, string>();
	private knownRoles = new Set<string>();
	private roleRows = new Map<string, RoleRow>();

	constructor(adminUrl: string, admin = bunPostgresAdmin(adminUrl)) {
		this.admin = admin;
		this.adminUrl = adminUrl;
	}

	async existing(roles: string[]) {
		this.roleRows = await this.admin.existingRoles(roles);
		this.databaseOwners = await this.admin.existingDatabases(roles);
		this.knownRoles = new Set(this.roleRows.keys());
		return this.knownRoles;
	}

	async apply(entry: ProvisionEntry) {
		const { environment, role } = entry;
		const createdb = environment === "test";
		const actions: string[] = [];
		const roleRow = this.roleRows.get(role);
		if (!roleRow) {
			if (!entry.password) throw new Error(`${role}: a password is needed to create a role`);
			await this.admin.execute(
				`CREATE ROLE ${quoteIdentifier(role)} WITH ${attributes(createdb)} PASSWORD ${quoteLiteral(entry.password)}`,
			);
			this.knownRoles.add(role);
			actions.push("role created");
		} else {
			const changedAttributes =
				roleRow.superuser || roleRow.createdb !== createdb || roleRow.createrole || roleRow.bypassrls;
			if (changedAttributes) {
				await this.admin.execute(`ALTER ROLE ${quoteIdentifier(role)} WITH ${attributes(createdb)}`);
				actions.push("role attributes enforced");
			}
			if (entry.password && entry.credentialChanged)
				await this.admin.execute(
					`ALTER ROLE ${quoteIdentifier(role)} WITH PASSWORD ${quoteLiteral(entry.password)}`,
				);
		}

		const owner = this.databaseOwners.get(role);
		if (!owner) {
			await this.admin.execute(
				`CREATE DATABASE ${quoteIdentifier(role)} OWNER ${quoteIdentifier(role)}`,
			);
			actions.push("database created");
		} else if (owner !== role) {
			throw new Error(`database ${role} exists but is owned by ${owner}; refusing to change its owner`);
		}
		await this.admin.execute(`REVOKE ALL ON DATABASE ${quoteIdentifier(role)} FROM PUBLIC`);
		for (const other of this.knownRoles)
			if (other !== role)
				await this.admin.execute(
					`REVOKE ALL ON DATABASE ${quoteIdentifier(role)} FROM ${quoteIdentifier(other)}`,
				);
		await this.admin.executeInDatabase(role, "REVOKE ALL ON SCHEMA public FROM PUBLIC");
		if (environment === "test")
			await this.admin.execute(`GRANT CONNECT ON DATABASE postgres TO ${quoteIdentifier(role)}`);
		return actions;
	}

	buildUrl(_adminUrl: string, role: string, password: string) {
		const target = new URL(this.adminUrl);
		target.username = role;
		target.password = password;
		target.pathname = `/${role}`;
		return target.toString();
	}

	usernameFromUrl(url: string) {
		return decodeURIComponent(new URL(url).username);
	}

	passwordFromUrl(url: string) {
		return decodeURIComponent(new URL(url).password);
	}

	async verify(url: string) {
		await this.admin.verify(url);
	}

	async close() {
		await this.admin.close();
	}
}

// --- Redis ---------------------------------------------------------------------------------------------------------------------

interface RedisLike {
	close(): unknown;
	send(command: string, args: string[]): Promise<unknown>;
}

const redisClient = (url: string) => new RedisClient(url) as unknown as RedisLike;

const closeRedis = async (client: RedisLike) => {
	try {
		await Promise.resolve(client.close());
	} catch {
		// already closed
	}
};

export class RedisSession implements ServiceSession {
	private readonly admin: RedisLike;
	private readonly adminUrl: string;
	private existingUsers = new Set<string>();

	constructor(adminUrl: string) {
		this.admin = redisClient(adminUrl);
		this.adminUrl = adminUrl;
	}

	async existing(roles: string[]) {
		const users = (await this.admin.send("ACL", ["USERS"])) as unknown;
		const names = Array.isArray(users) ? users.map(String) : [];
		this.existingUsers = new Set(roles.filter(role => names.includes(role)));
		return this.existingUsers;
	}

	async apply(entry: ProvisionEntry) {
		const actions: string[] = [];
		if (!entry.exists && !entry.password)
			throw new Error(`${entry.role}: a password is needed to create a Redis user`);
		if (entry.password)
			await this.admin.send("ACL", [
				"SETUSER",
				entry.role,
				"reset",
				"on",
				`>${entry.password}`,
				"~*",
				"+@all",
			]);
		if (!entry.exists) actions.push("user created");
		return actions;
	}

	buildUrl(_adminUrl: string, role: string, password: string) {
		const target = new URL(this.adminUrl);
		target.username = role;
		target.password = password;
		return target.toString();
	}

	usernameFromUrl(url: string) {
		return decodeURIComponent(new URL(url).username);
	}

	passwordFromUrl(url: string) {
		return decodeURIComponent(new URL(url).password);
	}

	async verify(url: string) {
		const client = redisClient(url);
		try {
			await client.send("PING", []);
		} finally {
			await closeRedis(client);
		}
	}

	async close() {
		await closeRedis(this.admin);
	}
}

// --- RabbitMQ ------------------------------------------------------------------------------------------------------------------

const encodePath = (value: string) => encodeURIComponent(value);

/** Candidate HTTP(S) roots of the RabbitMQ management API for an amqp(s) or http(s) admin URL. */
export function rabbitManagementUrls(adminUrl: string): string[] {
	const parsed = new URL(adminUrl);
	if (parsed.protocol === "http:" || parsed.protocol === "https:") return [parsed.origin];
	if (parsed.protocol !== "amqp:" && parsed.protocol !== "amqps:")
		throw new Error("RabbitMQ admin URL must use amqp(s):// or http(s)://");
	const secure = parsed.protocol === "amqps:";
	const scheme = secure ? "https:" : "http:";
	const candidates: string[] = [];
	const add = (value: string) => {
		try {
			const origin = new URL(value).origin;
			if (!candidates.includes(origin)) candidates.push(origin);
		} catch {
			// ignore an invalid override; the other candidates still apply
		}
	};
	const managementUrl = parsed.searchParams.get("managementUrl");
	if (managementUrl) add(managementUrl);
	const managementPort = parsed.searchParams.get("managementPort");
	if (managementPort) add(`${scheme}//${parsed.hostname}:${managementPort}`);
	add(`https://${parsed.hostname}`);
	const standard = secure ? "15671" : "15672";
	const port = parsed.port;
	if (port === "5672") add(`${scheme}//${parsed.hostname}:${standard}`);
	else if (port === "5671") add(`https://${parsed.hostname}:15671`);
	else {
		if (port) add(`${scheme}//${parsed.hostname}:${port}`);
		add(`${scheme}//${parsed.hostname}:${standard}`);
	}
	return candidates;
}

export class RabbitMqSession implements ServiceSession {
	private readonly adminUrl: string;
	private readonly authorization: string;
	private readonly candidates: string[];
	private readonly fetchImpl: typeof fetch;
	private base: string | undefined;

	constructor(adminUrl: string, fetchImpl: typeof fetch = fetch) {
		this.adminUrl = adminUrl;
		this.fetchImpl = fetchImpl;
		this.candidates = rabbitManagementUrls(adminUrl);
		const parsed = new URL(adminUrl);
		this.authorization = `Basic ${btoa(`${decodeURIComponent(parsed.username)}:${decodeURIComponent(parsed.password)}`)}`;
	}

	private async resolveBase() {
		if (this.base) return this.base;
		for (const candidate of this.candidates) {
			let response: Response;
			try {
				response = await this.fetchImpl(`${candidate}/api/overview`, {
					headers: { authorization: this.authorization },
					signal: AbortSignal.timeout(5000),
				});
			} catch {
				continue;
			}
			if (response.status === 401 || response.status === 403)
				throw new Error("RabbitMQ management API rejected the admin credentials");
			if (response.ok) {
				this.base = candidate;
				return candidate;
			}
		}
		throw new Error(
			`RabbitMQ management API is not reachable at ${this.candidates.join(", ")}; set RABBITMQ_ADMIN_URL to its http(s) URL or add ?managementUrl=...`,
		);
	}

	private async request(method: string, path: string, body?: unknown, allow404 = false) {
		const base = await this.resolveBase();
		const response = await this.fetchImpl(`${base}${path}`, {
			body: body === undefined ? undefined : JSON.stringify(body),
			headers: {
				authorization: this.authorization,
				...(body === undefined ? {} : { "content-type": "application/json" }),
			},
			method,
		});
		if (allow404 && response.status === 404) return undefined;
		if (!response.ok) throw new Error(`RabbitMQ management API ${method} ${path}: ${response.status}`);
		return response;
	}

	async existing(roles: string[]) {
		const response = await this.request("GET", "/api/users");
		const users = (await response?.json()) as { name: string }[];
		return new Set(users.map(user => user.name).filter(name => roles.includes(name)));
	}

	async apply(entry: ProvisionEntry) {
		const { role } = entry;
		const actions: string[] = [];
		const vhostPath = `/api/vhosts/${encodePath(role)}`;
		if (!(await this.request("GET", vhostPath, undefined, true))) {
			await this.request("PUT", vhostPath);
			actions.push("vhost created");
		}
		if (!entry.exists) {
			if (!entry.password) throw new Error(`${role}: a password is needed to create a RabbitMQ user`);
			await this.request("PUT", `/api/users/${encodePath(role)}`, {
				password: entry.password,
				tags: entry.environment === "test" ? "management" : "",
			});
			actions.push("user created");
		} else if (entry.password && entry.credentialChanged) {
			await this.request("PUT", `/api/users/${encodePath(role)}`, {
				password: entry.password,
				tags: entry.environment === "test" ? "management" : "",
			});
		}
		await this.request("PUT", `/api/permissions/${encodePath(role)}/${encodePath(role)}`, {
			configure: ".*",
			read: ".*",
			write: ".*",
		});
		return actions;
	}

	buildUrl(_adminUrl: string, role: string, password: string) {
		const admin = new URL(this.adminUrl);
		const secure = admin.protocol === "https:" || admin.protocol === "amqps:";
		const amqpPort = secure ? "5671" : "5672";
		const target = new URL(`${secure ? "amqps" : "amqp"}://localhost`);
		target.username = role;
		target.password = password;
		target.hostname = admin.hostname;
		target.port = admin.port === "15671" || admin.port === "15672" ? amqpPort : admin.port || amqpPort;
		target.pathname = `/${encodePath(role)}`;
		return target.toString();
	}

	usernameFromUrl(url: string) {
		return decodeURIComponent(new URL(url).username);
	}

	passwordFromUrl(url: string) {
		return decodeURIComponent(new URL(url).password);
	}

	async verify(url: string) {
		const { default: amqp } = await import("amqplib");
		const connection = await amqp.connect(url);
		await connection.close();
	}

	async close() {}
}

// --- MongoDB -------------------------------------------------------------------------------------------------------------------

export class MongoSession implements ServiceSession {
	private admin: MongoClient | undefined;
	private readonly adminUrl: string;

	constructor(adminUrl: string) {
		this.adminUrl = adminUrl;
	}

	private async client() {
		if (!this.admin) {
			const { MongoClient } = await import("mongodb");
			this.admin = new MongoClient(this.adminUrl);
		}
		return this.admin;
	}

	async existing(roles: string[]) {
		const client = await this.client();
		const found = new Set<string>();
		for (const role of roles) {
			try {
				const result = (await client.db("admin").command({
					usersInfo: { db: role, user: role },
				})) as { users?: unknown[] };
				if (result.users?.length) found.add(role);
			} catch (error) {
				const code = (error as { code?: number }).code;
				if (code !== 11) throw error;
			}
		}
		return found;
	}

	async apply(entry: ProvisionEntry) {
		const { role } = entry;
		const actions: string[] = [];
		const db = (await this.client()).db(role);
		const roles = [{ db: role, role: "dbOwner" }];
		if (!entry.exists) {
			if (!entry.password) throw new Error(`${role}: a password is needed to create a MongoDB user`);
			await db.command({ createUser: role, pwd: entry.password, roles });
			actions.push("user and database created");
		} else if (entry.password && entry.credentialChanged) {
			await db.command({ pwd: entry.password, roles, updateUser: role });
		}
		return actions;
	}

	buildUrl(_adminUrl: string, role: string, password: string) {
		const target = new URL(this.adminUrl);
		target.username = role;
		target.password = password;
		target.pathname = `/${encodeURIComponent(role)}`;
		target.searchParams.set("authSource", role);
		return target.toString();
	}

	usernameFromUrl(url: string) {
		return decodeURIComponent(new URL(url).username);
	}

	passwordFromUrl(url: string) {
		return decodeURIComponent(new URL(url).password);
	}

	async verify(url: string) {
		const { MongoClient } = await import("mongodb");
		const client = new MongoClient(url, { serverSelectionTimeoutMS: 5000 });
		try {
			await client.connect();
			await client.db().command({ ping: 1 });
		} finally {
			await client.close().catch(() => undefined);
		}
	}

	async close() {
		await this.admin?.close().catch(() => undefined);
	}
}

// --- Kafka ---------------------------------------------------------------------------------------------------------------------

export interface ParsedKafkaUrl {
	brokers: string[];
	mechanism: string;
	password?: string;
	protocol: string;
	query: string;
	username?: string;
}

export function parseKafkaUrl(input: string): ParsedKafkaUrl {
	if (!input.startsWith("kafka://")) throw new Error("Kafka URLs must start with kafka://");
	const rest = input.slice("kafka://".length);
	const queryIndex = rest.indexOf("?");
	const authority = queryIndex === -1 ? rest : rest.slice(0, queryIndex);
	const query = queryIndex === -1 ? "" : rest.slice(queryIndex + 1);
	const at = authority.lastIndexOf("@");
	const credentials = at === -1 ? undefined : authority.slice(0, at);
	const brokers = (at === -1 ? authority : authority.slice(at + 1))
		.split(",")
		.map(host => host.trim())
		.filter(Boolean);
	if (!brokers.length) throw new Error("Kafka URL has no brokers");
	let username: string | undefined;
	let password: string | undefined;
	if (credentials !== undefined) {
		const colon = credentials.indexOf(":");
		if (colon === -1) throw new Error("Kafka URL credentials must be user:password");
		username = decodeURIComponent(credentials.slice(0, colon));
		password = decodeURIComponent(credentials.slice(colon + 1));
	}
	const params = new URLSearchParams(query);
	const protocol = (
		params.get("securityProtocol") ?? (params.get("ssl") === "false" ? "SASL_PLAINTEXT" : "SASL_SSL")
	).toUpperCase();
	const mechanism = (params.get("saslMechanism") ?? "SCRAM-SHA-256").toUpperCase();
	return { brokers, mechanism, password, protocol, query, username };
}

export function buildKafkaUrl(adminUrl: string, role: string, password: string) {
	const parsed = parseKafkaUrl(adminUrl);
	return `kafka://${encodeURIComponent(role)}:${encodeURIComponent(password)}@${parsed.brokers.join(",")}${parsed.query ? `?${parsed.query}` : ""}`;
}

function kafkaConfig(parsed: ParsedKafkaUrl, username?: string, password?: string): KafkaConfig {
	const ssl = parsed.protocol.includes("SSL") && !parsed.protocol.includes("PLAINTEXT");
	const sasl =
		username !== undefined && parsed.protocol.includes("SASL")
			? ({
					mechanism: parsed.mechanism.toLowerCase().replaceAll("_", "-"),
					password: password ?? "",
					username,
				} as SASLOptions)
			: undefined;
	return { brokers: parsed.brokers, sasl, ssl };
}

async function kafkaClient(parsed: ParsedKafkaUrl, username?: string, password?: string) {
	const { Kafka, logLevel } = await import("kafkajs");
	return new Kafka({ ...kafkaConfig(parsed, username, password), logLevel: logLevel.NOTHING });
}

const jaasEscape = (value: string) => value.replaceAll("\\", "\\\\").replaceAll('"', '\\"');

function kafkaCommandConfig(parsed: ParsedKafkaUrl) {
	if (!parsed.username) return undefined;
	if (!/^SCRAM-SHA-(256|512)$/.test(parsed.mechanism))
		throw new Error(`unsupported Kafka SASL mechanism: ${parsed.mechanism}`);
	const directory = mkdtempSync(join(tmpdir(), "zaimu-kafka-"));
	const path = join(directory, "admin.properties");
	const lines = [
		`security.protocol=${parsed.protocol}`,
		`sasl.mechanism=${parsed.mechanism}`,
		`sasl.jaas.config=org.apache.kafka.common.security.scram.ScramLoginModule required username="${jaasEscape(parsed.username)}" password="${jaasEscape(parsed.password ?? "")}";`,
		"",
	];
	writeFileSync(path, lines.join("\n"), { mode: 0o600 });
	return { cleanup: () => rmSync(directory, { force: true, recursive: true }), path };
}

function kafkaConfigsBinary() {
	const binary =
		process.env.KAFKA_CONFIGS_BIN ?? Bun.which("kafka-configs") ?? Bun.which("kafka-configs.sh");
	if (!binary) throw new Error("Kafka provisioning needs kafka-configs (set KAFKA_CONFIGS_BIN)");
	return binary;
}

async function kafkaConfigs(parsed: ParsedKafkaUrl, args: string[]) {
	const config = kafkaCommandConfig(parsed);
	const command = [
		kafkaConfigsBinary(),
		"--bootstrap-server",
		parsed.brokers.join(","),
		...(config ? ["--command-config", config.path] : []),
		...args,
	];
	try {
		const child = Bun.spawn(command, {
			env: process.env,
			stderr: "pipe",
			stdout: "pipe",
			timeout: 60_000,
		});
		const [stdout, stderr, code] = await Promise.all([
			new Response(child.stdout).text(),
			new Response(child.stderr).text(),
			child.exited,
		]);
		if (code) throw new Error(`kafka-configs failed: ${stderr.trim().split("\n")[0]}`);
		return stdout;
	} finally {
		config?.cleanup();
	}
}

/**
 * Topics and groups are named `<role>.<name>`. The separator is part of the prefix because production's role is the bare project
 * name: without it, `app` would also reach the topics of `app_staging` and `app_dev`.
 */
export async function kafkaAcls(role: string) {
	const { AclOperationTypes, AclPermissionTypes, AclResourceTypes, ResourcePatternTypes } =
		await import("kafkajs");
	const common = {
		host: "*",
		operation: AclOperationTypes.ALL,
		permissionType: AclPermissionTypes.ALLOW,
		principal: `User:${role}`,
		resourceName: `${role}.`,
		resourcePatternType: ResourcePatternTypes.PREFIXED,
	} as const;
	return [
		{ ...common, resourceType: AclResourceTypes.TOPIC },
		{ ...common, resourceType: AclResourceTypes.GROUP },
	];
}

export class KafkaSession implements ServiceSession {
	private readonly adminUrl: string;
	private readonly parsed: ParsedKafkaUrl;
	private admin: Admin | undefined;

	constructor(adminUrl: string) {
		this.adminUrl = adminUrl;
		this.parsed = parseKafkaUrl(adminUrl);
	}

	private async kafkaAdmin() {
		if (this.admin) return this.admin;
		const kafka = await kafkaClient(this.parsed, this.parsed.username, this.parsed.password);
		const admin = kafka.admin();
		await admin.connect();
		this.admin = admin;
		return admin;
	}

	async existing(roles: string[]) {
		const output = await kafkaConfigs(this.parsed, ["--describe", "--entity-type", "users"]);
		const names = new Set<string>();
		for (const match of output.matchAll(/(?:^|\n)User:\s*(\S+)/g)) names.add(match[1] as string);
		for (const match of output.matchAll(/configs for user\s+(\S+)/gi)) names.add(match[1] as string);
		return new Set(roles.filter(role => names.has(role)));
	}

	async apply(entry: ProvisionEntry) {
		const { role } = entry;
		const actions: string[] = [];
		if (!entry.exists && !entry.password)
			throw new Error(`${role}: a password is needed to create a Kafka user`);
		if (entry.password && (!entry.exists || entry.credentialChanged)) {
			await kafkaConfigs(this.parsed, [
				"--alter",
				"--add-config",
				`${this.parsed.mechanism}=[password=${entry.password}]`,
				"--entity-type",
				"users",
				"--entity-name",
				role,
			]);
			if (!entry.exists) actions.push("user created");
		}
		const admin = await this.kafkaAdmin();
		for (const acl of await kafkaAcls(role)) {
			const existing = await admin.describeAcls({
				host: acl.host,
				operation: acl.operation,
				permissionType: acl.permissionType,
				principal: acl.principal,
				resourceName: acl.resourceName,
				resourcePatternType: acl.resourcePatternType,
				resourceType: acl.resourceType,
			});
			const present = existing.resources.some(resource =>
				resource.acls.some(
					rule =>
						rule.host === acl.host &&
						rule.operation === acl.operation &&
						rule.permissionType === acl.permissionType &&
						rule.principal === acl.principal,
				),
			);
			if (!present) {
				await admin.createAcls({ acl: [acl] });
				actions.push("acl created");
			}
		}
		return actions;
	}

	buildUrl(_adminUrl: string, role: string, password: string) {
		return buildKafkaUrl(this.adminUrl, role, password);
	}

	usernameFromUrl(url: string) {
		return parseKafkaUrl(url).username ?? "";
	}

	passwordFromUrl(url: string) {
		return parseKafkaUrl(url).password ?? "";
	}

	async verify(url: string) {
		const parsed = parseKafkaUrl(url);
		const kafka = await kafkaClient(parsed, parsed.username, parsed.password);
		const admin = kafka.admin();
		try {
			await admin.connect();
		} finally {
			await admin.disconnect().catch(() => undefined);
		}
	}

	async close() {
		await this.admin?.disconnect().catch(() => undefined);
		this.admin = undefined;
	}
}

export const ADAPTERS: Record<ServiceId, ServiceAdapter> = {
	kafka: { connect: async url => new KafkaSession(url), meta: SERVICES.kafka },
	mongodb: { connect: async url => new MongoSession(url), meta: SERVICES.mongodb },
	postgres: { connect: async url => new PostgresSession(url), meta: SERVICES.postgres },
	rabbitmq: { connect: async url => new RabbitMqSession(url), meta: SERVICES.rabbitmq },
	redis: { connect: async url => new RedisSession(url), meta: SERVICES.redis },
};
