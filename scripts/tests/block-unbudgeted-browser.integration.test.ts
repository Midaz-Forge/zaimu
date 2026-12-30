import { expect, test } from "bun:test";
import { join, resolve } from "node:path";
import { opensBrowser } from "../agent-hooks/block-unbudgeted-browser";

const root = resolve(import.meta.dir, "../..");

test("browsers opened outside the budget are refused, however they are called", () => {
	for (const command of [
		"playwright test",
		"cd frontend && bunx --no-install playwright test home",
		"CI=1 npx playwright test -g x",
		"timeout 60 ./node_modules/.bin/playwright test",
		"bun x playwright screenshot http://localhost out.png",
		"google-chrome-stable --headless --screenshot http://localhost",
	])
		expect({ blocked: opensBrowser(command), command }).toEqual({ blocked: true, command });
});

test("the budget, what opens no browser and plain text are allowed", () => {
	for (const command of [
		"bun run browser -- bunx --no-install playwright test",
		"bun ../scripts/browser-budget.ts bunx playwright test home",
		"bun -F frontend test:browser toasts.spec.ts",
		"bunx playwright install chromium",
		"bunx playwright test --list",
		"rg 'playwright test' docs",
		'git commit -m "docs: use the budget; playwright test is refused"',
		"cat > a.md <<'EOF'\nplaywright test\nEOF",
		"which chromium",
	])
		expect({ blocked: opensBrowser(command), command }).toEqual({ blocked: false, command });
});

test("both agents run the hook, which answers with the command to use", async () => {
	for (const file of [".claude/settings.json", ".codex/hooks.json"]) {
		const { hooks } = await Bun.file(join(root, file)).json();
		const entry = hooks.PreToolUse.find(({ matcher }: { matcher: string }) => /\bBash\b/.test(matcher));
		expect(entry.hooks[0].command).toContain("scripts/agent-hooks/block-unbudgeted-browser.ts");
	}
	for (const [command, code] of [
		["bunx playwright test", 2],
		[["bash", "-lc", "bunx playwright test"], 2],
		["ls", 0],
	] as const) {
		const { exitCode, stderr } = Bun.spawnSync(
			[process.execPath, "scripts/agent-hooks/block-unbudgeted-browser.ts"],
			{ cwd: root, stdin: Buffer.from(JSON.stringify({ tool_input: { command } })) },
		);
		expect(exitCode).toBe(code);
		expect(stderr.toString().includes("bun run browser")).toBe(code === 2);
	}
});
