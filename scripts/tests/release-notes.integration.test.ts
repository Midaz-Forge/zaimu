import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const script = resolve(import.meta.dir, "../../.github/scripts/release-notes.py");

async function runAsync(command: string[], cwd: string, env?: Record<string, string>) {
	const child = Bun.spawn(command, {
		cwd,
		env: { ...process.env, ...env },
		stderr: "pipe",
		stdout: "pipe",
	});
	const [stdout, stderr, code] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	return { code, stderr, stdout };
}

function run(command: string[], cwd: string, env?: Record<string, string>) {
	const result = Bun.spawnSync(command, {
		cwd,
		env: { ...process.env, ...env },
		stderr: "pipe",
		stdout: "pipe",
	});
	return {
		code: result.exitCode,
		stderr: result.stderr.toString(),
		stdout: result.stdout.toString(),
	};
}

function createRepo() {
	const dir = mkdtempSync(join(tmpdir(), "zaimu-release-notes-"));
	const git = (...args: string[]) => {
		const res = run(["git", ...args], dir, {
			GIT_AUTHOR_EMAIL: "test@example.com",
			GIT_AUTHOR_NAME: "Test",
			GIT_COMMITTER_EMAIL: "test@example.com",
			GIT_COMMITTER_NAME: "Test",
		});
		if (res.code !== 0) throw new Error(`git ${args.join(" ")} failed: ${res.stderr}`);
		return res.stdout.trim();
	};
	git("init");
	writeFileSync(join(dir, "a.txt"), "1\n");
	git("add", "a.txt");
	git("commit", "-m", "feat: initial release");
	git("tag", "v1.0.0");

	writeFileSync(join(dir, "a.txt"), "2\n");
	git("add", "a.txt");
	git("commit", "-m", "feat(frontend): add budget chart");
	git("tag", "r2");

	writeFileSync(join(dir, "b.txt"), "3\n");
	git("add", "b.txt");
	git("commit", "-m", "fix(backend): handle empty category");

	const head = git("rev-parse", "HEAD");
	return { dir, head };
}

describe("release-notes.py", () => {
	test("generates nightly notes from commits since the previous r<rev> tag", async () => {
		const { dir, head } = createRepo();
		const requests: {
			auth: string | null;
			body: Record<string, unknown>;
			path: string;
			userAgent: string | null;
		}[] = [];
		const server = Bun.serve({
			fetch: async req => {
				requests.push({
					auth: req.headers.get("authorization"),
					body: (await req.json()) as Record<string, unknown>,
					path: new URL(req.url).pathname,
					userAgent: req.headers.get("user-agent"),
				});
				return Response.json({
					content: [{ text: "### Fixes\n- Handle empty category in backend.", type: "text" }],
				});
			},
			port: 0,
		});

		try {
			const out = join(dir, "out/notes.md");
			const res = await runAsync(["python3", script], dir, {
				AI_MODEL: "claude-test",
				CHANNEL: "nightly",
				OMNIROUTE_API_KEY: "test-key",
				OMNIROUTE_URL: `http://127.0.0.1:${server.port}`,
				OUTPUT_FILE: out,
				SOURCE_SHA: head,
				VERSION: "0.0.0-nightly.42",
			});
			expect(res.code).toBe(0);
			expect(readFileSync(out, "utf-8")).toBe("### Fixes\n- Handle empty category in backend.\n");
			expect(requests).toHaveLength(1);
			expect(requests[0]?.path).toBe("/v1/messages");
			expect(requests[0]?.auth).toBe("Bearer test-key");
			expect(requests[0]?.userAgent).toBe("zaimu-release-notes/1.0");
			const prompt = String(
				((requests[0]?.body.messages as { content: string }[] | undefined) ?? [])[0]?.content,
			);
			expect(prompt).toContain("since `r2`");
			expect(prompt).toContain("fix(backend): handle empty category");
			expect(prompt).not.toContain("feat(frontend): add budget chart");
		} finally {
			server.stop(true);
			rmSync(dir, { force: true, recursive: true });
		}
	});

	test("generates stable notes from commits since the previous version tag", async () => {
		const { dir, head } = createRepo();
		const requests: { body: Record<string, unknown> }[] = [];
		const server = Bun.serve({
			fetch: async req => {
				requests.push({ body: (await req.json()) as Record<string, unknown> });
				return Response.json({
					content: [
						{
							text: "### Features\n- Add budget chart.\n\n### Fixes\n- Handle empty category.",
							type: "text",
						},
					],
				});
			},
			port: 0,
		});

		try {
			const out = join(dir, "out/stable.md");
			const res = await runAsync(["python3", script], dir, {
				AI_MODEL: "claude-test",
				CHANNEL: "stable",
				OMNIROUTE_API_KEY: "test-key",
				OMNIROUTE_URL: `http://127.0.0.1:${server.port}`,
				OUTPUT_FILE: out,
				SOURCE_SHA: head,
				VERSION: "1.1.0",
			});
			expect(res.code).toBe(0);
			expect(readFileSync(out, "utf-8")).toContain("Add budget chart.");
			const prompt = String(
				((requests[0]?.body.messages as { content: string }[] | undefined) ?? [])[0]?.content,
			);
			expect(prompt).toContain("since `v1.0.0`");
			expect(prompt).toContain("feat(frontend): add budget chart");
			expect(prompt).toContain("fix(backend): handle empty category");
		} finally {
			server.stop(true);
			rmSync(dir, { force: true, recursive: true });
		}
	});

	test("falls back gracefully without failing when the gateway errors", async () => {
		const { dir, head } = createRepo();
		const server = Bun.serve({
			fetch: () => new Response("gateway down", { status: 503 }),
			port: 0,
		});

		try {
			const out = join(dir, "out/missing.md");
			const res = await runAsync(["python3", script], dir, {
				AI_MODEL: "claude-test",
				CHANNEL: "nightly",
				OMNIROUTE_API_KEY: "test-key",
				OMNIROUTE_URL: `http://127.0.0.1:${server.port}`,
				OUTPUT_FILE: out,
				SOURCE_SHA: head,
				VERSION: "0.0.0-nightly.42",
			});
			expect(res.code).toBe(0);
			expect(res.stdout).toContain("::warning::Failed to generate AI release notes");
			expect(res.stdout).toContain("gateway down");
			expect(() => readFileSync(out)).toThrow();
		} finally {
			server.stop(true);
			rmSync(dir, { force: true, recursive: true });
		}
	});

	test.each([
		["an error", "503 Service Unavailable"],
		["a successful", "200 OK"],
	])("falls back gracefully when the connection breaks inside %s response", async (_, status) => {
		const { dir, head } = createRepo();
		const server = Bun.listen({
			hostname: "127.0.0.1",
			port: 0,
			socket: {
				data(socket) {
					socket.end(`HTTP/1.1 ${status}\r\nContent-Length: 100\r\n\r\ngateway`);
				},
			},
		});

		try {
			const res = await runAsync(["python3", script], dir, {
				AI_MODEL: "claude-test",
				CHANNEL: "nightly",
				OMNIROUTE_API_KEY: "test-key",
				OMNIROUTE_URL: `http://127.0.0.1:${server.port}`,
				OUTPUT_FILE: join(dir, "out/missing.md"),
				SOURCE_SHA: head,
				VERSION: "0.0.0-42",
			});
			expect(res.stderr).toBe("");
			expect(res.code).toBe(0);
			expect(res.stdout).toContain("::warning::Failed to generate AI release notes");
		} finally {
			server.stop(true);
			rmSync(dir, { force: true, recursive: true });
		}
	});
});
