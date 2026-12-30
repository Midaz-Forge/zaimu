import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("a watched process restarts when a source the plugin loaded changes", async () => {
	const directory = mkdtempSync(join(tmpdir(), "watch-reload-"));
	const root = join(directory, "backend");
	mkdirSync(join(root, "src"), { recursive: true });
	const dependency = join(root, "src", "dependency.ts");
	const exported = join(directory, "packages", "sql", "out", "prisma");
	mkdirSync(exported, { recursive: true });
	const contract = join(exported, "contract.json");
	writeFileSync(contract, '{"revision":1}');
	writeFileSync(dependency, "export const version = 1;\n");
	writeFileSync(
		join(root, "src", "main.ts"),
		'import contract from "../../packages/sql/out/prisma/contract.json";\nimport { version } from "./dependency";\nconsole.log(`version=${version}`);\nconsole.log(`revision=${contract.revision}`);\nsetInterval(() => {}, 1000);\n// A worker thread runs the same preload in the same process.\nconst worker = new Worker(new URL("./worker.ts", import.meta.url).href, { preload: [new URL("../../preload.ts", import.meta.url).pathname] });\nworker.addEventListener("close", console.log);\n',
	);
	writeFileSync(join(root, "src", "worker.ts"), "export {};\n");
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
		{ stderr: "pipe", stdout: "pipe" },
	);
	try {
		let output = "";
		const until = (stream: ReadableStream<Uint8Array>, onText: (text: string) => void) => {
			const reader = stream.getReader();
			let seen = "";
			return async (text: string) => {
				while (!seen.includes(text)) {
					const { done, value } = await reader.read();
					if (done) throw new Error(`process ended before printing ${text}`);
					const chunk = new TextDecoder().decode(value);
					seen += chunk;
					onText(chunk);
				}
			};
		};
		const printed = until(child.stdout, text => {
			output += text;
		});
		const failed = until(child.stderr, () => {});
		await printed("version=1");
		await printed("Worker terminated normally");
		// Loading the worker is not a source change: the process must not restart.
		await Bun.sleep(1000);
		writeFileSync(join(root, "src", "notes.md"), "");
		writeFileSync(dependency, "export const version = 2;\n");
		await printed("version=2");
		expect(output.split("version=1")).toHaveLength(2);
		// The restarted process must keep watching.
		writeFileSync(dependency, "export const version = 3;\n");
		await printed("version=3");
		// Exported JSON reloads too: it is not a source the plugin loads, nor one Bun picks up by itself.
		writeFileSync(contract, '{"revision":2}');
		await printed("revision=2");
		// A commit writes its files one by one: an import may name a file that only arrives later.
		writeFileSync(dependency, 'import { late } from "./late";\nexport const version = `4-${late}`;\n');
		await failed("Cannot find module './late'");
		writeFileSync(join(root, "src", "late.ts"), 'export const late = "recovered";\n');
		await printed("version=4-recovered");
	} finally {
		child.kill();
		rmSync(directory, { force: true, recursive: true });
	}
}, 15_000);
