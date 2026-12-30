/** The failures of a CI run: what scripts/ci-failures.ts reports and scripts/fix-ci.ts reproduces. */

export interface Job {
	conclusion: string | null;
	html_url: string;
	id: number;
	name: string;
	steps?: {
		completed_at: string | null;
		conclusion: string | null;
		name: string;
		started_at: string | null;
	}[];
}

export interface Failure {
	/** Commands that repeat the check locally; empty when the job failed before reaching it (setup, network, runner). */
	commands: string[][];
	excerpt: string;
	job: string;
	step: string;
	url: string;
}

/** Jobs that only repeat the result of others. */
const VERDICTS = /(^|\/ )(Passed|Report failures)$/;
const MAX_LINES = 300;
const MAX_CHARACTERS = 30_000;
const FAILURE_LINE = /\(fail\)|\berror\b|✘|\bFAILED\b|panicked at|##\[error\]/i;

export const failedJobs = (jobs: Job[]) =>
	jobs.filter(({ conclusion, name }) => conclusion === "failure" && !VERDICTS.test(name));

export const failedStep = ({ steps }: Job) => steps?.find(({ conclusion }) => conclusion === "failure");

const turbo = (task: string, name: string) => ["bunx", "turbo", "run", task, `--filter=${name}`];

/** Shards are repeated as the whole suite: which files a shard gets depends on timings that change. */
export function commandsOf(job: string, step: string): string[][] {
	if (step === "Generate sources")
		return [["bunx", "turbo", "run", "export", "generate", "--filter=frontend..."]];
	if (step === "Run the browser scenarios") return [["bun", "run", "test:browser", "--", "--all"]];
	if (step === "Run the performance budgets") return [["bun", "run", "test:performance"]];
	const name = job.split(" / ").at(-1)!;
	const [, target, detail] = /^(\S+) \((.+)\)$/.exec(name) ?? [];
	if (!target || !detail) return [];
	if (step === "Check shared runner types and failure regressions")
		return [
			["bun", "check", "--project", "scripts/tsconfig.json"],
			["bun", "run", "test:runner"],
		];
	if (step === "Run tests") {
		if (target === "site-update")
			return [
				[
					...["cargo", "test", "--locked", "--manifest-path"],
					"frontend/src-tauri/plugins/site-update/core/Cargo.toml",
				],
			];
		const category = /^(unit|integration|e2e) tests/.exec(detail)?.[1];
		return category ? [turbo(`test:${category}`, target)] : [];
	}
	if (step === "Check types") return [turbo("check-types", target)];
	if (step === "Build") return [turbo("build", target)];
	// The worker image is the backend with another entry point.
	if (step === "Build and publish")
		return [turbo("build", target.startsWith("frontend") ? "frontend" : "backend")];
	return [];
}

/** The lines of one step, without timestamps and colors. The API returns the log of the whole job. */
export function stepLines(log: string, step: ReturnType<typeof failedStep>) {
	const from = step?.started_at ? Date.parse(step.started_at) : 0;
	// Step times have no fraction of a second.
	const to = step?.completed_at ? Date.parse(step.completed_at) + 1000 : Number.POSITIVE_INFINITY;
	const lines: string[] = [];
	let inside = !step;
	for (const line of Bun.stripANSI(log).split(/\r?\n/)) {
		const [, time, text] = /^\uFEFF?(\d{4}-\d\d-\d\dT[\d:.]+Z) ?(.*)$/.exec(line) ?? [];
		if (time) {
			const at = Date.parse(time);
			inside = at >= from && at < to;
		}
		if (inside) lines.push(text ?? line);
	}
	return lines;
}

/** The lines around each failure and the end of the log. */
export function excerpt(lines: string[]) {
	const kept = new Set<number>();
	const keep = (from: number, to: number) => {
		for (let index = Math.max(0, from); index < Math.min(lines.length, to); index++) kept.add(index);
	};
	keep(lines.length - 40, lines.length);
	// From the end, so the limit drops the oldest ones.
	for (let index = lines.length - 1; index >= 0 && kept.size < MAX_LINES; index--)
		if (FAILURE_LINE.test(lines[index]!)) keep(index - 20, index + 6);
	let previous = -1;
	const parts: string[] = [];
	for (const index of [...kept].sort((a, b) => a - b).slice(-MAX_LINES)) {
		if (index !== previous + 1) parts.push("[...]");
		parts.push(lines[index]!);
		previous = index;
	}
	return parts.join("\n").trim().slice(-MAX_CHARACTERS);
}

/** A fence longer than any run of backticks inside it. */
export function fenced(text: string) {
	const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map(({ length }) => length));
	const fence = "`".repeat(longest + 1);
	return `${fence}text\n${text}\n${fence}`;
}

const shell = (commands: string[][]) => commands.map(command => `\`${command.join(" ")}\``).join(", ");

export function report(failures: Failure[]) {
	const sections = failures.map(
		({ commands, excerpt, job, step, url }) => `## [${job}](${url})

Failed step: ${step}. ${commands.length ? `Repeat with ${shell(commands)}.` : "Failed before the check itself ran (setup, network or runner), so the code is probably not the cause."}

${fenced(excerpt)}
`,
	);
	return `# CI failures (${failures.length})\n\n${sections.join("\n")}`;
}

/** Each command once, in the order of the failures. */
export const uniqueCommands = (failures: Failure[]) => [
	...new Map(
		failures.flatMap(({ commands }) => commands).map(command => [command.join(" "), command]),
	).values(),
];
