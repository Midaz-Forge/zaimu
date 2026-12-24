import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("a watched process restarts when a source the plugin loaded changes", async () => {
	const directory = mkdtempSync(join(tmpdir(), "watch-reload-"));
	const root = join(directory, "backend");
	mkdirSync(join(root, "src"), { recursive: true });
	const dependency = join(root, "src", "dependency.ts");
	writeFileSync(dependency, "export const version = 1;\n");
	writeFileSync(
		join(root, "src", "main.ts"),
		'import { version } from "./dependency";\nconsole.log(`version=${version}`);\nsetInterval(() => {}, 1000);\n',
	);
	writeFileSync(
		join(directory, "preload.ts"),
		`import { plugin } from "bun";\nimport { instrumentationPlugin } from ${JSON.stringify(join(import.meta.dir, "plugin.ts"))};\nplugin(instrumentationPlugin(${JSON.stringify(root)}, true));\n`,
	);
	const child = Bun.spawn(
		[
			process.execPath,
			"--preload",
			join(directory, "preload.ts"),
			"--watch",
			join(root, "src", "main.ts"),
		],
		{ stdout: "pipe" },
	);
	try {
		let output = "";
		const reader = child.stdout.getReader();
		const printed = async (text: string) => {
			while (!output.includes(text)) {
				const { done, value } = await reader.read();
				if (done) throw new Error(`process ended before printing ${text}`);
				output += new TextDecoder().decode(value);
			}
		};
		await printed("version=1");
		writeFileSync(dependency, "export const version = 2;\n");
		await printed("version=2");
		// The restarted process must keep watching.
		writeFileSync(dependency, "export const version = 3;\n");
		await printed("version=3");
		expect(output).toContain("version=3");
	} finally {
		child.kill();
		rmSync(directory, { force: true, recursive: true });
	}
}, 15_000);
