import { afterEach, beforeEach, expect, test } from "bun:test";
import {
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { emptyDocument, emptyKeys, fillableKeys, missingPersonal, STEP_ORDER, STEPS } from "../onboard";

const available = Boolean(Bun.which("sops") && Bun.which("age-keygen") && Bun.which("git"));
const scripts = join(import.meta.dir, "..");
let root = "";
let home = "";

// The real scripts run from a throwaway checkout with their own home: the keys of whoever runs the tests are never touched.
beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "onboard-"));
	home = join(root, "home");
	mkdirSync(join(root, "scripts"));
	for (const name of [
		"onboard.ts",
		"ask.ts",
		"db-provision.ts",
		"service-adapters.ts",
		"github-apps.ts",
		"sops-keys.ts",
		"sops-add.ts",
		"dotenv-unquote.ts",
	])
		cpSync(join(scripts, name), join(root, "scripts", name));
	run(["git", "init", "-q"]);
});
afterEach(() => rmSync(root, { force: true, recursive: true }));

function run(command: string[], env: Record<string, string> = {}, stdin = "") {
	const result = Bun.spawnSync(command, {
		cwd: root,
		env: { HOME: home, PATH: process.env.PATH, ...env },
		stdin: Buffer.from(stdin),
	});
	return { code: result.exitCode, out: result.stdout.toString(), text: `${result.stdout}${result.stderr}` };
}
const onboard = (...args: string[]) => run([process.execPath, join(root, "scripts/onboard.ts"), ...args]);
const evaluate = (code: string) =>
	run([process.execPath, "-e", `process.chdir(${JSON.stringify(root)}); ${code}`]);
const keys = () => join(home, ".config/sops/age/keys.txt");
const personal = () => join(home, ".config/sops/age/personal.txt");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const publicKey = (file: string) => run(["age-keygen", "-y", file]).out.trim();
function write(path: string, text: string) {
	mkdirSync(dirname(join(root, path)), { recursive: true });
	writeFileSync(join(root, path), text);
}
function newKey(file: string) {
	mkdirSync(dirname(file), { recursive: true });
	run(["age-keygen", "-pq=false", "-o", file]);
	return publicKey(file);
}
/** Encrypted for somebody else, like the files of a fresh clone. */
function project(files: Record<string, string>) {
	const other = newKey(join(root, "other.txt"));
	write(".sops.yaml", `creation_rules:\n  - path_regex: .*\n    age: ${other}\n`);
	for (const [file, text] of Object.entries(files)) {
		const type = file.endsWith(".env") ? "dotenv" : "yaml";
		const args = ["--filename-override", file, "--input-type", type, "--output-type", type, "/dev/stdin"];
		write(file, run(["sops", "encrypt", ...args], {}, text).out);
		run(["git", "add", file]);
	}
	return other;
}

test("empty names are listed without decrypting, and filled documents are recognized", () => {
	expect(emptyKeys("A=\nB=ENC[x]\nsops_mac=\n")).toEqual(["A"]);
	expect(emptyKeys('A: ""\nB: ENC[x]\nsops:\n  age: ""\n')).toEqual(["A"]);
	expect(emptyDocument("a.enc.env", "A=\nsops_mac=ENC[x]\n")).toBe("A=\n");
	expect(emptyDocument("a.enc.yaml", 'A: ""\nsops:\n  mac: ENC[x]\n')).toBe('A: ""\n');
	expect(emptyDocument("a.enc.env", "A=ENC[x]\nsops_mac=ENC[x]\n")).toBeUndefined();
	const secret = (name: string, value: string) =>
		`kind: SopsSecret\nmetadata:\n  name: app-env\nspec:\n  secretTemplates:\n    - name: ${name}\n      stringData:\n        A: ${value}\n`;
	expect(emptyDocument("s.enc.yaml", `${secret("ENC[x]", '""')}sops:\n  mac: ENC[x]\n`)).toBe(
		secret("app-env", '""'),
	);
	expect(emptyDocument("s.enc.yaml", secret("ENC[x]", "ENC[y]"))).toBeUndefined();
});

test("only personal addresses listed in dev.enc.env and absent locally are missing", () => {
	const dev = "DATABASE_URL=ENC[x]\nPORT=3333\nREDIS_URL=\n";
	expect(missingPersonal(dev, "")).toEqual({ DATABASE_URL: "", REDIS_URL: "" });
	expect(missingPersonal(dev, "DATABASE_URL=ENC[y]\n")).toEqual({ REDIS_URL: "" });
	expect(missingPersonal(dev, "DATABASE_URL=postgres://mine\nREDIS_URL=redis://mine\n")).toEqual({});
});

test("dev secret prompts skip per-person service URLs", () => {
	expect(
		fillableKeys("backend/dev.enc.env", "DATABASE_URL=\nDATABASE_DEV_URL=\nBETTER_AUTH_SECRETS=\n"),
	).toEqual(["BETTER_AUTH_SECRETS"]);
	expect(fillableKeys("infra/compose/production.enc.env", "DATABASE_URL=\nBETTER_AUTH_SECRETS=\n")).toEqual(
		["DATABASE_URL", "BETTER_AUTH_SECRETS"],
	);
});

test("key creates a private key sops can use and is repeatable", () => {
	if (!available) return;
	expect(onboard("key").code).toBe(0);
	const before = readFileSync(keys(), "utf8");
	expect(before).toContain("AGE-SECRET-KEY-");
	expect(statSync(keys()).mode & 0o777).toBe(0o600);
	const again = onboard("key");
	expect(again.text).toContain(publicKey(personal()));
	expect(again.text).not.toContain("AGE-SECRET-KEY-");
	expect(readFileSync(keys(), "utf8")).toBe(before);
});

test("key keeps the keys that already exist", () => {
	if (!available) return;
	const existing = newKey(keys());
	expect(onboard("key").text).toContain(existing);
	expect(existsSync(personal())).toBe(false);
	const mine = newKey(personal());
	expect(onboard("key").code).toBe(0);
	expect(publicKey(keys()).split("\n")).toEqual([existing, mine]);
});

test("an unreadable key file is never replaced", () => {
	if (!available) return;
	mkdirSync(dirname(keys()), { recursive: true });
	writeFileSync(keys(), "damaged\n");
	expect(onboard("key").code).toBe(1);
	expect(readFileSync(keys(), "utf8")).toBe("damaged\n");
	expect(existsSync(personal())).toBe(false);
});

test("someone without access gets the command to send and changes nothing", () => {
	if (!available) return;
	project({ "backend/dev.enc.env": "A=\n" });
	onboard("key");
	const before = read(".sops.yaml");
	const { code, text } = onboard("access");
	expect(code).toBe(1);
	expect(text).toContain(`bun run sops:add ${publicKey(personal())} --to dev`);
	expect(read(".sops.yaml")).toBe(before);
});

test("local variables are encrypted for the person alone, before anyone grants access", () => {
	if (!available) return;
	const other = project({ "backend/dev.enc.env": "DATABASE_URL=\nPORT=3333\n" });
	onboard("key");
	expect(onboard("env").code).toBe(0);
	const file = read("backend/local.enc.env");
	expect(file).not.toContain(other);
	expect(run(["sops", "decrypt", "backend/local.enc.env"]).out).toBe("DATABASE_URL=\n");
	onboard("env");
	expect(read("backend/local.enc.env")).toBe(file);
});

test("filled local variables are kept and reused, and only the missing ones are added", () => {
	if (!available) return;
	project({
		"backend/dev.enc.env": "DATABASE_URL=\nREDIS_URL=\nPORT=3333\n",
		"packages/sql/dev.enc.env": "DATABASE_URL=\n",
	});
	onboard("key");
	const args = ["--age", publicKey(personal()), "--input-type", "dotenv", "--output-type", "dotenv"];
	write(
		"backend/local.enc.env",
		run(["sops", "encrypt", ...args, "/dev/stdin"], {}, "DATABASE_URL=mine\nZ=kept\n").out,
	);
	expect(onboard("status").text).toContain(
		"Your local variables: 1 missing in backend, 1 missing in packages/sql\n",
	);
	const { code, text } = run([process.execPath, join(root, "scripts/onboard.ts"), "env"], {
		REDIS_URL: "machine",
	});
	expect(code).toBe(0);
	expect(text).toContain("DATABASE_URL: already filled");
	expect(text).not.toContain("mine");
	const decrypt = (name: string) => run(["sops", "decrypt", `${name}/local.enc.env`]).out;
	expect(decrypt("backend")).toBe("DATABASE_URL=mine\nREDIS_URL=machine\nZ=kept\n");
	expect(decrypt("packages/sql")).toBe("DATABASE_URL=mine\n");
	const before = read("backend/local.enc.env");
	expect(onboard("env").text).toContain("All filled");
	expect(read("backend/local.enc.env")).toBe(before);
});

test("a fresh copy of the template changes hands, and its values can then be stored sorted", () => {
	if (!available) return;
	const other = project({ "backend/dev.enc.env": "Z=\nA=\n", "ci.enc.yaml": 'K: ""\n' });
	onboard("key");
	const key = publicKey(personal());
	const code = `const m = await import("./scripts/onboard.ts"); m.takeOver("${key}");`;
	expect(evaluate(code).code).toBe(0);
	for (const file of [".sops.yaml", "backend/dev.enc.env", "ci.enc.yaml"]) {
		expect(read(file)).toContain(key);
		expect(read(file)).not.toContain(other);
	}
	expect(run(["sops", "decrypt", "ci.enc.yaml"]).out).toBe('K: ""\n');
	const store = `const m = await import("./scripts/github-apps.ts"); m.storeVariables({ B: "x" }, "backend/dev.enc.env");`;
	expect(evaluate(store).code).toBe(0);
	expect(run(["sops", "decrypt", "backend/dev.enc.env"]).out).toBe("A=\nB=x\nZ=\n");
});

test("a project that holds values never changes hands", () => {
	if (!available) return;
	project({ "backend/dev.enc.env": "A=secret\n" });
	const before = [read(".sops.yaml"), read("backend/dev.enc.env")];
	const key = newKey(personal());
	const { code, text } = evaluate(`const m = await import("./scripts/onboard.ts"); m.takeOver("${key}");`);
	expect(code).not.toBe(0);
	expect(text).toContain("already holds values");
	expect([read(".sops.yaml"), read("backend/dev.enc.env")]).toEqual(before);
});

test("status changes nothing and unknown options are refused", () => {
	if (!available) return;
	const { code, out } = onboard("status");
	expect(code).toBe(1);
	expect(out).toStartWith("✓ Programs\n  ✓ age-keygen\n  ✓ git\n  ✓ sops\n✗ Your");
	expect(out).toContain("✗ Your encryption key (age): no age key on this machine\n✓ Access to");
	expect(existsSync(dirname(keys()))).toBe(false);
	expect(onboard("--dry-run").code).toBe(2);
	expect(onboard("nope").code).toBe(2);
});

test("service credentials nest the missing environments under each service", () => {
	if (!available) return;
	project({
		"backend/dev.enc.env": "DATABASE_URL=\n",
		"packages/sql/dev.enc.env": "DATABASE_URL=\n",
	});
	// The owner report checks every program; stub the ones the runner image may not ship.
	write("bin/tofu", "#!/bin/sh\nexit 0\n");
	run(["chmod", "+x", join(root, "bin/tofu")]);
	const { text } = run([process.execPath, join(root, "scripts/onboard.ts"), "status", "--owner"], {
		PATH: `${join(root, "bin")}:${process.env.PATH}`,
	});
	expect(text).toContain("✗ Service roles and credentials\n  PostgreSQL\n      - dev\n      - test\n");
});

test("a step that errors retries instead of moving on", async () => {
	if (!available) return;
	write(
		"bin/gh",
		`#!/bin/sh
case "$1 $2" in
  "auth status") [ -f "${root}/gh-ok" ] ;;
  "auth login")
    if [ -f "${root}/gh-fail-once" ]; then rm "${root}/gh-fail-once"; exit 1; fi
    touch "${root}/gh-ok" ;;
  *) exit 1 ;;
esac
`,
	);
	run(["chmod", "+x", join(root, "bin/gh")]);
	write("gh-fail-once", "");
	let screen = "";
	const child = Bun.spawn([process.execPath, join(root, "scripts/onboard.ts"), "github"], {
		cwd: root,
		env: { HOME: home, PATH: `${join(root, "bin")}:${process.env.PATH}`, TERM: "xterm" },
		terminal: {
			cols: 120,
			data: (_terminal, chunk) => {
				screen += new TextDecoder().decode(chunk);
			},
			rows: 30,
		},
	});
	const code = await child.exited;
	child.terminal?.close();
	expect(code).toBe(0);
	expect(existsSync(join(root, "gh-ok"))).toBe(true);
	expect(screen).toContain("onboard: ");
	expect(screen).toContain("Retrying GitHub");
});

test("each program is checked on its own line, with how to install it below", () => {
	for (const name of ["age-keygen", "git"]) {
		write(`bin/${name}`, "#!/bin/sh\n");
		run(["chmod", "+x", join(root, "bin", name)]);
	}
	for (const step of ["status", "tools"]) {
		const { code, out } = run([process.execPath, join(root, "scripts/onboard.ts"), step], {
			PATH: join(root, "bin"),
		});
		expect(code).toBe(1);
		expect(out.trimStart()).toStartWith(
			"✗ Programs\n  ✓ age-keygen\n  ✓ git\n  ✗ sops: not installed\n      Install it: https://github.com/getsops/sops/releases\n\nStill pending: tools.",
		);
	}
});

test("status never waits for an MFA code, which only the aws step asks for", async () => {
	const bin = join(root, "bin");
	const tool = (name: string, body: string) => {
		write(`bin/${name}`, `#!/bin/sh\n${body}\n`);
		run(["chmod", "+x", join(bin, name)]);
	};
	for (const name of ["age-keygen", "gh", "sops", "tofu"]) tool(name, "exit 0");
	// Like the CLI: asks on the terminal when there is one, otherwise on stdin.
	tool(
		"aws",
		`[ "$1" = sts ] || exit 1\nif (: </dev/tty) 2>/dev/null; then echo asked >> "${root}/asked"; fi\nread -r code\nexit 1`,
	);
	const start = async (...args: string[]) => {
		const child = Bun.spawn([process.execPath, join(root, "scripts/onboard.ts"), ...args], {
			cwd: root,
			env: { HOME: home, PATH: `${bin}:${process.env.PATH}` },
			terminal: { cols: 200, rows: 50 },
		});
		const timer = setTimeout(() => child.kill("SIGKILL"), 5000);
		const code = await child.exited;
		clearTimeout(timer);
		child.terminal?.close();
		return code;
	};
	expect(await start("status", "--owner")).toBe(1);
	expect(existsSync(join(root, "asked"))).toBe(false);
	await start("aws");
	expect(existsSync(join(root, "asked"))).toBe(true);
});

test("every step has a place in the order, with the values before the bootstrap", () => {
	expect([...STEP_ORDER].sort()).toEqual(Object.keys(STEPS).sort());
	expect(STEP_ORDER.indexOf("secrets")).toBeLessThan(STEP_ORDER.indexOf("bootstrap"));
});

test("a full run creates the key before the steps that need it", () => {
	if (!available) return;
	project({ "backend/dev.enc.env": "DATABASE_URL=\nPORT=3333\n" });
	const { text } = onboard("--member");
	expect(text).toContain(`bun run sops:add ${publicKey(personal())} --to dev`);
	expect(run(["sops", "decrypt", "backend/local.enc.env"]).out).toBe("DATABASE_URL=\n");
});

/** Answers `ask` in a 20-column terminal, once its prompt is on screen. Returns what was drawn, one entry per redraw. */
async function typeInto(typed: string) {
	let screen = "";
	let sent = false;
	const code = `const m = await import("./scripts/onboard.ts"); await m.ask("VALUE:", { erase: true }); process.exit(0);`;
	const child = Bun.spawn([process.execPath, "-e", code], {
		cwd: root,
		env: { HOME: home, PATH: process.env.PATH, TERM: "xterm" },
		terminal: {
			cols: 20,
			data(terminal, chunk) {
				screen += new TextDecoder().decode(chunk);
				if (sent || !screen.includes("VALUE: ")) return;
				sent = true;
				terminal.write(typed);
			},
			rows: 24,
		},
	});
	const exitCode = await child.exited;
	await Bun.sleep(50);
	child.terminal?.close();
	return { exitCode, frames: screen.split("\x1b[J"), screen };
}

test("a typed value is visible until Enter, then every row it took is erased", async () => {
	for (const [value, rows] of [
		["short", 0],
		["exactly-13-ch", 1],
		["exactly-13-ch-and-a-second-full-1", 2],
		["a-value-that-wraps-over-three-rows", 2],
	] as const) {
		const { exitCode, frames } = await typeInto(`${value}\r`);
		expect(exitCode).toBe(0);
		expect(frames.at(-2)).toContain(`VALUE: ${value}`);
		// The last redraw starts by going back to the row of the question.
		expect(frames.at(-2)?.endsWith(`${rows ? `\x1b[${rows}A` : "C"}\r`)).toBe(true);
		expect(frames.at(-1)?.trim()).toBe("VALUE: [hidden]");
	}
});

test("the other lines of a multi-line paste never reach the screen", async () => {
	const { frames, screen } = await typeInto("first\rsecond\rthird\r");
	expect(frames.at(-1)?.trim()).toBe("VALUE: [hidden]");
	expect(screen).not.toContain("second");
	expect(screen).not.toContain("third");
});

test("interrupting a question erases what was typed", async () => {
	const { exitCode, frames } = await typeInto("a-value-that-wraps\x03");
	expect(exitCode).toBe(130);
	expect(frames.at(-2)?.endsWith("\x1b[1A\r")).toBe(true);
	expect(frames.at(-1)?.trim()).toBe("VALUE:");
});

/** Runs a step in a wide terminal, sending each answer once its question is on screen. */
async function converse(step: string, answers: [question: string, answer: string][]) {
	let screen = "";
	const pending = [...answers];
	const child = Bun.spawn([process.execPath, join(root, "scripts/onboard.ts"), step], {
		cwd: root,
		env: {
			HOME: home,
			PATH: process.env.PATH,
			SOPS_AGE_KEY_FILE: join(root, "other.txt"),
			TERM: "xterm",
		},
		terminal: {
			cols: 300,
			data(terminal, chunk) {
				screen += new TextDecoder().decode(chunk);
				if (!pending[0] || !screen.includes(pending[0][0])) return;
				terminal.write(`${pending.shift()?.[1]}\r`);
			},
			rows: 50,
		},
	});
	await child.exited;
	await Bun.sleep(50);
	child.terminal?.close();
	return { screen, unasked: pending.map(([question]) => question) };
}

test("every question says where its value is stored", async () => {
	if (!available) return;
	project({
		".github/secrets/prod.enc.yaml": 'GRAFANA_TOKEN: ""\n',
		".github/secrets/staging.enc.yaml": 'GRAFANA_TOKEN: ""\n',
		"backend/dev.enc.env": "RESEND_API_KEY=\n",
		"infra/cloud/bootstrap.enc.env":
			"CLOUDFLARE_API_TOKEN=x\nGITHUB_TOKEN=\nTF_SECRET=x\nTF_VAR_base_domain=x\nTF_VAR_cloudflare_account_id=x\nTF_VAR_prod_reviewer_ids=x\n",
	});
	const secrets = await converse("secrets", [
		["[bootstrap] GITHUB_TOKEN", "one"],
		["backend/dev.enc.env (development", "y"],
		["[backend, dev] RESEND_API_KEY", "two"],
		[".github/secrets/staging.enc.yaml (staging", "y"],
		["[.github secret, staging] GRAFANA_TOKEN", "three"],
		[".github/secrets/prod.enc.yaml (prod", "y"],
		["[.github secret, prod] GRAFANA_TOKEN", "four"],
	]);
	expect(secrets.unasked).toEqual([]);
	expect(secrets.screen).toContain(".github/vars/staging.env");
	const decrypt = (file: string) =>
		run(["sops", "decrypt", file], { SOPS_AGE_KEY_FILE: join(root, "other.txt") }).out;
	expect(decrypt("infra/cloud/bootstrap.enc.env")).toContain("GITHUB_TOKEN=one\n");
	expect(decrypt("backend/dev.enc.env")).toBe("RESEND_API_KEY=two\n");
	expect(decrypt(".github/secrets/staging.enc.yaml")).toBe("GRAFANA_TOKEN: three\n");
	expect(decrypt(".github/secrets/prod.enc.yaml")).toBe("GRAFANA_TOKEN: four\n");

	write("backend/dev.enc.env", "DATABASE_URL=\n");
	write("packages/sql/dev.enc.env", "DATABASE_URL=\n");
	const env = await converse("env", [["[local: backend, packages/sql] DATABASE_URL:", "mine"]]);
	expect(env.unasked).toEqual([]);
	expect(decrypt("packages/sql/local.enc.env")).toBe("DATABASE_URL=mine\n");
});
