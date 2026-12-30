/**
 * PreToolUse hook shared by Claude Code (`.claude/settings.json`) and Codex (`.codex/hooks.json`).
 * Refuses shell commands that open a browser outside the budget of the machine (scripts/browser-budget.ts), by exiting 2 with
 * the reason on stderr. It is a reminder, not a sandbox: it does not see what a script launches by itself.
 */
import { launchesNoBrowser } from "../browser-budget";

/** What may come before the program itself. */
const LAUNCHERS = new Set([
	"bun",
	"bunx",
	"command",
	"exec",
	"nice",
	"npm",
	"npx",
	"pnpm",
	"run",
	"sudo",
	"time",
	"x",
	"yarn",
]);
const LAUNCHER_WORD = /^(?:-.*|\d+[smh]?|\w+=.*|timeout|dlx|run|x)$/;
const BROWSER =
	/^(?:chrome|chrome-headless-shell|chromium|chromium-browser|google-chrome|google-chrome-stable)$/;
const OPENS = new Set(["codegen", "cr", "open", "pdf", "screenshot", "test"]);

/** The simple commands of a shell line, without what is only text: quotes and here-documents. */
function simpleCommands(command: string) {
	return command
		.replaceAll(/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n\s*\2(?=\n|$)/g, "$3")
		.replaceAll(/'[^']*'|"(?:\\.|[^"\\])*"/g, quoted => quoted.replaceAll(/[^\w./-]/g, "_"))
		.split(/&&|\|\||[;|&\n()]/)
		.map(part => part.trim().split(/\s+/).filter(Boolean));
}

export function opensBrowser(command: string) {
	return simpleCommands(command).some(words => {
		const start = words.findIndex(word => !LAUNCHERS.has(word) && !LAUNCHER_WORD.test(word));
		if (start === -1) return false;
		const [program = "", ...args] = words.slice(start);
		const name = program
			.replaceAll(/^["']|["']$/g, "")
			.split("/")
			.at(-1)!;
		if (BROWSER.test(name)) return !args.includes("--version");
		return (
			name === "playwright" && OPENS.has(args[0] ?? "") && !launchesNoBrowser(["playwright", ...args])
		);
	});
}

if (import.meta.main) {
	let command: unknown;
	try {
		command = JSON.parse((await Bun.stdin.text()) || "{}").tool_input?.command;
	} catch {
		// Malformed input must never block the agent.
	}
	// Codex may send the command as a list: `["bash", "-lc", "..."]`.
	const text = Array.isArray(command) ? command.at(-1) : command;
	if (typeof text === "string" && opensBrowser(text)) {
		console.error(
			"Blocked: browsers run inside the budget of the machine. Use `bun -F frontend test:browser <spec name>`, or `bun run browser -- <command>` for anything else (docs/development/browser.md).",
		);
		process.exit(2);
	}
}
