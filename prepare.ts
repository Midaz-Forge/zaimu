import { $ } from "bun";

if (Bun.which("git") && !process.env.CI) {
	// Resets the `core.hooksPath` that clones made before Lefthook still carry; Lefthook refuses to install over it.
	await $`bunx lefthook install --reset-hooks-path`.quiet();
	await $`git config --local pull.rebase true`.quiet();
}
