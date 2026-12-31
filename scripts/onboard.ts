#!/usr/bin/env bun
/**
 * Guided setup for a person who has just cloned the repository (docs/development/onboarding.md).
 *
 *   bun run onboard                 asks whether you are joining or own the project, then walks through what is missing
 *   bun run onboard --owner         same, without asking (`--member` for someone joining)
 *   bun run onboard status          only reports what is missing; asks and changes nothing
 *   bun run onboard <step>...       runs only those steps, even when they look done: tools, key, access, env, github, aws, secrets,
 *                                   bootstrap
 *
 * Every step checks the current state first, so the command can be interrupted and repeated. Typed values are erased from
 * the screen on Enter, stored through `sops` from stdin and never printed. Only `bootstrap` creates anything outside this machine, after a confirmation and with
 * OpenTofu's own approval of the plan.
 */
import { randomBytes } from "node:crypto";
import {
	appendFileSync,
	chmodSync,
	copyFileSync,
	existsSync,
	mkdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { unquoteDotenv, unquoteValue } from "./dotenv-unquote";
import { storeVariables, upsertSortedDotenv } from "./github-apps";

type Role = "member" | "owner";
type Env = Record<string, string | undefined>;

interface Step {
	/** What is missing, or undefined when there is nothing to do. */
	check: (role: Role) => string | undefined;
	/** What the step checks one by one: a sub-list under the title, each with its own log below it. */
	items?: (role: Role) => { log?: string; name: string; problem?: string }[];
	ownerOnly?: boolean;
	run?: (role: Role) => Promise<void> | void;
	title: string;
}

const root = resolve(import.meta.dir, "..");
const BOOTSTRAP = "infra/cloud/bootstrap.enc.env";
const BOOTSTRAP_STATE = "infra/cloud/bootstrap/terraform.tfstate";
const DEV_FILES = ["backend/dev.enc.env", "frontend/dev.enc.env"];
const CI_FILES = [".github/secrets/staging.enc.yaml", ".github/secrets/prod.enc.yaml"];
const ENV_FILES = ["staging", "prod"].map(name => `infra/secrets/${name}/secret.enc.yaml`);
/** Where a value ends up: `tag` goes before each question, `use` says who reads the file. */
const DESTINATIONS: Record<string, { tag: string; use: string }> = {
	[BOOTSTRAP]: { tag: "bootstrap", use: "bootstrap credentials, for OpenTofu on the owner's machine" },
	"infra/secrets/prod/secret.enc.yaml": {
		tag: "runtime, prod",
		use: "production runtime env shared by Kubernetes and the Compose deploy",
	},
	"infra/secrets/staging/secret.enc.yaml": {
		tag: "runtime, staging",
		use: "staging runtime env shared by Kubernetes and the Compose deploy",
	},
	...Object.fromEntries(
		DEV_FILES.map(file => [
			file,
			{ tag: `${dirname(file)}, dev`, use: "development secrets shared by the team" },
		]),
	),
	...Object.fromEntries(
		["staging", "prod"].map((name, index) => [
			CI_FILES[index],
			{
				tag: `.github secret, ${name}`,
				use: `${name} secrets of the GitHub workflows: app signing, stores, Grafana`,
			},
		]),
	),
};
const PACKAGES = ["backend", "frontend", "packages/sql"];
const PERSONAL_URLS = ["DATABASE_URL", "REDIS_URL", "RABBITMQ_URL"];
const REQUIRED = [
	"CLOUDFLARE_API_TOKEN",
	"GITHUB_TOKEN",
	"TF_SECRET",
	"TF_VAR_base_domain",
	"TF_VAR_cloudflare_account_id",
	"TF_VAR_prod_reviewer_ids",
];
const HELP: Record<string, string> = {
	BETTER_AUTH_SECRETS: "auth signing secret, as <version>:<random>",
	CLOUDFLARE_API_TOKEN:
		"account token; its permissions are listed in docs/development/cd.md (dash.cloudflare.com > Manage account > API tokens)",
	GITHUB_TOKEN: "token that administers this repository (github.com/settings/personal-access-tokens)",
	TF_SECRET: "passphrase of the OpenTofu state",
	TF_VAR_base_domain: "domain of the project's Cloudflare zone, e.g. example.com",
	TF_VAR_cloudflare_account_id: "dash.cloudflare.com > the account's menu > Copy account ID",
	TF_VAR_prod_reviewer_ids: "who approves production, as a JSON list of numeric GitHub user ids",
};
const TOOLS: Record<string, { owner?: boolean; url: string }> = {
	"age-keygen": { url: "https://github.com/FiloSottile/age#installation" },
	aws: {
		owner: true,
		url: "https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html",
	},
	gh: { owner: true, url: "https://cli.github.com" },
	git: { url: "https://git-scm.com/downloads" },
	sops: { url: "https://github.com/getsops/sops/releases" },
	tofu: { owner: true, url: "https://opentofu.org/docs/intro/install/" },
};

/** Names while they fit in a line, otherwise only how many there are. */
const summary = (names: string[]) => (names.length > 3 ? `${names.length}` : names.join(", "));

const has = (path: string) => existsSync(join(root, path));
const read = (path: string) => readFileSync(join(root, path), "utf8");

/** `detached` leaves the program without a terminal, which `aws` opens to ask for an MFA code even when its output is captured. */
function capture(command: string[], options: { detached?: boolean; env?: Env; stdin?: string } = {}) {
	const result = Bun.spawnSync(command, {
		cwd: root,
		detached: options.detached,
		env: { ...process.env, ...options.env },
		stderr: "pipe",
		stdin: options.stdin === undefined ? "inherit" : Buffer.from(options.stdin),
		stdout: "pipe",
	});
	return {
		error: result.stderr.toString().trim(),
		ok: result.exitCode === 0,
		out: result.stdout.toString(),
	};
}

/** Hands the terminal to another program, for its own prompts. */
async function interactive(command: string[], env: Env = {}) {
	const child = Bun.spawn(command, {
		cwd: root,
		env: { ...process.env, ...env },
		stderr: "inherit",
		stdin: "inherit",
		stdout: "inherit",
	});
	return (await child.exited) === 0;
}

/** Where the cursor ends up after writing `text` from the first column, wrapping like the terminal does. */
function cursorAfter(text: string, columns: number) {
	let row = 0;
	let column = 0;
	for (const character of text) {
		const width = Bun.stringWidth(character);
		if (column + width > columns) {
			row++;
			column = 0;
		}
		column += width;
	}
	return column >= columns ? { column: 0, row: row + 1 } : { column, row };
}

/** Empty without a terminal, so every question falls back to its default there. `erase` removes the answer from the screen. */
export function ask(question: string, { erase = false } = {}) {
	if (!process.stdin.isTTY) return Promise.resolve("");
	const prompt = `${question} `;
	const columns = () => process.stdout.columns || 80;
	// readline only edits the line: its own drawing leaves copies of text that wraps, which could then not be erased.
	const output = new Writable({ write: (_chunk, _encoding, done) => done() });
	const terminal = createInterface({ input: process.stdin, output, terminal: true });
	let beforeCursor = "";
	let finished = false;
	const redraw = (text: string) => {
		const { row } = cursorAfter(beforeCursor, columns());
		process.stdout.write(`${row ? `\x1b[${row}A` : ""}\r\x1b[J${text}`);
	};
	const draw = () => {
		// Removing the listener does not stop the call for the key being handled.
		if (finished) return;
		// A control character, such as a pasted tab, would move the cursor.
		const visible = (text: string) => prompt + text.replace(/\p{Cc}/gu, " ");
		const text = visible(terminal.line);
		const end = cursorAfter(text, columns());
		const before = visible(terminal.line.slice(0, terminal.cursor));
		const cursor = cursorAfter(before, columns());
		const up = end.row - cursor.row;
		// A full row only wraps when something follows it.
		redraw(
			`${text}${end.column ? "" : "\r\n"}${up ? `\x1b[${up}A` : ""}\r${cursor.column ? `\x1b[${cursor.column}C` : ""}`,
		);
		beforeCursor = before;
	};
	return new Promise<string>(done => {
		const finish = (shown: string) => {
			// Now, because the other lines of a multi-line paste arrive right after the first one.
			finished = true;
			process.stdin.off("keypress", draw);
			redraw(`${prompt}${shown}\n`);
			terminal.close();
		};
		terminal.on("SIGINT", () => {
			finish("");
			process.exit(130);
		});
		terminal.once("line", line => {
			const answer = line.trim();
			finish(erase && answer ? "[hidden]" : answer);
			done(answer);
		});
		process.stdin.on("keypress", draw);
		draw();
	});
}

const confirm = async (question: string) => /^y(es)?$/i.test(await ask(`${question} [y/N]`));

// --- key -----------------------------------------------------------------------------------------------------------------------

/** The file `sops` itself reads: writing anywhere else would leave the person with a key that decrypts nothing. */
function keysFile() {
	if (process.env.SOPS_AGE_KEY_FILE) return process.env.SOPS_AGE_KEY_FILE;
	const config =
		process.env.XDG_CONFIG_HOME ??
		join(homedir(), process.platform === "darwin" ? "Library/Application Support" : ".config");
	return join(config, "sops/age/keys.txt");
}
const personalFile = () =>
	join(process.env.SOPS_KEYS_DIR ?? join(homedir(), ".config/sops/age"), "personal.txt");

function publicKeys(file: string) {
	if (!existsSync(file) || !Bun.which("age-keygen")) return [];
	return capture(["age-keygen", "-y", file]).out.split("\n").filter(Boolean);
}
const myKey = () => publicKeys(personalFile())[0] ?? publicKeys(keysFile())[0];

function setUpKey() {
	const keys = keysFile();
	const personal = personalFile();
	if (!myKey()) {
		// An unreadable key file may be the only copy of a key: never replace it.
		for (const file of [personal, keys])
			if (existsSync(file))
				throw new Error(`${file} exists but holds no readable age key; fix or move it first`);
		mkdirSync(dirname(personal), { mode: 0o700, recursive: true });
		const made = capture(["age-keygen", "-pq=false", "-o", personal]);
		if (!made.ok) throw new Error(`age-keygen failed: ${made.error}`);
		chmodSync(personal, 0o600);
		console.log(
			`Created ${personal}. Back it up in a password manager: without it you lose every file it opens.`,
		);
	}
	const key = myKey() as string;
	if (!publicKeys(keys).includes(key)) {
		mkdirSync(dirname(keys), { mode: 0o700, recursive: true });
		if (existsSync(keys)) appendFileSync(keys, `\n${readFileSync(personal, "utf8")}`);
		else copyFileSync(personal, keys);
		chmodSync(keys, 0o600);
		console.log(`Added it to ${keys}, where sops looks for keys.`);
	}
	console.log(`Your public key: ${key}`);
}

// --- access --------------------------------------------------------------------------------------------------------------------

const encryptedFiles = () => capture(["git", "ls-files", "--", "*.enc.*"]).out.split("\n").filter(Boolean);
const canDecrypt = (file: string) => capture(["sops", "decrypt", file]).ok;
const lockedFiles = (role: Role) =>
	(role === "owner" ? encryptedFiles() : DEV_FILES.filter(has)).filter(file => !canDecrypt(file));

/** The document without its SOPS metadata, or undefined when it holds any encrypted value. */
export function emptyDocument(file: string, text: string) {
	let plain = file.endsWith(".env")
		? text.replace(/^sops_.*\n?/gm, "")
		: text.replace(/^sops:\n(?:[ \t].*\n?|\n)*/m, "");
	// A SopsSecret also encrypts the name of the Secret it creates, which is not a secret: it repeats `metadata.name`.
	const name = /^kind: SopsSecret\nmetadata:\n +name: (\S+)$/m.exec(plain)?.[1];
	const encryptedName = /^( +- name: )ENC\[.*\]$/gm;
	if (name && plain.match(encryptedName)?.length === 1) plain = plain.replace(encryptedName, `$1${name}`);
	return plain.includes("ENC[") ? undefined : plain;
}

/**
 * Makes `key` the only recipient of a fresh copy of the template. Nobody but the template's maintainer can re-key its files, but
 * they hold no value, so they are encrypted again instead. Refuses anything that looks like a project already in use.
 */
export function takeOver(key: string) {
	const config = read(".sops.yaml");
	const recipients = new Set(config.match(/\bage1[a-z0-9]{58}\b/g));
	if (recipients.size !== 1) throw new Error(".sops.yaml lists several people: ask one of them for access");
	const documents = encryptedFiles().map(file => ({ file, plain: emptyDocument(file, read(file)) }));
	const filled = documents.filter(({ plain }) => plain === undefined).map(({ file }) => file);
	if (filled.length)
		throw new Error(`already holds values, ask its owner for access: ${filled.join(", ")}`);

	writeFileSync(join(root, ".sops.yaml"), config.replaceAll([...recipients][0] as string, key));
	try {
		const encrypted = documents.map(({ file, plain }) => {
			const type = file.endsWith(".env") ? "dotenv" : "yaml";
			const args = [
				"--filename-override",
				file,
				"--input-type",
				type,
				"--output-type",
				type,
				"/dev/stdin",
			];
			const result = capture(["sops", "encrypt", ...args], { stdin: plain });
			if (!result.ok || !result.out) throw new Error(`could not encrypt ${file}: ${result.error}`);
			return { file, text: result.out };
		});
		for (const { file, text } of encrypted) writeFileSync(join(root, file), text);
	} catch (error) {
		writeFileSync(join(root, ".sops.yaml"), config);
		throw error;
	}
}

async function getAccess(role: Role) {
	const locked = lockedFiles(role);
	if (!locked.length) return console.log("Your key opens the files you need.");
	const key = myKey();
	if (!key) throw new Error("no age key yet: run `bun run onboard key`");
	console.log(`Your key does not open: ${locked.join(", ")}`);
	if (
		role === "owner" &&
		(await confirm(
			"Is this a new project copied from the template, with secrets still empty? Make you its only recipient?",
		))
	) {
		takeOver(key);
		return console.log("Done. Review `git diff`, then commit .sops.yaml and the *.enc.* files together.");
	}
	console.log(
		`Only someone who already has access can grant it. Send them this (the key is public, safe to share):\n\n  bun run sops:add ${key} --to ${role === "owner" ? "all" : "dev"}\n\nAfter they commit and push, pull and run \`bun run onboard\` again. The other steps do not depend on it.`,
	);
}

// --- env -----------------------------------------------------------------------------------------------------------------------

const LOCAL_FILES = ["local.enc.env", ".env"];
const readIfAny = (path: string) => (has(path) ? read(path) : "");
/** The raw value of a dotenv line, or undefined when the name is not there. SOPS keeps names in plaintext. */
const rawValue = (text: string, name: string) =>
	new RegExp(`^[ \\t]*(?:export[ \\t]+)?${name}[ \\t]*=(.*)$`, "m").exec(text)?.[1]?.trim();

/**
 * Variables of an `.env.example` that `existing` lacks, with the example's value. It is unquoted because SOPS keeps dotenv values
 * verbatim. A name left empty was emptied on purpose, except for the addresses nothing runs without.
 */
export function missingVariables(example: string, existing: string) {
	const missing: Record<string, string> = {};
	for (const line of unquoteDotenv(example).split("\n")) {
		const [, name, value] = /^([A-Za-z_]\w*)=(.+)$/.exec(line) ?? [];
		if (!name || !value) continue;
		const current = rawValue(existing, name);
		if (current === undefined || (!current && PERSONAL_URLS.includes(name))) missing[name] = value;
	}
	return missing;
}

const missingLocal = () =>
	PACKAGES.filter(name => has(`${name}/.env.example`)).flatMap(name => {
		const existing = LOCAL_FILES.map(file => readIfAny(`${name}/${file}`));
		// Per file, so an empty value in one does not hide a filled one in the other.
		const missing = existing
			.map(text => missingVariables(read(`${name}/.env.example`), text))
			.reduce((left, right) =>
				Object.fromEntries(Object.entries(left).filter(([key]) => Object.hasOwn(right, key))),
			);
		return Object.keys(missing).length ? [{ missing, name }] : [];
	});

function decryptLocal(file: string) {
	if (!has(file)) return "";
	const result = capture(["sops", "decrypt", file]);
	if (!result.ok) throw new Error(`your key does not open ${file}: ${result.error}`);
	return result.out;
}

/** An address already filled in another package or in the machine environment. */
function knownAddress(name: string, decrypted: Map<string, string>) {
	for (const text of decrypted.values()) {
		const value = rawValue(text, name);
		if (value) return value;
	}
	for (const folder of PACKAGES) {
		const value = unquoteValue(rawValue(readIfAny(`${folder}/.env`), name) ?? "");
		if (value) return value;
	}
	return process.env[name];
}

async function setUpEnv() {
	const key = myKey();
	if (!key) throw new Error("no age key yet: run `bun run onboard key`");
	const packages = missingLocal();
	if (!packages.length) return console.log("All filled; edit with `sops <package>/local.enc.env`.");
	// Opened first, so nobody types values that cannot be stored.
	const decrypted = new Map(PACKAGES.map(name => [name, decryptLocal(`${name}/local.enc.env`)] as const));
	const answers: Record<string, string> = {};
	const questions: { example: string; name: string; packages: string[] }[] = [];
	for (const name of PERSONAL_URLS) {
		const targets = packages.filter(({ missing }) => missing[name]);
		const example = targets[0]?.missing[name];
		if (!example) continue;
		const known = knownAddress(name, decrypted);
		if (known) {
			answers[name] = known;
			console.log(`${name}: already filled, reusing it.`);
		} else questions.push({ example, name, packages: targets.map(target => target.name) });
	}
	if (questions.length)
		console.log(
			"Addresses of your own local services, stored in the local.enc.env of each package shown (encrypted, only on this machine).\nEnter keeps the example's value; what you type is erased afterwards.",
		);
	for (const { example, name, packages: targets } of questions)
		answers[name] = (await ask(`[local: ${targets.join(", ")}] ${name}:`, { erase: true })) || example;
	for (const { missing, name } of packages) {
		const file = `${name}/local.enc.env`;
		const existed = has(file);
		const entries = Object.fromEntries(
			Object.entries(missing).map(([variable, example]) => [variable, answers[variable] ?? example]),
		);
		// `--age` rather than the .sops.yaml rule: the file is yours alone and works before anyone grants you access.
		const args = [
			"--age",
			key,
			"--filename-override",
			file,
			"--input-type",
			"dotenv",
			"--output-type",
			"dotenv",
		];
		const result = capture(["sops", "encrypt", ...args, "/dev/stdin"], {
			stdin: upsertSortedDotenv(decrypted.get(name) ?? "", entries),
		});
		if (!result.ok || !result.out) throw new Error(`could not encrypt ${file}: ${result.error}`);
		writeFileSync(join(root, file), result.out, { mode: 0o600 });
		console.log(
			existed
				? `Added to ${file}: ${summary(Object.keys(entries).sort())}.`
				: `Created ${file} (encrypted, ignored by Git).`,
		);
	}
}

// --- accounts ------------------------------------------------------------------------------------------------------------------

const profile = process.env.AWS_BOOTSTRAP_PROFILE ?? "tofu";
const awsEnv = { AWS_PROFILE: undefined };
/**
 * The same choice as scripts/bootstrap.ts: credentials of the environment first, otherwise the profile. Only with `prompt` may it
 * ask for an MFA code; the CLI then caches the session, so the checks that follow pass without asking.
 */
const awsIdentity = ({ prompt = false } = {}) =>
	capture(
		[
			"aws",
			"sts",
			"get-caller-identity",
			"--output",
			"json",
			...(process.env.AWS_ACCESS_KEY_ID ? [] : ["--profile", profile]),
		],
		prompt && process.stdin.isTTY ? { env: awsEnv } : { detached: true, env: awsEnv, stdin: "" },
	);
const awsGet = (name: string, from: string) =>
	capture(["aws", "configure", "get", name, "--profile", from], { env: awsEnv }).out.trim();

async function awsLogin(name: string) {
	const sso = awsGet("sso_session", name) || awsGet("sso_start_url", name);
	return interactive(["aws", ...(sso ? ["sso", "login"] : ["login"]), "--profile", name], awsEnv);
}

async function setUpAws() {
	const profiles = capture(["aws", "configure", "list-profiles"], { env: awsEnv })
		.out.split("\n")
		.filter(Boolean);
	if (!awsIdentity({ prompt: true }).ok && !profiles.includes(profile)) {
		console.log(`The bootstrap uses an AWS CLI profile named "${profile}", able to create IAM roles. How do you sign in?
  1) with the AWS console's user and password
  2) with IAM Identity Center (SSO)
  3) through a role assumed from another profile (${profiles.join(", ") || "none yet"})`);
		const choice = await ask("1, 2 or 3:");
		if (choice === "1") await interactive(["aws", "login", "--profile", profile], awsEnv);
		else if (choice === "2") await interactive(["aws", "configure", "sso", "--profile", profile], awsEnv);
		else if (choice === "3") {
			const settings = {
				role_arn: await ask("Role ARN (arn:aws:iam::<account>:role/<name>):"),
				source_profile: await ask("Source profile:"),
			};
			if (!settings.role_arn || !profiles.includes(settings.source_profile))
				throw new Error("a role ARN and an existing source profile are needed");
			for (const [name, value] of Object.entries(settings))
				capture(["aws", "configure", "set", name, value, "--profile", profile], { env: awsEnv });
		}
	}
	if (!awsIdentity({ prompt: true }).ok) await awsLogin(awsGet("source_profile", profile) || profile);
	const identity = awsIdentity({ prompt: true });
	if (!identity.ok) return console.log(identity.error);
	const { Account, Arn } = JSON.parse(identity.out) as { Account: string; Arn: string };
	console.log(
		`Signed in to account ${Account} as ${Arn}. Check that this is where the project should live.`,
	);
}

// --- secrets -------------------------------------------------------------------------------------------------------------------

/** Names whose value is empty. SOPS leaves names and empty values in plaintext, so nothing is decrypted. */
export const emptyKeys = (text: string) =>
	[...text.matchAll(/^(?!sops_)([A-Za-z_]\w*)(?:=|: "")$/gm)].map(match => match[1] as string);
const isFilled = (text: string, name: string) => new RegExp(`^${name}=.`, "m").test(text);
const missingRequired = () =>
	has(BOOTSTRAP) ? REQUIRED.filter(name => !isFilled(read(BOOTSTRAP), name) && !process.env[name]) : [];

/** Reads `@path` answers. Certificates and keystores are binary and stored as base64 (docs/development/secrets.md). */
export function fileValue(name: string, path: string) {
	const content = readFileSync(path.replace(/^~(?=\/)/, homedir()));
	return /_BASE64$|^IOS_(CERTIFICATE|MOBILE_PROVISION)$/.test(name)
		? content.toString("base64")
		: content.toString("utf8").trim();
}

/** Values the person does not have to look up: used when they just press Enter. */
function suggestion(name: string): { label: string; value: string } | undefined {
	if (name === "TF_SECRET" && !has(BOOTSTRAP_STATE))
		return { label: "a new random one", value: randomBytes(32).toString("base64url") };
	if (name === "BETTER_AUTH_SECRETS")
		return { label: "a new random one", value: `1:${randomBytes(32).toString("base64url")}` };
	if (name === "TF_VAR_prod_reviewer_ids") {
		const id = capture(["gh", "api", "user", "--jq", ".id"]).out.trim();
		if (/^\d+$/.test(id)) return { label: `[${id}], you`, value: `[${id}]` };
	}
	return undefined;
}

async function fillFile(file: string, names: string[]) {
	if (!names.length) return;
	// Checked first, so nobody types values that cannot be stored.
	if (!canDecrypt(file))
		throw new Error(`your key does not open ${file}: run \`bun run onboard access --owner\``);
	const suggestions = new Map(names.map(name => [name, suggestion(name)]));
	const entries: Record<string, string> = {};
	const tag = DESTINATIONS[file]?.tag ?? file;
	for (const name of names) {
		const suggested = suggestions.get(name);
		const help = HELP[name] ? ` - ${HELP[name]}` : "";
		const answer = await ask(`[${tag}] ${name}${help} (Enter: ${suggested?.label ?? "skip"}):`, {
			erase: true,
		});
		const value = answer.startsWith("@") ? fileValue(name, answer.slice(1)) : answer || suggested?.value;
		if (value) entries[name] = value;
	}
	const filled = Object.keys(entries);
	if (!filled.length) return;
	if (file.endsWith(".env")) {
		const multiline = filled.filter(name => entries[name]?.includes("\n"));
		if (multiline.length)
			throw new Error(`${file} cannot hold multi-line values: ${multiline.join(", ")}`);
		storeVariables(entries, join(root, file));
	} else
		for (const [name, value] of Object.entries(entries)) {
			const stored = capture(["sops", "set", "--value-stdin", file, `["${name}"]`], {
				stdin: JSON.stringify(value),
			});
			if (!stored.ok) throw new Error(`could not store ${name}: ${stored.error}`);
		}
	console.log(`Stored in ${file}: ${filled.join(", ")}.`);
	if (entries.TF_SECRET)
		console.log(
			`Copy TF_SECRET to a password manager (\`sops ${file}\` shows it): losing it loses the OpenTofu state.`,
		);
}

async function fillSecrets() {
	if (!process.stdin.isTTY) throw new Error("needs a terminal");
	console.log("What you type is erased afterwards. Enter skips a value, and @path reads it from a file.");
	const required = missingRequired();
	if (required.length) {
		console.log(`\n${BOOTSTRAP} (${DESTINATIONS[BOOTSTRAP]?.use}): ${required.length} required.`);
		await fillFile(BOOTSTRAP, required);
	}
	for (const file of [...DEV_FILES, ...CI_FILES].filter(has)) {
		const names = emptyKeys(read(file));
		if (
			names.length &&
			(await confirm(`\n${file} (${DESTINATIONS[file]?.use}): ${names.length} empty. Fill some now?`))
		)
			await fillFile(file, names);
	}
	// Nested documents: the editor sops opens is clearer than a list of questions.
	for (const file of ENV_FILES.filter(has))
		if (await confirm(`\n${file}: runtime secrets (${DESTINATIONS[file]?.use}). Open it in your editor?`))
			await interactive(["sops", file]);
	console.log(
		"\nCommit the *.enc.* files you changed. GitHub variables (not secret, such as the public URLs) are not asked here: edit .github/vars/staging.env and .github/vars/prod.env.",
	);
}

// --- bootstrap -----------------------------------------------------------------------------------------------------------------

async function bootstrap() {
	const missing = missingRequired();
	if (missing.length)
		throw new Error(`fill these first with \`bun run onboard secrets\`: ${missing.join(", ")}`);
	console.log(
		"This creates real resources: an AWS role, Cloudflare R2 buckets and tokens, GitHub Apps, environments, secrets and a branch rule.",
	);
	if (!(await confirm("Continue? OpenTofu still shows its plan and asks before applying."))) return;
	const shared = await confirm(
		"Does another repository already use this bootstrap in the same AWS and Cloudflare accounts?",
	);
	const script = join(root, "scripts/bootstrap.ts");
	if (!(await interactive(["bun", script, "apps"]))) throw new Error("creating the GitHub Apps failed");
	if (!(await interactive(["bun", script, shared ? "adopt" : "apply"])))
		throw new Error("the bootstrap failed");
	console.log(`Commit ${BOOTSTRAP_STATE}, ${BOOTSTRAP}, .sops.yaml and the re-keyed *.enc.* files.`);
}

// --- steps ---------------------------------------------------------------------------------------------------------------------

const neededTools = (role: Role) =>
	Object.keys(TOOLS).filter(name => role === "owner" || !TOOLS[name]?.owner);
const missingTools = (role: Role) => neededTools(role).filter(name => !Bun.which(name));

/** The order matters (a key before the access, the values before the bootstrap) and the linter sorts the keys of `STEPS`. */
export const STEP_ORDER = ["tools", "key", "access", "env", "github", "aws", "secrets", "bootstrap"];

export const STEPS: Record<string, Step> = {
	access: {
		check: role => {
			const locked = lockedFiles(role);
			return locked.length
				? `your key does not open ${summary(locked)}${locked.length > 3 ? " files" : ""}`
				: undefined;
		},
		run: getAccess,
		title: "Access to the project's secrets (SOPS)",
	},
	aws: {
		check: () => (awsIdentity().ok ? undefined : `no valid session for the "${profile}" profile`),
		ownerOnly: true,
		run: setUpAws,
		title: "AWS",
	},
	bootstrap: {
		check: () => (has(BOOTSTRAP_STATE) ? undefined : "never applied (no committed state)"),
		ownerOnly: true,
		run: bootstrap,
		title: "Cloud and GitHub resources (OpenTofu)",
	},
	env: {
		check: () =>
			missingLocal()
				.map(({ missing, name }) => `${Object.keys(missing).length} missing in ${name}`)
				.join(", ") || undefined,
		run: setUpEnv,
		title: "Your local variables",
	},
	github: {
		check: () => (capture(["gh", "auth", "status"]).ok ? undefined : "gh is not signed in"),
		ownerOnly: true,
		run: async () => {
			if (!capture(["gh", "auth", "status"]).ok) await interactive(["gh", "auth", "login"]);
		},
		title: "GitHub",
	},
	key: {
		check: () => {
			const key = myKey();
			if (!key) return "no age key on this machine";
			return publicKeys(keysFile()).includes(key) ? undefined : `your key is not in ${keysFile()}`;
		},
		run: setUpKey,
		title: "Your encryption key (age)",
	},
	secrets: {
		check: () => {
			const missing = missingRequired();
			return missing.length ? `${summary(missing)} empty in ${BOOTSTRAP}` : undefined;
		},
		ownerOnly: true,
		run: fillSecrets,
		title: "Values of the encrypted files",
	},
	tools: {
		check: role => {
			const missing = missingTools(role);
			return missing.length ? `${missing.join(", ")} not installed` : undefined;
		},
		items: role => {
			const missing = missingTools(role);
			return neededTools(role).map(name =>
				missing.includes(name)
					? { log: `Install it: ${TOOLS[name]?.url}`, name, problem: "not installed" }
					: { name },
			);
		},
		title: "Programs",
	},
};

/** Coloured only in a terminal, and never when NO_COLOR is set. */
function mark(done: boolean) {
	const symbol = done ? "✓" : "✗";
	return process.stdout.isTTY && !process.env.NO_COLOR ? `\x1b[${done ? 32 : 33}m${symbol}\x1b[0m` : symbol;
}

async function main() {
	const args = process.argv.slice(2);
	const names = args.filter(arg => !arg.startsWith("-"));
	const flags = args.filter(arg => arg.startsWith("-"));
	const reportOnly = names[0] === "status" && names.length === 1;
	const unknown = [
		...flags.filter(flag => !["--member", "--owner"].includes(flag)),
		...(reportOnly ? [] : names.filter(name => !Object.hasOwn(STEPS, name))),
	];
	if (unknown.length) {
		console.error(`Usage: bun run onboard [status | ${STEP_ORDER.join(" | ")}]... [--member | --owner]`);
		return flags.some(flag => flag === "--help" || flag === "-h") ? 0 : 2;
	}
	// sops looks for .sops.yaml from the working directory.
	process.chdir(root);

	const explicit = names.length > 0 && !reportOnly;
	let role: Role = flags.includes("--owner") ? "owner" : "member";
	if (!flags.length && !explicit && process.stdin.isTTY) {
		console.log(
			"1) I am joining a project that someone else set up\n2) I own this project and its cloud accounts",
		);
		if ((await ask("1 or 2:")) === "2") role = "owner";
	}

	const pending: string[] = [];
	for (const name of STEP_ORDER) {
		const step = STEPS[name] as Step;
		if (explicit ? !names.includes(name) : step.ownerOnly && role !== "owner") continue;
		let problem = step.check(role);
		const items = step.items?.(role);
		// The sub-list already says what is wrong with each one.
		const summarized = problem && !items ? `: ${problem}` : "";
		// The report is one list; in a run, each step is followed by its own questions.
		console.log(`${reportOnly ? "" : "\n"}${mark(!problem)} ${step.title}${summarized}`);
		for (const item of items ?? []) {
			console.log(`  ${mark(!item.problem)} ${item.name}${item.problem ? `: ${item.problem}` : ""}`);
			if (item.log) console.log(`      ${item.log}`);
		}
		if (!reportOnly && (problem || explicit)) {
			try {
				await step.run?.(role);
			} catch (error) {
				console.error(`onboard: ${(error as Error).message}`);
			}
			problem = step.check(role);
		}
		if (!problem) continue;
		pending.push(name);
		// The other steps run these programs.
		if (name === "tools") break;
	}
	if (pending.length)
		console.log(`\nStill pending: ${pending.join(", ")}. Run \`bun run onboard\` again to continue.`);
	else if (!explicit)
		console.log("\nAll set. Start with `bun run dev`, or `bun run dev:up` for the containers.");
	return pending.length ? 1 : 0;
}

if (import.meta.main) process.exit(await main());
