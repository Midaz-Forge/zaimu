/**
 * `BETTER_AUTH_SECRETS` is `<version>:<secret>`, comma-separated, newest first; better-auth reads the same variable and
 * signs with the first secret. Returns that secret without its version.
 */
export function currentAuthSecret(value = process.env.BETTER_AUTH_SECRETS): string {
	const [current = ""] = (value ?? "").split(",");
	const secret = /^\s*\d+:(.*\S)\s*$/.exec(current)?.[1];
	if (!secret)
		throw new Error('BETTER_AUTH_SECRETS is required, as "<version>:<secret>" entries, newest first');
	return secret;
}
