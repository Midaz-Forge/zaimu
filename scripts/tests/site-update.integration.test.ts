import { afterAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const root = resolve(import.meta.dir, "../..");
const script = (name: string) => join(root, ".github/scripts", name);
const folders: string[] = [];

function sandbox(files: Record<string, string> = {}) {
	const folder = mkdtempSync(join(tmpdir(), "site-update-"));
	folders.push(folder);
	for (const [name, text] of Object.entries(files)) {
		mkdirSync(dirname(join(folder, name)), { recursive: true });
		writeFileSync(join(folder, name), text);
	}
	return folder;
}

function run(command: string[], cwd: string, env: Record<string, string> = {}) {
	const result = Bun.spawnSync(command, {
		cwd,
		env: { HOME: cwd, PATH: process.env.PATH, PYTHONDONTWRITEBYTECODE: "1", ...env },
		stderr: "pipe",
		stdout: "pipe",
	});
	if (result.exitCode !== 0) throw new Error(`${result.stdout}${result.stderr}`);
	return result.stdout.toString().trim();
}

afterAll(() => {
	for (const folder of folders) rmSync(folder, { force: true, recursive: true });
});

describe("native fingerprint", () => {
	const folder = sandbox();
	const shell = (path: string) => join(folder, "frontend/src-tauri", path);
	const git = (...args: string[]) =>
		run(
			[
				"git",
				"-c",
				"user.name=test",
				"-c",
				"user.email=test@example.com",
				"-c",
				"commit.gpgsign=false",
				...args,
			],
			folder,
		);
	const commit = () => {
		git("add", "-A");
		git("commit", "-qm", "change");
	};
	const fingerprint = (env: Record<string, string> = {}) =>
		run(["python3", script("site-update.py"), "fingerprint"], folder, env);

	test("ignores a release's version bump and changes with native code or build settings", () => {
		const listed = run(
			[
				"git",
				"ls-files",
				"frontend/src-tauri",
				"package.json",
				"frontend/package.json",
				".github/scripts",
				"branding/defaults/tauri.conf.json",
			],
			root,
		);
		for (const file of listed.split("\n")) {
			mkdirSync(dirname(join(folder, file)), { recursive: true });
			cpSync(join(root, file), join(folder, file));
		}
		git("init", "-q");
		commit();
		const original = fingerprint();
		expect(original).toMatch(/^[0-9a-f]{64}$/);

		run(["python3", script("set-version.py"), "7.8.9"], folder);
		commit();
		expect(fingerprint()).toBe(original);
		writeFileSync(join(folder, "frontend/index.html"), "a site change");
		commit();
		expect(fingerprint()).toBe(original);
		// Builds edit generated native files: only commits count.
		const code = readFileSync(shell("src/lib.rs"), "utf8");
		writeFileSync(shell("src/lib.rs"), `${code}\n// changed`);
		expect(fingerprint()).toBe(original);
		expect(fingerprint({ ANDROID_TARGET_SDK: "99" })).not.toBe(original);
		commit();
		expect(fingerprint()).not.toBe(original);
	});
});

describe("site bundle", () => {
	const site = {
		"assets/app.js": "console.log(1)",
		"assets/large.wasm": "wasm".repeat(5000),
		"index.html": "<html></html>",
	};

	test("every file can be unpacked alone from its own byte range", () => {
		const folder = sandbox(
			Object.fromEntries(Object.entries(site).map(([name, text]) => [`dist/${name}`, text])),
		);
		cpSync(join(root, "frontend/src-tauri"), join(folder, "frontend/src-tauri"), {
			filter: source => !/\/(gen|target|build|icons)(\/|$)/.test(source),
			recursive: true,
		});
		run(["git", "init", "-q"], folder);
		run(["git", "add", "frontend/src-tauri/tauri.conf.json"], folder);
		run(
			[
				"git",
				"-c",
				"user.name=t",
				"-c",
				"user.email=t@example.com",
				"-c",
				"commit.gpgsign=false",
				"commit",
				"-qm",
				"x",
			],
			folder,
		);
		run(["python3", script("site-update.py"), "bundle", "dist", "."], folder, {
			BUILD_NUMBER: "42",
			CHANNEL: "nightly",
			EXPECTED_VERSION: "0.0.0-nightly.4",
		});
		const payload = JSON.parse(readFileSync(join(folder, "site-payload.json"), "utf8"));
		expect(payload).toMatchObject({
			build: 42,
			channel: "nightly",
			kind: "site-update",
			version: "0.0.0-nightly.4",
		});
		expect(Object.keys(payload.files).sort()).toEqual(Object.keys(site).sort());
		const bundle = readFileSync(join(folder, "site.bin"));
		for (const [name, text] of Object.entries(site)) {
			const { length, offset, sha256, size } = payload.files[name];
			const contents = Buffer.from(
				Bun.gunzipSync(new Uint8Array(bundle.subarray(offset, offset + length))),
			);
			expect(contents.toString()).toBe(text);
			expect(size).toBe(text.length);
			expect(sha256).toBe(createHash("sha256").update(text).digest("hex"));
		}
	});

	test("each variant is packed by exactly one build", () => {
		const folder = sandbox();
		run(["python3", script("plan-cd.py")], root, {
			CD_MODE: "apps",
			CHANNEL: "nightly",
			GITHUB_OUTPUT: join(folder, "output"),
			GITHUB_REPOSITORY: "example/app",
			GITHUB_RUN_NUMBER: "4",
			GITHUB_SHA: "0".repeat(40),
			GITHUB_STEP_SUMMARY: join(folder, "summary"),
			PUBLISH: "true",
			VARIANTS: "one\ntwo",
		});
		const matrix = /^matrix=(.*)$/m.exec(readFileSync(join(folder, "output"), "utf8"))?.[1] ?? "[]";
		const packed = new Map<string, number>();
		for (const { site: packs, variant } of JSON.parse(matrix))
			packed.set(variant.slug, (packed.get(variant.slug) ?? 0) + Number(packs));
		expect(packed.size).toBeGreaterThan(0);
		expect([...packed.values()].every(count => count === 1)).toBe(true);
	});

	test("the signed payload reaches the release and the CDN mirror untouched", () => {
		const payload = JSON.stringify({ build: 42, version: "1.2.3" });
		const metadata = { commit: "abc", platform: "linux", signed: false, variant: "", version: "1.2.3" };
		const folder = sandbox({
			"bin/aws": [
				"#!/bin/sh",
				'case "$2" in',
				'  cp) echo "$4" >> "$UPLOADS"; case "$3" in *.json) cp "$3" "$UPLOADS.json";; esac;;',
				'  ls) printf "%s" "$S3_LS_OUTPUT";;',
				'  rm) echo "$3" >> "$DELETES";;',
				"esac",
			].join("\n"),
			"downloaded/app-linux/metadata.json": JSON.stringify(metadata),
			"downloaded/app-linux/release/site_1.2.3.bin": "bundle",
			"downloaded/app-linux/site.json": JSON.stringify({
				asset: "site_1.2.3.bin",
				payload,
				signature: "sig",
				version: "1.2.3",
			}),
		});
		run(["chmod", "+x", "bin/aws"], folder);
		run(["python3", script("prepare-release.py")], folder, {
			EXPECTED_VERSION: "1.2.3",
			GITHUB_OUTPUT: join(folder, "output"),
			GITHUB_REPOSITORY: "example/app",
			GITHUB_SHA: "abc",
			MATRIX: JSON.stringify([{ platform: "linux", site: true, variant: { slug: "", suffix: "" } }]),
			RELEASE_TAG: "v1.2.3",
		});
		expect(JSON.parse(readFileSync(join(folder, "release-assets/site.json"), "utf8"))).toEqual({
			payload,
			signature: "sig",
			url: "https://github.com/example/app/releases/download/v1.2.3/site_1.2.3.bin",
		});

		run(["python3", script("publish-updater-cdn.py")], folder, {
			AWS_ACCESS_KEY_ID: "x",
			AWS_SECRET_ACCESS_KEY: "x",
			CDN_URL: "https://cdn.example.com",
			CHANNEL: "stable",
			DELETES: join(folder, "deletes"),
			PATH: `${join(folder, "bin")}:${process.env.PATH}`,
			RUNNER_TEMP: folder,
			S3_BUCKET: "files",
			S3_ENDPOINT: "https://s3.example.com",
			S3_LS_OUTPUT: [
				"                           PRE 1.0.0/",
				"                           PRE 1.2.0/",
				"                           PRE 1.2.3/",
				"                           PRE nightly/",
				"2026-12-26 12:00:00       1234 latest.json",
				"",
			].join("\n"),
			UPLOADS: join(folder, "uploads"),
		});
		// The bundle first; a stable release also moves nightly installs on.
		expect(readFileSync(join(folder, "uploads"), "utf8").trim().split("\n")).toEqual([
			"s3://files/updates/1.2.3/site_1.2.3.bin",
			"s3://files/updates/site.json",
			"s3://files/updates/nightly/site.json",
		]);
		expect(JSON.parse(readFileSync(join(folder, "uploads.json"), "utf8"))).toEqual({
			payload,
			signature: "sig",
			url: "https://cdn.example.com/updates/1.2.3/site_1.2.3.bin",
		});
		// Keeps current (1.2.3) + previous (1.2.0) and leaves nightly/ untouched.
		expect(readFileSync(join(folder, "deletes"), "utf8").trim().split("\n")).toEqual([
			"s3://files/updates/1.0.0/",
		]);
	});

	test("nightly CDN publish keeps only the latest two versions using numeric order", () => {
		const payload = JSON.stringify({ build: 1001, version: "0.0.0-1001" });
		const folder = sandbox({
			"bin/aws": [
				"#!/bin/sh",
				'case "$2" in',
				'  cp) echo "$4" >> "$UPLOADS";;',
				'  ls) printf "%s" "$S3_LS_OUTPUT";;',
				'  rm) echo "$3" >> "$DELETES";;',
				"esac",
			].join("\n"),
			"release-assets/site_0.0.0-1001.bin": "bundle",
			"release-assets/site.json": JSON.stringify({
				payload,
				signature: "sig",
				url: "https://github.com/example/app/releases/download/r1001/site_0.0.0-1001.bin",
			}),
		});
		run(["chmod", "+x", "bin/aws"], folder);

		run(["python3", script("publish-updater-cdn.py")], folder, {
			AWS_ACCESS_KEY_ID: "x",
			AWS_SECRET_ACCESS_KEY: "x",
			CDN_URL: "https://cdn.example.com",
			CHANNEL: "nightly",
			DELETES: join(folder, "deletes"),
			PATH: `${join(folder, "bin")}:${process.env.PATH}`,
			RUNNER_TEMP: folder,
			S3_BUCKET: "files",
			S3_ENDPOINT: "https://s3.example.com",
			S3_LS_OUTPUT: [
				"                           PRE 0.0.0-998/",
				"                           PRE 0.0.0-999/",
				"                           PRE 0.0.0-1000/",
				"                           PRE 0.0.0-1001/",
				"2026-12-26 12:00:00       1234 site.json",
				"",
			].join("\n"),
			UPLOADS: join(folder, "uploads"),
		});
		expect(readFileSync(join(folder, "deletes"), "utf8").trim().split("\n")).toEqual([
			"s3://files/updates/nightly/0.0.0-999/",
			"s3://files/updates/nightly/0.0.0-998/",
		]);
	});
});
