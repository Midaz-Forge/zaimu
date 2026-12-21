#!/usr/bin/env bun
/**
 * Grants a person (or a key such as a new cluster/CI identity) access to SOPS files: adds their age PUBLIC key to the creation
 * rules of `.sops.yaml` that you select, then re-keys the tracked files those rules match with `sops updatekeys`.
 *
 *   bun run sops:add <age1... public key> --to <selector>[,<selector>...] [--dry-run] [--yes]
 *
 * `--to` is required on purpose: a selector is a substring of a rule's path (`dev`, `staging`, `production`, `kubernetes`, ...) or `all`.
 * Run the script without arguments to list the rules. A key already present in a rule is left alone, so the command is safe to repeat.
 *
 * You must already be able to decrypt the files you re-key (`sops updatekeys` needs a current recipient's private key). The script never
 * reads or prints a secret value. Removing someone is not automated on purpose: drop their key from `.sops.yaml`, run
 * `sops updatekeys <file>`, then ROTATE the values they could read, because git history still holds the old ciphertext.
 */
import { resolve } from "node:path";

// X25519 recipients only: `age1` + 58 bech32 characters. Post-quantum recipients (`age1pq1...`) are rejected because SOPS does not read them.
export const AGE_RECIPIENT = /^age1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{58}$/;

export interface RuleRef {
	display: string;
	pathRegex: string;
}

interface ParsedRule extends RuleRef {
	ageEnd: number;
	ageLine: number;
	indent: string;
	keys: string[];
}

export function listRules(text: string): RuleRef[] {
	return parseRules(text.split("\n")).map(({ display, pathRegex }) => ({ display, pathRegex }));
}

export function addRecipient(text: string, key: string, selectors: string[]) {
	if (!AGE_RECIPIENT.test(key)) {
		throw new Error(
			"not an age X25519 public key (expected `age1` followed by 58 characters; never pass the `AGE-SECRET-KEY-` private key)",
		);
	}
	if (selectors.length === 0) throw new Error("pass --to <selector> (or --to all)");

	const lines = text.split("\n");
	const rules = parseRules(lines);
	if (rules.length === 0) throw new Error("no creation_rules found in .sops.yaml");

	const all = selectors.includes("all");
	for (const selector of selectors) {
		if (selector !== "all" && !rules.some(rule => rule.display.includes(selector))) {
			throw new Error(
				`no rule matches "${selector}"; rules: ${rules.map(rule => rule.display).join(", ")}`,
			);
		}
	}

	const changed: RuleRef[] = [];
	const present: RuleRef[] = [];
	// Bottom to top, so the line numbers of the rules still to edit stay valid.
	for (const rule of [...rules].reverse()) {
		if (!all && !selectors.some(selector => rule.display.includes(selector))) continue;
		const ref = { display: rule.display, pathRegex: rule.pathRegex };
		if (rule.keys.includes(key)) {
			present.push(ref);
			continue;
		}
		const keys = [...rule.keys, key];
		const block = [
			`${rule.indent}age: >-`,
			...keys.map((entry, index) => `${rule.indent}  ${entry}${index < keys.length - 1 ? "," : ""}`),
		];
		lines.splice(rule.ageLine, rule.ageEnd - rule.ageLine, ...block);
		changed.push(ref);
	}
	return { changed: changed.reverse(), present: present.reverse(), text: lines.join("\n") };
}

function parseRules(lines: string[]): ParsedRule[] {
	const rules: ParsedRule[] = [];
	for (let start = 0; start < lines.length; start++) {
		const item = /^( *)-\s+path_regex:\s*(.+?)\s*$/.exec(lines[start] as string);
		if (!item) continue;
		const itemIndent = (item[1] as string).length;
		const pathRegex = (item[2] as string).replace(/^(["'])(.*)\1$/, "$2");
		const display = pathRegex.replace(/^\^|\$$/g, "").replace(/\\(.)/g, "$1");

		let end = start + 1;
		while (end < lines.length && !new RegExp(`^ {0,${itemIndent}}-\\s`).test(lines[end] as string)) end++;

		let ageLine = -1;
		let rest = "";
		for (let index = start + 1; index < end; index++) {
			const match = /^( +)age:\s*(.*)$/.exec(lines[index] as string);
			if (match && (match[1] as string).length === itemIndent + 2) {
				ageLine = index;
				rest = match[2] as string;
				break;
			}
		}
		if (ageLine === -1)
			throw new Error(`rule ${display} has no \`age:\` recipients (only age rules are supported)`);

		const indent = " ".repeat(itemIndent + 2);
		let ageEnd = ageLine + 1;
		let raw = rest;
		if (/^[>|][+-]?\d*$/.test(rest)) {
			const content: string[] = [];
			let index = ageLine + 1;
			while (
				index < end &&
				((lines[index] as string).trim() === "" || (lines[index] as string).startsWith(`${indent} `))
			) {
				content.push(lines[index] as string);
				index++;
			}
			while (content.length > 0 && (content.at(-1) as string).trim() === "") {
				content.pop();
				index--;
			}
			ageEnd = index;
			raw = content.join(" ");
		} else if (rest.startsWith("[") || rest === "") {
			throw new Error(`rule ${display}: unsupported \`age:\` format (use a string or a folded block)`);
		}
		const keys = raw
			.replace(/^(["'])(.*)\1$/, "$2")
			.split(/[\s,]+/)
			.filter(Boolean);
		rules.push({ ageEnd, ageLine, display, indent, keys, pathRegex });
	}
	return rules;
}

function git(root: string, ...args: string[]) {
	const result = Bun.spawnSync(["git", ...args], { cwd: root, stderr: "pipe", stdout: "pipe" });
	if (result.exitCode !== 0) throw new Error(result.stderr.toString().trim());
	return result.stdout.toString().trim();
}

function usage(rules: RuleRef[] = []) {
	console.error(
		"Usage: bun run sops:add <age1... public key> --to <selector>[,<selector>...] [--dry-run] [--yes]",
	);
	console.error("Selectors: a substring of a rule path, or `all`.");
	if (rules.length > 0) console.error(`Rules:\n${rules.map(rule => `  ${rule.display}`).join("\n")}`);
	process.exit(2);
}

async function main() {
	const args = process.argv.slice(2);
	const flags = new Set(args.filter(arg => arg === "--dry-run" || arg === "--yes"));
	const selectors: string[] = [];
	const positional: string[] = [];
	for (let index = 0; index < args.length; index++) {
		const arg = args[index] as string;
		if (arg === "--to") {
			selectors.push(...(args[++index] ?? "").split(",").filter(Boolean));
		} else if (arg.startsWith("--to=")) {
			selectors.push(...arg.slice(5).split(",").filter(Boolean));
		} else if (!arg.startsWith("--")) {
			positional.push(arg);
		} else if (arg !== "--dry-run" && arg !== "--yes") {
			console.error(`sops:add: unknown option ${arg}`);
			usage();
		}
	}

	const root = git(process.cwd(), "rev-parse", "--show-toplevel");
	const configPath = resolve(root, ".sops.yaml");
	const config = await Bun.file(configPath).text();
	const [key] = positional;
	if (!key || selectors.length === 0) usage(listRules(config));

	let result: ReturnType<typeof addRecipient>;
	try {
		result = addRecipient(config, key as string, selectors);
	} catch (error) {
		console.error(`sops:add: ${(error as Error).message}`);
		process.exit(2);
	}

	const tracked = git(root, "ls-files").split("\n");
	const filesOf = (rule: RuleRef) => tracked.filter(file => new RegExp(rule.pathRegex).test(file));
	for (const rule of result.present) console.log(`already a recipient: ${rule.display}`);
	if (result.changed.length === 0) {
		console.log("nothing to do.");
		return;
	}
	console.log(`add ${key} to:`);
	for (const rule of result.changed) {
		const files = filesOf(rule);
		console.log(`  ${rule.display}`);
		for (const file of files) console.log(`    re-key ${file}`);
		if (files.length === 0) console.log("    (no tracked file: only new files are affected)");
	}
	if (flags.has("--dry-run")) return;

	if (!flags.has("--yes")) {
		if (!process.stdin.isTTY) {
			console.error("sops:add: not a terminal; pass --yes to confirm");
			process.exit(2);
		}
		if (!/^y(es)?$/i.test(prompt("Grant this key access to the files above? [y/N]") ?? "")) {
			console.log("aborted; nothing changed.");
			return;
		}
	}

	if (Bun.which("sops") === null) {
		console.error("sops:add: `sops` is not installed; nothing changed.");
		process.exit(1);
	}
	await Bun.write(configPath, result.text);
	let failed = 0;
	for (const file of result.changed.flatMap(filesOf)) {
		const run = Bun.spawnSync(["sops", "updatekeys", "--yes", file], {
			cwd: root,
			stderr: "pipe",
			stdout: "pipe",
		});
		if (run.exitCode === 0) {
			console.log(`re-keyed ${file}`);
		} else {
			failed++;
			const lines = run.stderr.toString().trim().split("\n");
			const reason = lines.find(line => line.includes("data key")) ?? lines.at(-1);
			console.error(`FAILED ${file}: ${reason}`);
		}
	}
	if (failed > 0) {
		console.error(
			`${failed} file(s) not re-keyed (usually: your key is not a current recipient). .sops.yaml is already changed: fix access and run \`sops updatekeys <file>\`, or revert it with \`git checkout .sops.yaml\`.`,
		);
		process.exit(1);
	}
	console.log("done. Review `git diff`, then commit .sops.yaml and the re-keyed files together.");
}

if (import.meta.main) await main();
