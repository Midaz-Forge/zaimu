/**
 * Shared helpers of the deploy scripts (`bun run deploy:compose --env prod` and
 * `bun run deploy:kubernetes --env <staging|prod>`).
 */
export const ENVIRONMENTS = ["staging", "prod"] as const;
export type Environment = (typeof ENVIRONMENTS)[number];

export function parseEnvironment(args: string[]): Environment {
	let value: string | undefined;
	for (let index = 0; index < args.length; index++) {
		const arg = args[index] as string;
		if (arg === "--env") {
			value = args[++index];
		} else if (arg.startsWith("--env=")) {
			value = arg.slice("--env=".length);
		} else {
			throw new Error(`unknown argument ${arg}`);
		}
	}
	if (!value || !ENVIRONMENTS.includes(value as Environment)) {
		throw new Error(`pass --env <${ENVIRONMENTS.join("|")}>`);
	}
	return value as Environment;
}

export const secretPath = (environment: Environment) => `infra/secrets/${environment}.enc.yaml`;

/**
 * The `stringData` of every template in a decrypted SopsSecret. Values are kept as strings (empty ones included), so
 * the deploy sees the same variables as the Kubernetes Secret.
 */
export function sopsSecretData(document: unknown): Record<string, string> {
	const templates = (document as { spec?: { secretTemplates?: unknown } })?.spec?.secretTemplates;
	if (!Array.isArray(templates) || templates.length === 0) {
		throw new Error("not a SopsSecret: missing spec.secretTemplates");
	}
	const data: Record<string, string> = {};
	for (const template of templates) {
		const entries = (template as { stringData?: unknown })?.stringData;
		if (!entries || typeof entries !== "object" || Array.isArray(entries)) continue;
		for (const [key, value] of Object.entries(entries)) {
			if (typeof value !== "string") throw new Error(`${key} in the SopsSecret must be a string`);
			data[key] = value;
		}
	}
	if (Object.keys(data).length === 0) throw new Error("the SopsSecret has no stringData");
	return data;
}
