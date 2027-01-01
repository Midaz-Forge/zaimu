import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
	enabledServices,
	ENVIRONMENTS,
	looksFilled,
	missingDestinations,
	parseProvisionArgs,
	provisionServices,
	resolveAdminUrl,
	roleName,
	setDotenvValue,
	setYamlScalar,
	valueFromDotenv,
	valueFromYaml,
} from "../db-provision";
import {
	buildKafkaUrl,
	kafkaAcls,
	MongoSession,
	parseKafkaUrl,
	type PostgresAdmin,
	postgresMaintenanceUrl,
	PostgresSession,
	rabbitManagementUrls,
	RabbitMqSession,
	RedisSession,
	type ServiceId,
	servicePassword,
	SERVICES,
	type ServiceSession,
	serviceUsername,
} from "../service-adapters";

const available = Boolean(Bun.which("sops") && Bun.which("age-keygen") && Bun.which("git"));
let root = "";
let previousPath = "";
let previousKeyFile: string | undefined;
let namesFile = "";
let valuesFile = "";

const files = [
	{
		format: "yaml" as const,
		path: "infra/secrets/prod.enc.yaml",
		text: 'spec:\n  secretTemplates:\n    - name: zaimu-env\n      stringData:\n        #DATABASE_URL comment\n        DATABASE_URL: ""\n        #RABBITMQ_URL comment\n        RABBITMQ_URL: ""\n        #REDIS_URL comment\n        REDIS_URL: ""\n',
	},
	{
		format: "yaml" as const,
		path: ".github/secrets/prod.enc.yaml",
		text: '#DATABASE_URL comment\nDATABASE_URL: ""\n',
	},
	{
		format: "yaml" as const,
		path: "infra/secrets/staging.enc.yaml",
		text: 'spec:\n  secretTemplates:\n    - name: zaimu-env\n      stringData:\n        #DATABASE_URL comment\n        DATABASE_URL: ""\n        #RABBITMQ_URL comment\n        RABBITMQ_URL: ""\n        #REDIS_URL comment\n        REDIS_URL: ""\n',
	},
	{
		format: "yaml" as const,
		path: ".github/secrets/staging.enc.yaml",
		text: '#DATABASE_URL comment\nDATABASE_URL: ""\n',
	},
	{
		format: "dotenv" as const,
		path: "backend/dev.enc.env",
		text: "#DATABASE_URL comment\nDATABASE_URL=\n#RABBITMQ_URL comment\nRABBITMQ_URL=\n#REDIS_URL comment\nREDIS_URL=\n",
	},
	{
		format: "dotenv" as const,
		path: "packages/sql/dev.enc.env",
		text: "#DATABASE_URL comment\nDATABASE_URL=\n",
	},
];

function run(command: string[], env: Record<string, string> = {}, stdin?: string) {
	const result = Bun.spawnSync(command, {
		cwd: root,
		env: { ...process.env, ...env },
		stderr: "pipe",
		stdin: stdin === undefined ? undefined : Buffer.from(stdin),
		stdout: "pipe",
	});
	return {
		code: result.exitCode,
		out: result.stdout.toString(),
		text: `${result.stdout}${result.stderr}`,
	};
}

function write(path: string, text: string) {
	mkdirSync(dirname(join(root, path)), { recursive: true });
	writeFileSync(join(root, path), text);
}

function encrypt(file: string, format: "dotenv" | "yaml", plaintext: string) {
	const result = run(
		[
			"sops",
			"encrypt",
			"--filename-override",
			file,
			"--input-type",
			format,
			"--output-type",
			format,
			"/dev/stdin",
		],
		{},
		plaintext,
	);
	if (result.code !== 0) throw new Error(result.text);
	write(file, result.out);
}

function decrypt(file: string) {
	const result = run(["sops", "decrypt", file]);
	if (result.code !== 0) throw new Error(result.text);
	return result.out;
}

const urlFor: Record<ServiceId, (role: string, password: string) => string> = {
	kafka: (role, password) =>
		`kafka://${role}:${password}@kafka:9092?securityProtocol=SASL_SSL&saslMechanism=SCRAM-SHA-256`,
	mongodb: (role, password) => `mongodb://${role}:${password}@mongo:27017/${role}?authSource=${role}`,
	postgres: (role, password) => `postgresql://${role}:${password}@db:5432/${role}`,
	rabbitmq: (role, password) => `amqp://${role}:${password}@broker:5672/${role}`,
	redis: (role, password) => `redis://${role}:${password}@cache:6379/${role}`,
};

function fakeAdapter(service: ServiceId) {
	const seen = {
		adminUrl: "",
		applied: [] as Parameters<ServiceSession["apply"]>[0][],
		closed: 0,
		verified: [] as string[],
	};
	const existing = new Set<string>();
	const session: ServiceSession = {
		async apply(entry) {
			seen.applied.push(entry);
			if (!entry.exists) {
				existing.add(entry.role);
				return [`${service} role created`];
			}
			return [];
		},
		buildUrl: (_adminUrl, role, password) => urlFor[service](role, password),
		async close() {
			seen.closed++;
		},
		async existing(roles) {
			return new Set(roles.filter(role => existing.has(role)));
		},
		passwordFromUrl: url => servicePassword(service, url),
		usernameFromUrl: url => serviceUsername(service, url),
		async verify(url) {
			seen.verified.push(url);
		},
	};
	return {
		adapter: {
			connect: async (adminUrl: string) => {
				seen.adminUrl = adminUrl;
				return session;
			},
			meta: SERVICES[service],
		},
		existing,
		seen,
	};
}

class FakePostgresAdmin implements PostgresAdmin {
	databases = new Map<string, string>();
	statements: string[] = [];
	inDatabase: { database: string; sql: string }[] = [];
	roles = new Map<
		string,
		{ bypassrls: boolean; createdb: boolean; createrole: boolean; superuser: boolean }
	>();
	verified: string[] = [];
	closed = false;
	async close() {
		this.closed = true;
	}
	async execute(sql: string) {
		this.statements.push(sql);
		const role = /^CREATE ROLE "([^"]+)" WITH/.exec(sql)?.[1];
		if (role)
			this.roles.set(role, {
				bypassrls: false,
				createdb: /WITH LOGIN NOSUPERUSER CREATEDB /.test(sql),
				createrole: false,
				superuser: false,
			});
		const altered = /^ALTER ROLE "([^"]+)" WITH/.exec(sql)?.[1];
		if (altered && /WITH LOGIN NOSUPERUSER (?:NO)?CREATEDB NOCREATEROLE/.test(sql)) {
			const current = this.roles.get(altered);
			if (current)
				this.roles.set(altered, {
					...current,
					createdb: /WITH LOGIN NOSUPERUSER CREATEDB /.test(sql),
				});
		}
		const database = /^CREATE DATABASE "([^"]+)" OWNER "([^"]+)"/.exec(sql);
		if (database) this.databases.set(database[1] as string, database[2] as string);
	}
	async executeInDatabase(database: string, sql: string) {
		this.inDatabase.push({ database, sql });
	}
	async existingDatabases(names: string[]) {
		return new Map(
			names
				.filter(name => this.databases.has(name))
				.map(name => [name, this.databases.get(name) as string]),
		);
	}
	async existingRoles(names: string[]) {
		return new Map(names.filter(name => this.roles.has(name)).map(name => [name, this.roles.get(name)!]));
	}
	async verify(url: string) {
		this.verified.push(url);
	}
}

beforeEach(() => {
	if (!available) return;
	root = mkdtempSync(join(tmpdir(), "db-provision-"));
	write("package.json", JSON.stringify({ name: "zaimu" }));
	const key = join(root, "age.txt");
	run(["age-keygen", "-pq=false", "-o", key]);
	const publicKey = run(["age-keygen", "-y", key]).out.trim();
	previousKeyFile = process.env.SOPS_AGE_KEY_FILE;
	process.env.SOPS_AGE_KEY_FILE = key;
	write(".sops.yaml", `creation_rules:\n  - path_regex: .*\n    age: ${publicKey}\n`);
	run(["git", "init", "-q"]);
	run(["git", "remote", "add", "origin", "git@github.com:example/zaimu.git"]);
	for (const file of files) encrypt(file.path, file.format, file.text);
	namesFile = join(root, "gh-names.txt");
	valuesFile = join(root, "gh-values.txt");
	writeFileSync(namesFile, "");
	write(
		"bin/gh",
		`#!/bin/sh
case "$1 $2" in
  "secret list") cat "${namesFile}" ;;
  "secret set")
    name="$3"
    tmp="${root}/gh-value.tmp"
    cat > "$tmp"
    printf '%s=' "$name" >> "${valuesFile}"
    cat "$tmp" >> "${valuesFile}"
    printf '\\n' >> "${valuesFile}"
    echo "$name" >> "${namesFile}"
    ;;
  *) exit 1 ;;
esac
`,
	);
	chmodSync(join(root, "bin/gh"), 0o755);
	previousPath = process.env.PATH ?? "";
	process.env.PATH = `${join(root, "bin")}:${previousPath}`;
});

afterEach(() => {
	if (!available) return;
	process.env.PATH = previousPath;
	if (previousKeyFile === undefined) delete process.env.SOPS_AGE_KEY_FILE;
	else process.env.SOPS_AGE_KEY_FILE = previousKeyFile;
	rmSync(root, { force: true, recursive: true });
});

test("admin URLs accept a literal or $NAME and never print the value", () => {
	expect(valueFromDotenv("DATABASE_URL=\nREDIS_URL=redis://x\n")).toBeUndefined();
	expect(valueFromYaml('DATABASE_URL: ""\nREDIS_URL: redis://x\n')).toBeUndefined();
	expect(resolveAdminUrl("postgresql://admin:secret@localhost/postgres")).toBe(
		"postgresql://admin:secret@localhost/postgres",
	);
	expect(resolveAdminUrl("$ADMIN", { ADMIN: "postgresql://x:y@host/db" })).toBe("postgresql://x:y@host/db");
	expect(() => resolveAdminUrl("$ADMIN", {})).toThrow("$ADMIN is not set");
	expect(resolveAdminUrl("  ")).toBeUndefined();
});

test("dotenv and YAML helpers read, replace, detect and keep comments without printing values", () => {
	expect(looksFilled("DATABASE_URL=\n")).toBe(false);
	expect(looksFilled("DATABASE_URL=ENC[x]\n")).toBe(true);
	expect(looksFilled('DATABASE_URL: ""\n')).toBe(false);
	expect(looksFilled("DATABASE_URL: ENC[x]\n")).toBe(true);
	expect(valueFromDotenv("A=1\nDATABASE_URL='postgresql://a:b@host/db'\n")).toBe(
		"postgresql://a:b@host/db",
	);
	expect(valueFromYaml('DATABASE_URL: "postgresql://a:b@host/db"\n')).toBe("postgresql://a:b@host/db");
	const yaml = 'stringData:\n  API_URL: ""\n  DATABASE_URL: ""\n';
	expect(setYamlScalar(yaml, "DATABASE_URL", "postgresql://a:b@host/db")).toBe(
		'stringData:\n  API_URL: ""\n  DATABASE_URL: "postgresql://a:b@host/db"\n',
	);
	expect(() => setYamlScalar("A: 1\n", "DATABASE_URL", "x")).toThrow("exactly one");
	expect(setDotenvValue("#keep\nB=2\nA=1\n", "DATABASE_URL", "url")).toBe(
		"#keep\nB=2\nA=1\nDATABASE_URL=url\n",
	);
	expect(setDotenvValue("#keep\nZ=2\n", "B", "1")).toBe("#keep\nB=1\nZ=2\n");
	expect(setDotenvValue("#keep\nA=1\n", "A", "2")).toBe("#keep\nA=2\n");
});

test("provisioning arguments map services and rotation environments", () => {
	expect(parseProvisionArgs([])).toEqual({
		adminUrlEnvs: {},
		rotate: false,
		rotateEnvironments: [],
	});
	expect(parseProvisionArgs(["--rotate"])).toEqual({
		adminUrlEnvs: {},
		rotate: true,
		rotateEnvironments: [],
	});
	expect(
		parseProvisionArgs([
			"--rotate",
			"prod",
			"--admin-url-env",
			"postgres=ADMIN",
			"--admin-url-env=redis=CACHE_ADMIN",
		]),
	).toEqual({
		adminUrlEnvs: { postgres: "ADMIN", redis: "CACHE_ADMIN" },
		rotate: false,
		rotateEnvironments: ["prod"],
	});
	expect(() => parseProvisionArgs(["--rotate", "nope"])).toThrow("unknown environment");
	expect(() => parseProvisionArgs(["--admin-url-env", "nope=ADMIN"])).toThrow("unknown service");
});

test("URL builders and parsers keep the service-specific connection shape", () => {
	expect(postgresMaintenanceUrl("postgresql://hyoretsu:pass@db:5432/hyoretsu?sslmode=require")).toBe(
		"postgresql://hyoretsu:pass@db:5432/postgres?sslmode=require",
	);
	expect(postgresMaintenanceUrl("postgresql://hyoretsu:pass@db:5432")).toBe(
		"postgresql://hyoretsu:pass@db:5432/postgres",
	);
	const postgres = new PostgresSession(
		"postgresql://admin:pass@db:5432/postgres?sslmode=require",
		{} as PostgresAdmin,
	);
	expect(postgres.buildUrl("", "zaimu", "secret")).toBe(
		"postgresql://zaimu:secret@db:5432/zaimu?sslmode=require",
	);
	const redis = new RedisSession("redis://:adminpass@cache:6379/0");
	expect(redis.buildUrl("", "zaimu", "secret")).toBe("redis://zaimu:secret@cache:6379/0");
	const rabbit = new RabbitMqSession("http://admin:pass@rabbit:15672");
	expect(rabbit.buildUrl("", "zaimu", "secret")).toBe("amqp://zaimu:secret@rabbit:5672/zaimu");
	expect(rabbitManagementUrls("amqp://admin:pass@rabbit:8501")).toEqual([
		"https://rabbit",
		"http://rabbit:8501",
		"http://rabbit:15672",
	]);
	expect(rabbitManagementUrls("amqp://admin:pass@rabbit:8501?managementUrl=https://mgmt.example")).toEqual([
		"https://mgmt.example",
		"https://rabbit",
		"http://rabbit:8501",
		"http://rabbit:15672",
	]);
	expect(rabbitManagementUrls("amqps://admin:pass@rabbit:5671")).toEqual([
		"https://rabbit",
		"https://rabbit:15671",
	]);
	expect(rabbitManagementUrls("https://admin:pass@rabbit:15671")).toEqual(["https://rabbit:15671"]);
	expect(new RabbitMqSession("amqp://admin:pass@rabbit:8501").buildUrl("", "zaimu", "secret")).toBe(
		"amqp://zaimu:secret@rabbit:8501/zaimu",
	);
	expect(new RabbitMqSession("https://admin:pass@rabbit:15671").buildUrl("", "zaimu", "secret")).toBe(
		"amqps://zaimu:secret@rabbit:5671/zaimu",
	);
	const secureRabbit = new RabbitMqSession("https://admin:pass@rabbit:15672");
	expect(secureRabbit.buildUrl("", "zaimu", "secret")).toBe("amqps://zaimu:secret@rabbit:5671/zaimu");
	const mongo = new MongoSession("mongodb://admin:pass@mongo:27017/admin?replicaSet=rs0");
	expect(mongo.buildUrl("", "zaimu", "secret")).toBe(
		"mongodb://zaimu:secret@mongo:27017/zaimu?replicaSet=rs0&authSource=zaimu",
	);
	const kafkaAdmin =
		"kafka://admin:pass@kafka1:9092,kafka2:9092?securityProtocol=SASL_SSL&saslMechanism=SCRAM-SHA-512";
	const parsed = parseKafkaUrl(kafkaAdmin);
	expect(parsed.brokers).toEqual(["kafka1:9092", "kafka2:9092"]);
	expect(parsed.protocol).toBe("SASL_SSL");
	expect(parsed.mechanism).toBe("SCRAM-SHA-512");
	const kafkaUrl = buildKafkaUrl(kafkaAdmin, "zaimu", "secret");
	expect(kafkaUrl).toBe(
		"kafka://zaimu:secret@kafka1:9092,kafka2:9092?securityProtocol=SASL_SSL&saslMechanism=SCRAM-SHA-512",
	);
	expect(serviceUsername("kafka", kafkaUrl)).toBe("zaimu");
	expect(servicePassword("kafka", kafkaUrl)).toBe("secret");
	expect(serviceUsername("postgres", "postgresql://zaimu_dev:p@host/db")).toBe("zaimu_dev");
	expect(servicePassword("postgres", "postgresql://zaimu_dev:p@host/db")).toBe("p");
});

test("production takes the bare project name and other environments are suffixed", () => {
	expect(ENVIRONMENTS.map(environment => roleName("zaimu", environment))).toEqual([
		"zaimu",
		"zaimu_staging",
		"zaimu_dev",
		"zaimu_test",
	]);
});

test("Kafka ACLs of the production role do not reach the other environments", async () => {
	for (const acl of await kafkaAcls(roleName("zaimu", "prod"))) {
		expect(acl.principal).toBe("User:zaimu");
		expect("zaimu.orders".startsWith(acl.resourceName)).toBe(true);
		for (const environment of ["staging", "dev", "test"] as const)
			expect(`${roleName("zaimu", environment)}.orders`.startsWith(acl.resourceName)).toBe(false);
	}
});

test("only services whose URL key is listed in SOPS are enabled and missing", () => {
	if (!available) return;
	expect(enabledServices(root)).toEqual(["postgres", "redis", "rabbitmq"]);
	const missing = missingDestinations(root);
	expect(new Set(missing.map(item => item.service))).toEqual(new Set(["postgres", "redis", "rabbitmq"]));
	expect(missing.some(item => item.service === "mongodb" || item.service === "kafka")).toBe(false);
	expect(missing).toContainEqual(
		expect.objectContaining({
			destinations: ["GitHub secret DATABASE_TEST_URL"],
			environment: "test",
			service: "postgres",
		}),
	);
	expect(missing).toContainEqual(
		expect.objectContaining({
			destinations: ["GitHub secret RABBITMQ_TEST_URL"],
			environment: "test",
			service: "rabbitmq",
		}),
	);
});

test("provisioning runs enabled adapters, writes every destination and reuses credentials", async () => {
	if (!available) return;
	const adapters = Object.fromEntries(
		(["postgres", "mongodb", "redis", "rabbitmq", "kafka"] as const).map(service => [
			service,
			fakeAdapter(service),
		]),
	) as Record<ServiceId, ReturnType<typeof fakeAdapter>>;
	const adminUrls = {
		kafka: "kafka://admin:super-secret@kafka:9092",
		mongodb: "mongodb://admin:super-secret@mongo:27017/admin",
		postgres: "postgresql://admin:super-secret@db:5432/postgres",
		rabbitmq: "http://admin:super-secret@rabbit:15672",
		redis: "redis://:super-secret@cache:6379/0",
	};
	const first = await provisionServices({
		adapters: Object.fromEntries(
			Object.entries(adapters).map(([service, fake]) => [service, fake.adapter]),
		) as Record<ServiceId, ReturnType<typeof fakeAdapter>["adapter"]>,
		adminUrls,
		root,
	});
	for (const service of ["postgres", "redis", "rabbitmq"] as const) {
		expect(adapters[service].seen.adminUrl).toBe(adminUrls[service]);
		expect(adapters[service].seen.applied).toHaveLength(4);
		expect(adapters[service].seen.closed).toBe(1);
		expect(adapters[service].seen.verified).toHaveLength(4);
	}
	for (const service of ["mongodb", "kafka"] as const) {
		expect(adapters[service].seen.adminUrl).toBe("");
		expect(adapters[service].seen.applied).toHaveLength(0);
	}
	const printed = first.messages.join("\n");
	expect(printed).not.toContain("super-secret");
	expect(printed).not.toContain("postgresql://");

	const prodRuntime = decrypt("infra/secrets/prod.enc.yaml");
	expect(prodRuntime).toContain("#DATABASE_URL comment");
	expect(valueFromYaml(prodRuntime, "DATABASE_URL")).toStartWith("postgresql://zaimu:");
	expect(valueFromYaml(prodRuntime, "REDIS_URL")).toStartWith("redis://zaimu:");
	expect(valueFromYaml(prodRuntime, "RABBITMQ_URL")).toStartWith("amqp://zaimu:");
	const prodGithub = decrypt(".github/secrets/prod.enc.yaml");
	expect(valueFromYaml(prodGithub, "DATABASE_URL")).toStartWith("postgresql://zaimu:");
	expect(prodGithub).not.toContain("REDIS_URL");
	const backendLocal = decrypt("backend/local.enc.env");
	expect(backendLocal).toBe(
		[
			`DATABASE_URL=${urlFor.postgres("zaimu_dev", servicePassword("postgres", valueFromDotenv(backendLocal, "DATABASE_URL") as string))}`,
			`RABBITMQ_URL=${urlFor.rabbitmq("zaimu_dev", servicePassword("rabbitmq", valueFromDotenv(backendLocal, "RABBITMQ_URL") as string))}`,
			`REDIS_URL=${urlFor.redis("zaimu_dev", servicePassword("redis", valueFromDotenv(backendLocal, "REDIS_URL") as string))}`,
			"",
		].join("\n"),
	);
	const sqlLocal = decrypt("packages/sql/local.enc.env");
	expect(sqlLocal).toStartWith("DATABASE_URL=postgresql://zaimu_dev:");
	expect(sqlLocal).not.toContain("REDIS_URL");

	const secretNames = readFileSync(namesFile, "utf8").trim().split("\n");
	expect(secretNames).toEqual(["DATABASE_TEST_URL", "REDIS_TEST_URL", "RABBITMQ_TEST_URL"]);
	const secretValues = readFileSync(valuesFile, "utf8");
	expect(secretValues).toContain("DATABASE_TEST_URL=postgresql://zaimu_test:");
	expect(secretValues).toContain("RABBITMQ_TEST_URL=amqp://zaimu_test:");
	expect(secretValues).toContain("REDIS_TEST_URL=redis://zaimu_test:");
	expect(secretValues).not.toContain("MONGODB_TEST_URL");
	expect(missingDestinations(root)).toEqual([]);

	const valueCount = secretValues.split("\n").filter(Boolean).length;
	const beforeStatements = adapters.postgres.seen.applied.length;
	const second = await provisionServices({
		adapters: Object.fromEntries(
			Object.entries(adapters).map(([service, fake]) => [service, fake.adapter]),
		) as Record<ServiceId, ReturnType<typeof fakeAdapter>["adapter"]>,
		adminUrls,
		root,
	});
	expect(second.messages.every(message => message.endsWith("already up to date"))).toBe(true);
	expect(adapters.postgres.seen.applied.slice(beforeStatements).every(entry => entry.exists)).toBe(true);
	expect(readFileSync(valuesFile, "utf8").split("\n").filter(Boolean)).toHaveLength(valueCount);
});

test("--rotate resets only the requested environment and updates its credentials", async () => {
	if (!available) return;
	const adapters = Object.fromEntries(
		(["postgres", "redis", "rabbitmq"] as const).map(service => [service, fakeAdapter(service)]),
	) as Record<"postgres" | "redis" | "rabbitmq", ReturnType<typeof fakeAdapter>>;
	const adapterMap = Object.fromEntries(
		Object.entries(adapters).map(([service, fake]) => [service, fake.adapter]),
	) as Partial<Record<ServiceId, ReturnType<typeof fakeAdapter>["adapter"]>>;
	const adminUrls = {
		postgres: "postgresql://admin:super-secret@db:5432/postgres",
		rabbitmq: "http://admin:super-secret@rabbit:15672",
		redis: "redis://:super-secret@cache:6379/0",
	};
	await provisionServices({ adapters: adapterMap, adminUrls, root });
	const prodFile = "infra/secrets/prod.enc.yaml";
	const before = valueFromYaml(decrypt(prodFile), "DATABASE_URL") as string;
	const stagingBefore = valueFromYaml(decrypt("infra/secrets/staging.enc.yaml"), "DATABASE_URL");
	const index = adapters.postgres.seen.applied.length;
	const { messages } = await provisionServices({
		adapters: adapterMap,
		adminUrls,
		root,
		rotateEnvironments: ["prod"],
	});
	const rotated = adapters.postgres.seen.applied.slice(index);
	expect(rotated.find(entry => entry.environment === "prod")?.rotate).toBe(true);
	expect(rotated.find(entry => entry.environment === "staging")?.rotate).toBe(false);
	expect(messages.join("\n")).toContain("password rotated");
	const after = valueFromYaml(decrypt(prodFile), "DATABASE_URL") as string;
	expect(after).not.toBe(before);
	expect(servicePassword("postgres", after)).not.toBe(servicePassword("postgres", before));
	expect(valueFromYaml(decrypt("infra/secrets/staging.enc.yaml"), "DATABASE_URL")).toBe(stagingBefore);
});

test("a failed verification is reported without the admin URL or password", async () => {
	if (!available) return;
	const adminUrl = "postgresql://admin:super-secret@db:5432/postgres";
	const failing: ReturnType<typeof fakeAdapter>["adapter"] = {
		connect: async () => ({
			apply: async () => [],
			buildUrl: (_adminUrl, role, password) => urlFor.postgres(role, password),
			close: async () => {},
			existing: async () => new Set(),
			passwordFromUrl: url => servicePassword("postgres", url),
			usernameFromUrl: url => serviceUsername("postgres", url),
			verify: async url => {
				throw new Error(`connection failed for ${adminUrl} ${url}`);
			},
		}),
		meta: SERVICES.postgres,
	};
	const error = await provisionServices({
		adapters: { postgres: failing },
		adminUrls: { postgres: adminUrl },
		root,
	}).catch(reason => reason as Error);
	expect(error.message).not.toContain("super-secret");
	expect(error.message).toContain("[redacted]");
});

test("RabbitMQ accepts an amqp admin URL and resolves the management API", async () => {
	const requested: string[] = [];
	const fakeFetch = (async (input: string | URL | Request) => {
		const url = String(input);
		requested.push(url);
		if (url.startsWith("http://rabbit:8501") || url.startsWith("https://rabbit"))
			throw new Error("not http");
		if (url === "http://rabbit:15672/api/overview") return new Response("{}", { status: 200 });
		if (url === "http://rabbit:15672/api/users")
			return new Response(JSON.stringify([{ name: "zaimu_dev" }]), { status: 200 });
		return new Response("{}", { status: 200 });
	}) as unknown as typeof fetch;
	const session = new RabbitMqSession("amqp://admin:pass@rabbit:8501", fakeFetch);
	expect([...(await session.existing(["zaimu_dev", "zaimu"]))]).toEqual(["zaimu_dev"]);
	expect(requested[0]).toBe("https://rabbit/api/overview");
	expect(requested).toContain("http://rabbit:15672/api/overview");
	expect(requested).toContain("http://rabbit:15672/api/users");
});

test("PostgreSQL session creates roles and databases with least privilege and revokes PUBLIC", async () => {
	const adminUrl = "postgresql://postgres:super-secret@db.internal:5432/postgres?sslmode=require";
	const admin = new FakePostgresAdmin();
	const session = new PostgresSession(adminUrl, admin);
	await session.existing(["zaimu", "zaimu_test"]);
	await session.apply({
		credentialChanged: true,
		environment: "prod",
		exists: false,
		password: "prodpass",
		role: "zaimu",
		rotate: false,
	});
	await session.apply({
		credentialChanged: true,
		environment: "test",
		exists: false,
		password: "testpass",
		role: "zaimu_test",
		rotate: false,
	});
	const statements = admin.statements.join("\n");
	expect(statements).toContain(
		`CREATE ROLE "zaimu" WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD 'prodpass'`,
	);
	expect(statements).toContain(
		`CREATE ROLE "zaimu_test" WITH LOGIN NOSUPERUSER CREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD 'testpass'`,
	);
	expect(statements).toContain('CREATE DATABASE "zaimu" OWNER "zaimu"');
	expect(statements).toContain('REVOKE ALL ON DATABASE "zaimu" FROM PUBLIC');
	expect(statements).toContain('GRANT CONNECT ON DATABASE postgres TO "zaimu_test"');
	expect(admin.inDatabase).toContainEqual({
		database: "zaimu_test",
		sql: "REVOKE ALL ON SCHEMA public FROM PUBLIC",
	});
	expect(session.buildUrl(adminUrl, "zaimu", "prodpass")).toBe(
		"postgresql://zaimu:prodpass@db.internal:5432/zaimu?sslmode=require",
	);
	expect(session.usernameFromUrl("postgresql://zaimu_dev:p@host/db")).toBe("zaimu_dev");
	expect(session.passwordFromUrl("postgresql://zaimu_dev:p@host/db")).toBe("p");
	await session.verify("postgresql://zaimu:prodpass@db.internal:5432/zaimu");
	expect(admin.verified).toHaveLength(1);
	await session.close();
	expect(admin.closed).toBe(true);
});

test("PostgreSQL session enforces role attributes on an existing role", async () => {
	const admin = new FakePostgresAdmin();
	admin.roles.set("zaimu", {
		bypassrls: true,
		createdb: true,
		createrole: true,
		superuser: true,
	});
	admin.databases.set("zaimu", "zaimu");
	const session = new PostgresSession("postgresql://postgres:p@db/postgres", admin);
	await session.existing(["zaimu"]);
	await session.apply({
		credentialChanged: true,
		environment: "prod",
		exists: true,
		password: "newpass",
		role: "zaimu",
		rotate: true,
	});
	expect(admin.statements).toContain(
		`ALTER ROLE "zaimu" WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`,
	);
	expect(admin.statements).toContain(`ALTER ROLE "zaimu" WITH PASSWORD 'newpass'`);
	expect(admin.databases.get("zaimu")).toBe("zaimu");
});
