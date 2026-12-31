/** The pull requests the automatic CI fix (scripts/fix-ci.ts) opened, and may act on. */

export const FIX_BRANCH_PREFIX = "fix-ci/";

interface Listed {
	author: { login: string } | string;
	headRefName: string;
	isCrossRepository: boolean;
}

/** Only the fix's own pull requests: same repository, a bot's, on a fix branch. */
export function fixPulls<T extends Listed>(pulls: T[]) {
	return pulls.filter(pull => {
		const login = typeof pull.author === "string" ? pull.author : pull.author.login;
		return (
			!pull.isCrossRepository &&
			login.endsWith("[bot]") &&
			pull.headRefName.startsWith(FIX_BRANCH_PREFIX)
		);
	});
}
