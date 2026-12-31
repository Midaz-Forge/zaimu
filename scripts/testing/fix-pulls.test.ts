import { expect, test } from "bun:test";
import { fixPulls } from "./fix-pulls";

const pull = (author: string, headRefName: string, isCrossRepository = false) => ({
	author: { login: author },
	headRefName,
	isCrossRepository,
});

test("selects the fix bot's pull requests", () => {
	expect(fixPulls([pull("zaimu-workflows[bot]", "fix-ci/52815360674")])).toHaveLength(1);
});

test("leaves people's and other bots' pull requests alone", () => {
	const pulls = [
		pull("aran", "fix-ci/manual"),
		pull("dependabot[bot]", "dependabot/bun"),
		pull("zaimu-workflows[bot]", "split-tests/foo"),
	];
	expect(fixPulls(pulls)).toEqual([]);
});

test("leaves a fork's pull request alone even with the same branch name", () => {
	expect(fixPulls([pull("zaimu-workflows[bot]", "fix-ci/1", true)])).toEqual([]);
});

test("accepts the login as a plain string", () => {
	expect(
		fixPulls([{ author: "zaimu-workflows[bot]", headRefName: "fix-ci/2", isCrossRepository: false }]),
	).toHaveLength(1);
});
