/**
 * Integration, end-to-end and performance runs start services and browsers on a machine shared by several agents, so they
 * belong to CI, which runs them on every pull request and before any production release.
 */
export function requireCi(what: string, env: Record<string, string | undefined> = process.env) {
	if (env.CI) return;
	throw new Error(
		`${what} only run in CI. Locally, run the unit tests: bun run test:unit, or bun -F <backend|frontend|sql> test:unit <path>.`,
	);
}
