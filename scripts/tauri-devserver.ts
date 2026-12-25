#!/usr/bin/env bun
/**
 * Builds a debug Zaimu app whose WebView loads the running Vite dev server instead of embedded assets
 * (docs/development/dev-stack.md). It installs beside the production app as "Zaimu Dev".
 *
 * Usage: `bun run tauri:devserver <desktop|windows|android|ios> [tauri build options]`
 *   desktop  installers for the host OS (Linux or macOS; Windows when run on Windows)
 *   windows  Windows installer cross-compiled with cargo-xwin and NSIS
 *   android  one debug APK per architecture, built in parallel into `frontend/src-tauri/out/android-dev/`;
 *            `--target <aarch64|armv7|i686|x86_64>...` limits the architectures
 *   ios      debug IPA (macOS with Xcode)
 *
 * The URL is `TAURI_DEVSERVER_URL`, else `VITE_PUBLIC_WEB_URL`, injected by `sops-run` from `frontend/local.enc.env`.
 */
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { basename, join, resolve } from "node:path";

export const platforms = ["desktop", "windows", "android", "ios"] as const;
export type Platform = (typeof platforms)[number];

/** Tauri target names and the Gradle flavor (and APK name) each one produces. */
export const androidAbis = { aarch64: "arm64", armv7: "arm", i686: "x86", x86_64: "x86_64" } as const;
export type AndroidTarget = keyof typeof androidAbis;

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
	base: { identifier: string; productName: string },
) {
	return {
		build: { beforeBuildCommand: "", frontendDist: url },
		// Android derives the Kotlin package and JNI symbols from the identifier: Gradle suffixes it instead.
		...(platform === "android" ? {} : { identifier: `${base.identifier}.dev` }),
		productName: `${base.productName} Dev`,
	};
}

export function suffixDebugApplicationId(gradle: string): string {
	const marker = 'getByName("debug") {';
	if (!gradle.includes(marker)) throw new Error("Unknown Android Gradle layout: no debug build type");
	return gradle.replace(marker, `${marker}\n            applicationIdSuffix = ".dev"`);
}

export function buildCommands(platform: Platform, config: object, extra: string[]): string[][] {
	const options = ["--debug", "--config", JSON.stringify(config), ...extra];
	switch (platform) {
		case "android":
			return [["android", "build", "--apk", ...options]];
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

/** Splits `--target`/`-t` out of the extra options; no target means every architecture. */
export function androidTargets(extra: string[]): { targets: AndroidTarget[]; rest: string[] } {
	const targets = new Set<AndroidTarget>();
	const rest: string[] = [];
	let reading = false;
	for (const argument of extra) {
		if (argument === "--target" || argument === "-t") reading = true;
		else if (reading && !argument.startsWith("-")) {
			if (!(argument in androidAbis)) throw new Error(`Unknown Android target: ${argument}`);
			targets.add(argument as AndroidTarget);
		} else {
			reading = false;
			rest.push(argument);
		}
	}
	const all = Object.keys(androidAbis) as AndroidTarget[];
	return { rest, targets: targets.size ? [...targets] : all };
}

const generated = new Set([".cxx", ".gradle", ".tauri", "build", "jniLibs", "out", "target"]);

/**
 * Copies the native project into `workspace`, so that parallel builds share no Cargo, Gradle or generated files and the
 * checked-in Android project is never touched. Timestamps are kept, so unchanged sources are not recompiled.
 */
export function prepareWorkspace(native: string, workspace: string, name: string) {
	const copy = join(workspace, "src-tauri");
	rmSync(copy, { force: true, recursive: true });
	cpSync(native, copy, {
		filter: source => source === native || !generated.has(basename(source)),
		preserveTimestamps: true,
		recursive: true,
	});
	mkdirSync(join(workspace, "tmp"), { recursive: true });
	// Gradle runs `bun tauri` from the copy: without its own manifest it would build the original project.
	writeFileSync(join(workspace, "package.json"), '{ "private": true, "scripts": { "tauri": "tauri" } }\n');

	const android = join(copy, "gen/android");
	const gradle = join(android, "app/build.gradle.kts");
	writeFileSync(gradle, suffixDebugApplicationId(readFileSync(gradle, "utf8")));
	const values = join(android, "app/src/debug/res/values");
	const strings = ["app_name", "main_activity_title"]
		.map(key => `    <string name="${key}">${name}</string>`)
		.join("\n");
	mkdirSync(values, { recursive: true });
	writeFileSync(join(values, "strings.xml"), `<resources>\n${strings}\n</resources>\n`);
	// Library modules live in the shared Cargo registry: without this every build writes into the same directory.
	const project = join(android, "build.gradle.kts");
	writeFileSync(
		project,
		`${readFileSync(project, "utf8")}
subprojects {
    if (name != "app") layout.buildDirectory.set(rootProject.layout.projectDirectory.dir("build/modules/$name"))
}
`,
	);
}

async function printPrefixed(stream: ReadableStream<Uint8Array>, prefix: string) {
	const decoder = new TextDecoder();
	let pending = "";
	for await (const chunk of stream) {
		const lines = (pending + decoder.decode(chunk, { stream: true })).split("\n");
		pending = lines.pop() ?? "";
		for (const line of lines) console.log(`${prefix} ${line}`);
	}
	if (pending) console.log(`${prefix} ${pending}`);
}

async function buildAndroid(frontend: string, config: { productName: string }, extra: string[]) {
	const { targets, rest } = androidTargets(extra);
	const native = join(frontend, "src-tauri");
	const output = join(native, "out/android-dev");
	mkdirSync(output, { recursive: true });
	const jobs = String(Math.max(1, Math.floor(availableParallelism() / targets.length)));

	const build = async (target: AndroidTarget) => {
		const abi = androidAbis[target];
		const workspace = join(frontend, ".devserver", abi);
		prepareWorkspace(native, workspace, config.productName);
		const [command] = buildCommands("android", config, ["--split-per-abi", "--target", target, ...rest]);
		const child = Bun.spawn(["bun", "run", "tauri", ...command!], {
			cwd: workspace,
			env: {
				CARGO_BUILD_JOBS: jobs,
				...process.env,
				CARGO_TARGET_DIR: join(workspace, "target"),
				// Tauri hands the build options to Gradle through a temporary file named after the app only.
				TMPDIR: join(workspace, "tmp"),
			},
			stdio: ["ignore", "pipe", "pipe"],
		});
		const prefix = `[${abi}]`;
		await Promise.all([printPrefixed(child.stdout, prefix), printPrefixed(child.stderr, prefix)]);
		if ((await child.exited) !== 0) return false;
		const apk = join(
			workspace,
			`src-tauri/gen/android/app/build/outputs/apk/${abi}/debug/app-${abi}-debug.apk`,
		);
		copyFileSync(apk, join(output, `zaimu-dev-${abi}.apk`));
		return true;
	};

	const results = await Promise.all(targets.map(build));
	const failed: AndroidTarget[] = [];
	// Plugin build scripts write into the shared Cargo registry and may collide: retry those alone.
	for (const target of targets.filter((_, index) => !results[index])) {
		if (!(await build(target))) failed.push(target);
	}
	if (failed.length) console.error(`Failed: ${failed.join(", ")}`);
	console.log(`APKs in ${output}`);
	return failed.length ? 1 : 0;
}

if (import.meta.main) {
	const [platform, ...extra] = process.argv.slice(2);
	if (!platforms.includes(platform as Platform)) {
		console.error(`Usage: bun run tauri:devserver <${platforms.join("|")}> [tauri build options]`);
		process.exit(2);
	}
	const target = platform as Platform;
	const frontend = resolve(import.meta.dir, "../frontend");
	const native = join(frontend, "src-tauri");
	const base = JSON.parse(readFileSync(join(native, "tauri.conf.json"), "utf8"));
	const config = devConfig(target, devServerUrl(process.env), base);

	if (target === "android") process.exit(await buildAndroid(frontend, config, extra));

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
	for (const command of buildCommands(target, config, extra)) {
		const code = await tauri(command);
		if (code !== 0) process.exit(code);
	}
}
