import { expect, test } from "bun:test";
import {
	chmodSync,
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
import { join } from "node:path";
import { keyCount, parseOptions } from "../sops-migrate-env";

const scripts = join(import.meta.dir, "..");

function sandbox() {
	const root = mkdtempSync(join(tmpdir(), "migrate-env-"));
	const bin = join(root, "bin");
	const capture = join(root, "capture");
	mkdirSync(join(root, "scripts"));
	mkdirSync(bin);
	mkdirSync(capture);
	for (const name of ["sops-migrate-env.ts", "dotenv-unquote.ts"]) {
		cpSync(join(scripts, name), join(root, "scripts", name));
	}
	const sops = join(bin, "sops");
	writeFileSync(
		sops,
		`#!/bin/sh
args="$*"
cat > "$CAPTURE/stdin-$(echo "$args" | tr ' /' '__').env"
echo "ENC"
`,
		{ mode: 0o755 },
	);
	chmodSync(sops, 0o755);
	return { bin, capture, root };
}

const run = (root: string, bin: string, args: string[]) =>
	Bun.spawnSync([process.execPath, join(root, "scripts/sops-migrate-env.ts"), ...args], {
		cwd: root,
		env: { CAPTURE: join(root, "capture"), PATH: `${bin}:/usr/bin:/bin` },
		stderr: "pipe",
		stdout: "pipe",
	});

test("parses options and counts keys", () => {
	expect(parseOptions(["--force", "--shared", "backend"])).toEqual({
		force: true,
		packages: ["backend"],
		shared: true,
	});
	expect(() => parseOptions(["--nope"])).toThrow("unknown option");
	expect(keyCount("# c\nA=1\n\nB=2\n")).toBe(2);
});

test("migrates a .env into an encrypted local.enc.env, unquoted and mode 600", () => {
	const { bin, capture, root } = sandbox();
	try {
		mkdirSync(join(root, "backend"));
		writeFileSync(join(root, "backend/.env"), 'DATABASE_URL="postgres://localhost/quote"\nPORT=3000\n');
		const result = run(root, bin, ["backend"]);
		expect(result.stderr.toString()).toBe("");
		expect(result.exitCode).toBe(0);
		expect(result.stdout.toString()).not.toContain("postgres");
		expect(existsSync(join(root, "backend/.env"))).toBe(false);
		const target = join(root, "backend/local.enc.env");
		expect(readFileSync(target, "utf8")).toBe("ENC\n");
		expect(statSync(target).mode & 0o777).toBe(0o600);
		const sent = readFileSync(
			join(
				capture,
				"stdin-encrypt_--filename-override_backend_local.enc.env_--input-type_dotenv_--output-type_dotenv__dev_stdin.env",
			),
			"utf8",
		);
		expect(sent).toBe("DATABASE_URL=postgres://localhost/quote\nPORT=3000\n");
	} finally {
		rmSync(root, { force: true, recursive: true });
	}
});

test("refuses to overwrite without --force and can target the shared dev file", () => {
	const { bin, root } = sandbox();
	try {
		mkdirSync(join(root, "frontend"));
		writeFileSync(join(root, "frontend/.env"), "A=1\n");
		writeFileSync(join(root, "frontend/local.enc.env"), "OLD");
		const refused = run(root, bin, ["frontend"]);
		expect(refused.exitCode).toBe(1);
		expect(readFileSync(join(root, "frontend/local.enc.env"), "utf8")).toBe("OLD");
		expect(existsSync(join(root, "frontend/.env"))).toBe(true);

		const shared = run(root, bin, ["--shared", "frontend"]);
		expect(shared.exitCode).toBe(0);
		expect(readFileSync(join(root, "frontend/dev.enc.env"), "utf8")).toBe("ENC\n");
		expect(existsSync(join(root, "frontend/.env"))).toBe(false);
	} finally {
		rmSync(root, { force: true, recursive: true });
	}
});
