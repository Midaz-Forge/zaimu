#!/usr/bin/env bun
/**
 * Builds a debug Zaimu app whose WebView loads the running Vite dev server instead of embedded assets
 * (docs/development/dev-stack.md). It installs beside the production app as "Zaimu Dev", or beside a
 * staging build as "Zaimu Staging" when passed `--profile staging`.
 *
 * Usage: `bun run tauri:devserver <desktop|windows|android|ios> [--profile <name>] [tauri build options]`
 *   desktop  installers for the host OS (Linux or macOS; Windows when run on Windows)
 *   windows  Windows installer cross-compiled with cargo-xwin and NSIS
 *   android  one debug APK per architecture; `--target` limits them
 *   ios      debug IPA (macOS with Xcode)
 *
 * `--profile` names the package suffix: `dev` (default) builds `com.midazforge.zaimu.dev` / "Zaimu Dev";
 * `staging` builds `com.midazforge.zaimu.staging` / "Zaimu Staging", so it installs alongside the
 * staging app instead of the production one.
 *
 * The URL is `TAURI_DEVSERVER_URL`, else `VITE_PUBLIC_WEB_URL`, injected by `sops-run` from `frontend/local.enc.env`.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export const platforms = ["desktop", "windows", "android", "ios"] as const;
export type Platform = (typeof platforms)[number];

/** Package-name suffix used to install the dev-server app beside another build. */
export type Profile = string;

export function devServerUrl(env: Record<string, string | undefined>): string {
	const value = env.TAURI_DEVSERVER_URL?.trim() || env.VITE_PUBLIC_WEB_URL?.trim();
	if (!value)
		throw new Error("Set TAURI_DEVSERVER_URL or VITE_PUBLIC_WEB_URL (sops frontend/local.enc.env)");
	const url = URL.parse(value);
	if (url?.protocol !== "http:" && url?.protocol !== "https:")
		throw new Error("The dev server URL must be an http(s) URL");
	return url.href;
}

export function devConfig(
	platform: Platform,
	url: string,
	base: { identifier: string; mainBinaryName?: string; productName: string },
	profile: Profile = "dev",
) {
	if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(profile)) {
		throw new Error(`Profile "${profile}" must be lowercase alphanumeric segments separated by hyphens`);
	}
	const binaryName = (base.mainBinaryName ?? base.productName)
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-|-$/g, "");
	const label = profile.charAt(0).toUpperCase() + profile.slice(1);
	return {
		...(platform === "android"
			? { app: { androidTauriProtocolHostname: `${base.identifier}.${profile}` } }
			: {}),
		build: { beforeBuildCommand: "", frontendDist: url },
		// Android derives the Kotlin package and JNI symbols from the identifier: Gradle suffixes it instead.
		...(platform === "android" ? {} : { identifier: `${base.identifier}.${profile}` }),
		// Desktop installers otherwise share the Cargo binary name and collide on /usr/bin and icons.
		...(platform === "desktop" || platform === "windows"
			? { mainBinaryName: `${binaryName}-${profile}` }
			: {}),
		productName: `${base.productName} ${label}`,
	};
}

export function suffixDebugApplicationId(gradle: string, profile: Profile = "dev"): string {
	const marker = 'getByName("debug") {';
	if (!gradle.includes(marker)) throw new Error("Unknown Android Gradle layout: no debug build type");
	return gradle.replace(marker, `${marker}\n            applicationIdSuffix = ".${profile}"`);
}

export function buildCommands(platform: Platform, config: object, extra: string[]): string[][] {
	const options = ["--debug", "--config", JSON.stringify(config), ...extra];
	switch (platform) {
		case "android":
			return [["android", "build", "--apk", "--split-per-abi", ...options]];
		case "ios":
			return [["ios", "build", "--export-method", "debugging", ...options]];
		case "windows":
			return [
				[
					"build",
					"--runner",
					"cargo-xwin",
					"--target",
					"x86_64-pc-windows-msvc",
					"--bundles",
					"nsis",
					...options,
				],
			];
		default:
			return [["build", ...options]];
	}
}

/** Runs `task` with temporary file contents, restoring (or removing) every touched file afterwards. */
export async function withFiles<T>(changes: Map<string, string | undefined>, task: () => Promise<T>) {
	const originals = [...changes.keys()].map(
		path => [path, existsSync(path) ? readFileSync(path) : undefined] as const,
	);
	try {
		for (const [path, content] of changes) {
			if (content === undefined) continue;
			mkdirSync(dirname(path), { recursive: true });
			writeFileSync(path, content);
		}
		return await task();
	} finally {
		for (const [path, content] of originals) {
			if (content === undefined) rmSync(path, { force: true });
			else writeFileSync(path, content);
		}
	}
}

/** Files of the generated Android project that the dev build changes. */
function androidChanges(native: string, name: string, profile: Profile) {
	const app = join(native, "gen/android/app");
	const gradle = join(app, "build.gradle.kts");
	const strings = ["app_name", "main_activity_title"]
		.map(key => `    <string name="${key}">${name}</string>`)
		.join("\n");
	return new Map<string, string | undefined>([
		[gradle, suffixDebugApplicationId(readFileSync(gradle, "utf8"), profile)],
		[join(app, "src/debug/res/values/strings.xml"), `<resources>\n${strings}\n</resources>\n`],
	]);
}

if (import.meta.main) {
	const [platform, ...extra] = process.argv.slice(2);
	if (!platforms.includes(platform as Platform)) {
		console.error(
			`Usage: bun run tauri:devserver <${platforms.join("|")}> [--profile <name>] [tauri build options]`,
		);
		process.exit(2);
	}
	const target = platform as Platform;
	let profile = "dev";
	const tauriExtra: string[] = [];
	for (let i = 0; i < extra.length; i++) {
		if (extra[i] === "--profile") {
			const next = extra[++i];
			if (next === undefined) {
				console.error("--profile requires a value");
				process.exit(2);
			}
			profile = next;
		} else {
			tauriExtra.push(extra[i]);
		}
	}
	const frontend = resolve(import.meta.dir, "../frontend");
	const native = join(frontend, "src-tauri");
	const base = JSON.parse(readFileSync(join(native, "tauri.conf.json"), "utf8"));
	const config = devConfig(target, devServerUrl(process.env), base, profile);

	// The terminal signals the whole process group: the child stops and this process still restores the files.
	for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => {});
	const tauri = async (args: string[]) => {
		const child = Bun.spawn(["bun", "run", "tauri", ...args], {
			cwd: frontend,
			stdio: ["inherit", "inherit", "inherit"],
		});
		return child.exited;
	};

	if (target === "ios" && !existsSync(join(native, "gen/apple"))) {
		const status = await tauri(["ios", "init"]);
		if (status !== 0) process.exit(status);
	}
	const changes = target === "android" ? androidChanges(native, config.productName, profile) : new Map();
	const status = await withFiles(changes, async () => {
		for (const command of buildCommands(target, config, tauriExtra)) {
			const code = await tauri(command);
			if (code !== 0) return code;
		}
		return 0;
	});
	process.exit(status);
}
