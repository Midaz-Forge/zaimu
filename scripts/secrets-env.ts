import { resolveEnv } from "sops-run";

/**
 * Helpers of `dev-up.ts`, which hands each development service its own variables. Decryption always happens on the host:
 * the age key and `sops` never enter a container.
 */
export type Env = Record<string, string>;

/**
 * The variables of one service: the decrypted SOPS files, later ones winning (`dev.enc.env`, then the untracked
 * `local.enc.env`). Neither the machine environment nor plaintext `.env` files are mixed in, so a container receives only
 * what is encrypted for it. A missing file or a failed decryption warns and is skipped (`sops-run` semantics).
 */
export function serviceEnv(files: readonly string[]): Env {
	const resolved = resolveEnv({ dotenv: [], env: {}, files, order: ["sops"] });
	return Object.fromEntries(
		Object.entries(resolved).filter((entry): entry is [string, string] => entry[1] !== undefined),
	);
}

/** Compose interpolates `$` in every value of a compose file, so it is doubled for the value to reach the container as is. */
export const escapeForCompose = (value: string) => value.replaceAll("$", () => "$$");

/**
 * Renders a compose override (JSON is valid YAML) with the variables of each service. JSON strings carry newlines and
 * quotes verbatim, which a dotenv `env_file` cannot do reliably for keys such as the APNs private key.
 */
export function composeOverride(services: Record<string, Env>): string {
	const entries = Object.entries(services)
		.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
		.map(([name, env]) => [
			name,
			{
				environment: Object.fromEntries(
					Object.entries(env)
						.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
						.map(([key, value]) => [key, escapeForCompose(value)]),
				),
			},
		]);
	return JSON.stringify({ services: Object.fromEntries(entries) });
}
