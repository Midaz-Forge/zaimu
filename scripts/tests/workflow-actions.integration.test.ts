import { expect, test } from "bun:test";

// First major of each action that runs on Node.js 24; 0 for actions that do not run on Node.js. Before adding an
// action, read `runs.using` in its `action.yml` at the pinned commit.
const minimumMajors: Record<string, number> = {
	"actions/cache": 5,
	"actions/checkout": 5,
	"actions/create-github-app-token": 3,
	"actions/download-artifact": 7,
	"actions/setup-java": 5,
	"actions/upload-artifact": 6,
	"android-actions/setup-android": 4,
	"aws-actions/configure-aws-credentials": 6,
	"docker/build-push-action": 7,
	"docker/login-action": 4,
	"docker/metadata-action": 6,
	"docker/setup-buildx-action": 4,
	"docker/setup-qemu-action": 4,
	"dtolnay/rust-toolchain": 0,
	"opentofu/setup-opentofu": 2,
	"oven-sh/setup-bun": 2,
	"r0adkll/upload-google-play": 1,
	"Swatinem/rust-cache": 2,
};

const root = `${import.meta.dir}/../..`;
const files = await Array.fromAsync(
	new Bun.Glob(".github/{workflows,actions}/**/*.{yml,yaml}").scan({ cwd: root, dot: true }),
);
const sources = await Promise.all(
	files.map(async file => ({ file, text: await Bun.file(`${root}/${file}`).text() })),
);

test("external actions are pinned by commit and run on a supported Node.js", () => {
	const uses = sources.flatMap(({ file, text }) =>
		[...text.matchAll(/^\s*(?:- )?uses: *([^\s@]+)@(\S+)(?: *# *(\S+))?/gm)].map(
			([, action = "", ref = "", version = ""]) => ({ action, file, ref, version }),
		),
	);
	expect(uses.length).toBeGreaterThan(0);

	const problems = uses
		.filter(({ action }) => !action.startsWith("hyoretsu/"))
		.flatMap(({ action, file, ref, version }) => {
			const minimum = minimumMajors[action];
			const name = `${file}: ${action}@${ref} # ${version}`;
			if (!/^[0-9a-f]{40}$/.test(ref)) return [`${name} is not pinned by commit`];
			if (minimum === undefined) return [`${name} has no known minimum major`];
			const major = Number(/^v(\d+)/.exec(version)?.[1] ?? 0);
			return major < minimum ? [`${name} needs v${minimum} or later`] : [];
		});
	expect(problems).toEqual([]);
});

test("the Google Play upload does not use the deprecated `track` input", () => {
	const deprecated = sources.filter(({ text }) =>
		/uses: r0adkll\/upload-google-play@.*\n(?:(?!.*uses:).*\n)*?\s+track:/.test(text),
	);
	expect(deprecated.map(({ file }) => file)).toEqual([]);
});

test("local actions run only after the repository is checked out", () => {
	interface Step {
		parallel?: Step[];
		uses?: string;
	}
	const problems = sources
		.filter(({ file }) => file.startsWith(".github/workflows/"))
		.flatMap(({ file, text }) => {
			const { jobs } = Bun.YAML.parse(text) as { jobs: Record<string, { steps?: Step[] }> };
			return Object.entries(jobs).flatMap(([job, { steps = [] }]) => {
				const uses = steps.flatMap(step => step.parallel ?? [step]).map(step => step.uses ?? "");
				const local = uses.findIndex(action => action.startsWith("./"));
				const checkout = uses.findIndex(action => action.startsWith("actions/checkout@"));
				return local >= 0 && (checkout < 0 || checkout > local) ? [`${file}: ${job}`] : [];
			});
		});
	expect(problems).toEqual([]);
});
