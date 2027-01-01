import { expect, test } from "bun:test";
import {
	commandsOf,
	excerpt,
	failedJobs,
	failedStep,
	fenced,
	report,
	stepLines,
	uniqueCommands,
} from "./ci-failures";

const job = (name: string, conclusion: string | null) => ({ conclusion, html_url: "", id: 1, name });

test("only the jobs that failed by themselves are reported", () => {
	const jobs = [
		job("CI / Tests / backend (e2e tests)", "failure"),
		job("CI / Tests / sql (e2e tests)", "success"),
		job("Build images / backend (image)", "cancelled"),
		job("CI / Passed", "failure"),
		job("Failures / Report failures", null),
	];
	expect(failedJobs(jobs).map(({ name }) => name)).toEqual(["CI / Tests / backend (e2e tests)"]);
});

test("each check has the command that repeats it, and setup failures have none", () => {
	const turbo = (task: string, name: string) => [["bunx", "turbo", "run", task, `--filter=${name}`]];
	expect(commandsOf("CI / Tests / backend (integration tests 2/3)", "Run tests")).toEqual(
		turbo("test:integration", "backend"),
	);
	expect(commandsOf("CI / Tests / @zaimu/finance (unit tests)", "Run tests")).toEqual(
		turbo("test:unit", "@zaimu/finance"),
	);
	expect(commandsOf("CI / Type-check / sql (types)", "Check types")).toEqual(turbo("check-types", "sql"));
	expect(commandsOf("Build images / worker (image)", "Build and publish")).toEqual(
		turbo("build", "backend"),
	);
	expect(commandsOf("Build images / frontend (image)", "Build and publish")).toEqual(
		turbo("build", "frontend"),
	);
	expect(commandsOf("CI / Script tests", "Run the script tests")).toEqual([
		["bun", "check", "--project", "scripts/tsconfig.json"],
		["bun", "run", "test:runner"],
	]);
	expect(commandsOf("CI / frontend (browser scenarios 2/5)", "Run the browser scenarios")).toEqual([
		["bun", "run", "test:browser", "--", "--all"],
	]);
	expect(commandsOf("CI / Native tests / site-update (Rust tests)", "Run tests")[0]?.[0]).toBe("cargo");
	expect(commandsOf("CI / Tests / backend (e2e tests)", "Set up Bun and install dependencies")).toEqual([]);
});

test("the log is cut to the failed step", () => {
	const step = failedStep({
		...job("x", "failure"),
		steps: [
			{ completed_at: "2026-01-01T00:00:05Z", conclusion: "success", name: "a", started_at: null },
			{
				completed_at: "2026-01-01T00:00:10Z",
				conclusion: "failure",
				name: "b",
				started_at: "2026-01-01T00:00:06Z",
			},
		],
	});
	const log = [
		"\uFEFF2026-01-01T00:00:01.0000000Z setup",
		"2026-01-01T00:00:07.0000000Z \u001b[31m(fail)\u001b[0m adds",
		"continued",
		"2026-01-01T00:00:10.5000000Z ##[error]exit 1",
		"2026-01-01T00:00:12.0000000Z cleanup",
	].join("\n");
	expect(stepLines(log, step)).toEqual(["(fail) adds", "continued", "##[error]exit 1"]);
});

test("the excerpt keeps failures far from the end and has a limit", () => {
	const lines = Array.from({ length: 1000 }, (_, index) => `line ${index}`);
	lines[100] = "(fail) early";
	const text = excerpt(lines);
	expect(text).toContain("line 90\n");
	expect(text).toContain("(fail) early");
	expect(text).toContain("line 999");
	expect(text).not.toContain("line 500");
	expect(excerpt(Array.from({ length: 5000 }, () => "error")).split("\n").length).toBeLessThanOrEqual(302);
});

test("the report survives backticks in logs and commands are not repeated", () => {
	expect(fenced("a\n```\nb").startsWith("````text\n")).toBe(true);
	const failure = {
		commands: [["bun", "run", "x"]],
		excerpt: "e",
		job: "j",
		step: "s",
		url: "https://example.com",
	};
	expect(uniqueCommands([failure, { ...failure, job: "k" }])).toEqual([["bun", "run", "x"]]);
	expect(report([{ ...failure, commands: [] }])).toContain("Failed before the check itself ran");
});
