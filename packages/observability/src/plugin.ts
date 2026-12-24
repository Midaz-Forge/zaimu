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
 */
function restartOnSourceChange(root: string) {
	const repository = dirname(root);
	const signal = join(tmpdir(), `source-change-${process.pid}.cjs`);
	writeFileSync(signal, "");
	import.meta.require(signal);
	const packages = new Glob("packages/*/src").scanSync({
		absolute: true,
		cwd: repository,
		onlyFiles: false,
	});
	for (const directory of [join(root, "src"), join(repository, "shared"), ...packages])
		if (existsSync(directory))
			watch(directory, { recursive: true }, (_event, file) => {
				if (file?.endsWith(".ts") && !/\.(test|spec)\.ts$/.test(file))
					writeFileSync(signal, `// ${Date.now()}\n`);
			}).unref();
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
