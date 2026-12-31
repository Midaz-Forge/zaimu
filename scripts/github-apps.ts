#!/usr/bin/env bun
/**
 * Creates the GitHub Apps the workflows authenticate with. GitHub has no API for it, so neither has OpenTofu: this drives the app
 * manifest flow, where a person only confirms in the browser. Everything after that (secrets, environments, the ruleset bypass) is
 * done by `bun run infra:bootstrap apply` from the values stored here.
 *
 *   bun run infra:bootstrap apps                 every app that does not exist yet
 *   bun run infra:bootstrap apps workflows       only that one
 *
 * For each app without TF_VAR_<app>_app_id in infra/cloud/bootstrap.enc.env: opens a local page that sends the manifest to GitHub,
 * exchanges the one-time code for the app's id and private key, stores both through `sops set` (the key as base64, from stdin, never
 * printed) and waits until the app is installed on the repository. Rerun it if the installation was missed. Needs `sops` with a
 * current recipient key and an owner of the GitHub account. The logo is the one thing left to a person: neither the manifest nor the
 * API accepts it, so the script ends each app by printing where to upload it.
 */
import { createSign, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { inflateSync } from "node:zlib";
import { parseRepository } from "./sops-keys";

const SECRETS = resolve(import.meta.dir, "../infra/cloud/bootstrap.enc.env");
const ICON = resolve(import.meta.dir, "../icon.png");
const WAIT_MS = 15 * 60_000;

export const APPS = {
	release: {
		description: "Pushes the release commit and tag of the stable workflow.",
		permissions: { contents: "write" },
	},
	workflows: {
		description:
			"Pushes branches and opens pull requests for the workflows. Cannot bypass the protection of the default branch.",
		permissions: { contents: "write", pull_requests: "write" },
	},
} as const;
export type AppName = keyof typeof APPS;

interface Repository {
	name: string;
	owner: string;
}

export function manifestFor(app: AppName, repository: Repository, redirectUrl: string) {
	return {
		default_events: [],
		default_permissions: APPS[app].permissions,
		description: APPS[app].description,
		// GitHub allows 34 characters, unique across all accounts; the name can still be edited on its page.
		name: `${repository.name}-${app}`.slice(0, 34),
		public: false,
		redirect_url: redirectUrl,
		url: `https://github.com/${repository.owner}/${repository.name}`,
	};
}

export const variablesOf = (app: AppName) => {
	const prefix = `TF_VAR_${app.replaceAll("-", "_")}_app`;
	return { id: `${prefix}_id`, key: `${prefix}_private_key` };
};

/** Names are plaintext in the dotenv format, so nothing is decrypted to know what exists. */
export const hasVariable = (encrypted: string, name: string) => new RegExp(`^${name}=`, "m").test(encrypted);

/** Apps whose id is not yet stored in `infra/cloud/bootstrap.enc.env`. */
export const missingApps = (encrypted: string): AppName[] =>
	(Object.keys(APPS) as AppName[]).filter(app => !hasVariable(encrypted, variablesOf(app).id));

/** Short-lived token with which an app authenticates as itself. */
export function appToken(id: number, privateKey: string, now = Math.floor(Date.now() / 1000)) {
	const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
	const content = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({ exp: now + 540, iat: now - 60, iss: String(id) })}`;
	return `${content}.${createSign("RSA-SHA256").update(content).sign(privateKey, "base64url")}`;
}

async function github(path: string, init: RequestInit = {}) {
	return fetch(`https://api.github.com${path}`, {
		...init,
		headers: { accept: "application/vnd.github+json", "user-agent": "infra-bootstrap", ...init.headers },
	});
}

function sops(...args: string[]) {
	return Bun.spawnSync(["sops", ...args, SECRETS], { stderr: "pipe", stdout: "pipe" });
}

/** Parses the dotenv lines of a decrypted SOPS file and merges entries, sorted alphabetically by key. */
export function upsertSortedDotenv(text: string, entries: Record<string, string>): string {
	const values: Record<string, string> = {};
	for (const line of text.split("\n")) {
		const match = /^([A-Za-z_]\w*)=(.*)$/.exec(line.trim());
		if (match) values[match[1] as string] = match[2] as string;
	}
	const merged = { ...values, ...entries };
	return Object.keys(merged)
		.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
		.map(name => `${name}=${merged[name]}\n`)
		.join("");
}

/** Adds variables to an encrypted dotenv file and re-encrypts it, lines sorted alphabetically by name, never writing plaintext to disk. */
export function storeVariables(entries: Record<string, string>, file = SECRETS) {
	const decrypted = Bun.spawnSync(["sops", "decrypt", file], { stderr: "pipe", stdout: "pipe" });
	if (decrypted.exitCode !== 0)
		throw new Error(`cannot decrypt ${file}: ${decrypted.stderr.toString().trim()}`);
	const dotenv = upsertSortedDotenv(decrypted.stdout.toString(), entries);
	const reencrypted = Bun.spawnSync(
		[
			"sops",
			"encrypt",
			"--filename-override",
			file,
			"--input-type",
			"dotenv",
			"--output-type",
			"dotenv",
			"/dev/stdin",
		],
		{ stderr: "pipe", stdin: Buffer.from(dotenv), stdout: "pipe" },
	);
	if (reencrypted.exitCode !== 0)
		throw new Error(`sops encrypt failed: ${reencrypted.stderr.toString().trim()}`);
	if (reencrypted.stdout.length === 0) throw new Error("sops encrypt produced no output");
	writeFileSync(file, reencrypted.stdout);
}

const escapeHtml = (text: string) => text.replace(/[&<>"]/g, character => `&#${character.charCodeAt(0)};`);

/** Resolves with the one-time code GitHub hands back after the person confirms. */
async function confirmInBrowser(app: AppName, repository: Repository, action: string) {
	const state = randomBytes(24).toString("hex");
	const { promise, resolve: done } = Promise.withResolvers<string>();
	const server = Bun.serve({
		fetch(request) {
			const url = new URL(request.url);
			const html = (body: string, status = 200) =>
				new Response(`<!doctype html><meta charset="utf-8"><title>${app}</title>${body}`, {
					headers: { "content-type": "text/html; charset=utf-8" },
					status,
				});
			if (url.pathname === "/callback") {
				const code = url.searchParams.get("code");
				if (!code || url.searchParams.get("state") !== state) return html("Invalid callback.", 400);
				done(code);
				return html("App created. Go back to the terminal: it still has to be installed.");
			}
			if (url.pathname !== "/") return html("Not found.", 404);
			const manifest = JSON.stringify(
				manifestFor(app, repository, `http://localhost:${url.port}/callback`),
			);
			return html(
				`<form method="post" action="${action}?state=${state}"><input type="hidden" name="manifest" value="${escapeHtml(manifest)}"><button>Create ${app} on GitHub</button></form>`,
			);
		},
		hostname: "127.0.0.1",
		port: 0,
	});
	console.log(`${app}: open http://localhost:${server.port} and confirm the app on GitHub.`);
	const timeout = setTimeout(() => done(""), WAIT_MS);
	const code = await promise;
	clearTimeout(timeout);
	await Bun.sleep(200); // lets the browser receive the last page
	await server.stop(true);
	if (!code) throw new Error("nobody confirmed the app in time");
	return code;
}

/** What to do by hand to give an app the project's icon; `newAppUrl` is the page where the account creates its apps. */
interface Icon {
	background?: string;
	path: string;
}

const paeth = (left: number, up: number, upLeft: number) => {
	const estimate = left + up - upLeft;
	const toLeft = Math.abs(estimate - left);
	const toUp = Math.abs(estimate - up);
	const toUpLeft = Math.abs(estimate - upLeft);
	return toLeft <= toUp && toLeft <= toUpLeft ? left : toUp <= toUpLeft ? up : upLeft;
};

/** Decodes an 8-bit, non-interlaced PNG (colour or grey, with or without alpha) into RGBA pixels. */
export function decodePng(bytes: Uint8Array) {
	if (Buffer.from(bytes.subarray(0, 8)).toString("hex") !== "89504e470d0a1a0a")
		throw new Error("not a PNG");
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	let width = 0;
	let height = 0;
	let channels = 0;
	const data: Uint8Array[] = [];
	for (let offset = 8; offset < bytes.length;) {
		const length = view.getUint32(offset);
		const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
		const body = bytes.subarray(offset + 8, offset + 8 + length);
		offset += 12 + length;
		if (type !== "IHDR") {
			if (type === "IDAT") data.push(body);
			continue;
		}
		const header = new DataView(body.buffer, body.byteOffset, body.byteLength);
		width = header.getUint32(0);
		height = header.getUint32(4);
		channels = ({ 0: 1, 2: 3, 4: 2, 6: 4 } as Record<number, number>)[body[9]!] ?? 0;
		if (!channels || body[8] !== 8 || body[12] !== 0)
			throw new Error("PNG must be 8-bit, non-interlaced and colour or grey");
	}
	const raw = inflateSync(Buffer.concat(data));
	const stride = width * channels;
	const pixels: [number, number, number, number][] = [];
	let previous = new Uint8Array(stride);
	for (let y = 0, cursor = 0; y < height; y++, cursor += stride + 1) {
		const filter = raw[cursor]!;
		const current = new Uint8Array(stride);
		for (let i = 0; i < stride; i++) {
			const left = i >= channels ? current[i - channels]! : 0;
			const up = previous[i]!;
			const upLeft = i >= channels ? previous[i - channels]! : 0;
			const predictor = [0, left, up, (left + up) >> 1, paeth(left, up, upLeft)][filter]!;
			current[i] = (raw[cursor + 1 + i]! + predictor) & 0xff;
		}
		for (let x = 0; x < width; x++) {
			const p = x * channels;
			const grey = channels <= 2;
			const r = current[p]!;
			const a = channels === 4 ? current[p + 3]! : channels === 2 ? current[p + 1]! : 255;
			pixels.push([r, grey ? r : current[p + 1]!, grey ? r : current[p + 2]!, a]);
		}
		previous = current;
	}
	return { height, pixels, width };
}

/** The most common opaque colour along the icon's edge, as #RRGGBB: the badge colour that makes its outline disappear. */
export function logoBackground(bytes: Uint8Array): string | undefined {
	const { height, pixels, width } = decodePng(bytes);
	const counts = new Map<string, number>();
	const count = (x: number, y: number) => {
		const [r, g, b, a] = pixels[y * width + x]!;
		if (a < 200) return;
		const hex = `#${[r, g, b]
			.map(part => part.toString(16).padStart(2, "0"))
			.join("")
			.toUpperCase()}`;
		counts.set(hex, (counts.get(hex) ?? 0) + 1);
	};
	for (let x = 0; x < width; x++) {
		count(x, 0);
		count(x, height - 1);
	}
	for (let y = 1; y < height - 1; y++) {
		count(0, y);
		count(width - 1, y);
	}
	let best: string | undefined;
	for (const [colour, occurrences] of counts)
		if (!best || occurrences > (counts.get(best) ?? 0)) best = colour;
	return best;
}

export const logoInstructions = (newAppUrl: string, slug: string, icon: Icon) =>
	[
		`Optional: give it the project's icon at ${newAppUrl.replace(/\/new$/, "")}/${slug} (Display information > Upload a logo).`,
		`  Logo: ${icon.path}`,
		icon.background
			? `  Badge background color: ${icon.background} (the icon's own edge colour, so its outline disappears).`
			: "  Badge background color: the icon's own background colour.",
	].join("\n");

async function waitForInstallation(
	repository: Repository,
	created: { html_url: string; id: number; pem: string },
) {
	console.log(
		`Install it on ${repository.owner}/${repository.name} only ("Only select repositories"): ${created.html_url}/installations/new`,
	);
	const deadline = Date.now() + WAIT_MS;
	while (Date.now() < deadline) {
		const response = await github(`/repos/${repository.owner}/${repository.name}/installation`, {
			headers: { authorization: `Bearer ${appToken(created.id, created.pem)}` },
		});
		if (response.ok) return true;
		await Bun.sleep(3000);
	}
	return false;
}

async function main() {
	const requested = process.argv.slice(2);
	const ifMissing = requested.includes("--if-missing");
	const names = requested.filter(arg => arg !== "--if-missing");
	const appNames = (names.length ? names : Object.keys(APPS)) as AppName[];
	const unknown = appNames.filter(name => !(name in APPS));
	if (unknown.length)
		throw new Error(`unknown app ${unknown.join(", ")}; use ${Object.keys(APPS).join(", ")}`);
	if (ifMissing) {
		const encrypted = readFileSync(SECRETS, "utf8");
		if (appNames.every(app => hasVariable(encrypted, variablesOf(app).id))) return;
	}
	const remote = Bun.spawnSync(["git", "remote", "get-url", "origin"], { cwd: import.meta.dir });
	const repository = parseRepository(remote.stdout.toString());
	if (!repository) throw new Error("cannot tell the GitHub repository from the `origin` remote");
	// Checked first: GitHub shows the private key only once, so it must be possible to store it.
	if (sops("decrypt").exitCode !== 0) throw new Error(`cannot decrypt ${SECRETS} with your key`);

	const owner = (await (await github(`/users/${repository.owner}`)).json()) as { type?: string };
	const settings =
		owner.type === "Organization"
			? `https://github.com/organizations/${repository.owner}/settings/apps/new`
			: "https://github.com/settings/apps/new";
	const icon: Icon = existsSync(ICON)
		? { background: logoBackground(readFileSync(ICON)), path: ICON }
		: { path: `${ICON} (missing: add a square PNG, at least 200x200)` };
	for (const app of appNames) {
		const { id, key } = variablesOf(app);
		if (hasVariable(readFileSync(SECRETS, "utf8"), id)) {
			if (!ifMissing) console.log(`${app}: ${id} already exists; nothing to create.`);
			continue;
		}
		const code = await confirmInBrowser(app, repository, settings);
		const response = await github(`/app-manifests/${code}/conversions`, { method: "POST" });
		if (!response.ok) throw new Error(`GitHub refused the app code (${response.status})`);
		const created = (await response.json()) as {
			html_url: string;
			id: number;
			pem: string;
			slug: string;
		};
		storeVariables({ [id]: String(created.id), [key]: Buffer.from(created.pem).toString("base64") });
		console.log(`${app}: stored ${id} and ${key} in infra/cloud/bootstrap.enc.env.`);
		if (!(await waitForInstallation(repository, created)))
			console.warn(`${app}: not installed yet; its token will not work until you open the link above.`);
		console.log(logoInstructions(settings, created.slug, icon));
	}
	if (!ifMissing)
		console.log("Now run `bun run infra:bootstrap apply`, then commit bootstrap.enc.env and the state.");
}

if (import.meta.main)
	await main().catch(error => {
		console.error(`github-apps: ${error.message}`);
		process.exit(1);
	});
