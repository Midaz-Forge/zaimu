import { registerTransformedSource } from "./source-maps";
export { composeBuildMaps } from "./source-maps";
import { existsSync, watch, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type BunPlugin, Glob } from "bun";
import { transform } from "./transform";
/**
 * `bun --watch` never sees a file that a plugin's `onLoad` delivered, so with the instrumentation on no source
 * change would restart the process. This watches the sources and rewrites a module that Bun does watch.
 *
 * The exported JSON of each package (the database contract) is watched too: it is written after the sources
 * that need it, so a process restarted by those would otherwise keep the previous contract.
 */
function restartOnSourceChange(root: string) {
	const repository = dirname(root);
	const signal = join(tmpdir(), `source-change-${process.pid}.cjs`);
	writeFileSync(signal, "");
	import.meta.require(signal);
	const scan = (pattern: string) =>
		new Glob(pattern).scanSync({ absolute: true, cwd: repository, onlyFiles: false });
	// The wait lets a save of several files settle and must block: after a module fails to load, Bun still delivers
	// file events but runs no timers, so a `setTimeout` here would leave the process dead until restarted by hand.
	const restart = () => {
		Bun.sleepSync(100);
		writeFileSync(signal, `// ${Date.now()}\n`);
	};
	const watchFiles = (directories: string[], isSource: (file: string) => boolean) => {
		for (const directory of directories)
			if (existsSync(directory))
				watch(directory, { recursive: true }, (_event, file) => {
					if (file && isSource(file)) restart();
				}).unref();
	};
	watchFiles(
		[join(root, "src"), join(repository, "shared"), ...scan("packages/*/src")],
		file => file.endsWith(".ts") && !/\.(test|spec)\.ts$/.test(file),
	);
	watchFiles([...scan("packages/*/out")], file => file.endsWith(".json"));
}
export const instrumentationPlugin = (root: string, runtime = false): BunPlugin => ({
	name: "application-observability",
	setup(build) {
		// Worker threads run the preload too and share the PID: rewriting the signal there would restart the process forever.
		if (runtime && Bun.isMainThread && process.execArgv.includes("--watch")) restartOnSourceChange(root);
		build.onLoad({ filter: /\.ts$/ }, async ({ path }) => {
			const normalized = path.replaceAll("\\", "/");
			if (
				!normalized.startsWith(`${root}/src/`) ||
				normalized.endsWith("/shared/infra/elysia/global.ts") ||
				/\/(scripts|generated|tests|observability)\/|\.(test|spec)\.ts$/.test(normalized)
			)
				return { contents: await Bun.file(path).text(), loader: "ts" };
			const contents = transform(await Bun.file(path).text(), path, root);
			registerTransformedSource(path, contents, runtime);
			return { contents, loader: "js" };
		});
	},
});
