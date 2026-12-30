/** What a `test:e2e` request selects, decided before building or opening a browser. */

/** Playwright options that choose tests by themselves. */
const CHOOSING = /^(?:-g|--grep|--last-failed|--only-changed|--test-list)(?:=|$)/;
/** Playwright options whose value is the next argument, which is then not a spec. */
const WITH_VALUE =
	/^(?:-c|--config|--grep-invert|-gv|-g|--grep|--global-timeout|-j|--workers|--max-failures|--output|--project|--repeat-each|--reporter|--retries|--shard|--timeout|--trace|--tsconfig)$/;

/** The specs named in the arguments: Playwright matches each name against the path, with an optional `:line`. */
function namesIn(args: string[]) {
	return args
		.filter((arg, index) => !arg.startsWith("-") && !WITH_VALUE.test(args[index - 1] ?? ""))
		.map(arg => arg.replace(/(?::\d+){1,2}$/, ""));
}

export const choosesTests = (args: string[]) =>
	namesIn(args).length > 0 || args.some(arg => CHOOSING.test(arg));

/** Whether some selected spec opens a page of `fixtures/`, which needs the Vite server. `specs` maps path to text. */
export function needsFixtures(args: string[], specs: Record<string, string>) {
	const names = namesIn(args).map(name => new RegExp(name));
	return Object.entries(specs).some(
		([path, text]) =>
			(!names.length || names.some(name => name.test(path))) &&
			text.includes("/tests/browser/fixtures/"),
	);
}
