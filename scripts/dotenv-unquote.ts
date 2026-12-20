#!/usr/bin/env bun
/**
 * Prints a `.env` file with its values unquoted, ready to be encrypted: `bun scripts/dotenv-unquote.ts backend/.env | sops
 * encrypt --filename-override backend/local.enc.env --input-type dotenv --output-type dotenv /dev/stdin > backend/local.enc.env`
 * (docs/development/secrets.md). Bun and Vite strip the quotes of `KEY="value"` when they load a `.env`, but SOPS keeps a
 * dotenv value verbatim, so encrypting the file as is would hand the application `"value"` with the quotes included.
 */

/** Unquotes one dotenv value: matching quotes are removed, double quotes unescape `\n` and `\"`, and an unquoted value ends at ` #`. */
export function unquoteValue(raw: string): string {
	const value = raw.trim();
	const quote = value[0];
	if ((quote === '"' || quote === "'") && value.length > 1 && value.endsWith(quote)) {
		const inner = value.slice(1, -1);
		return quote === "'" ? inner : inner.replaceAll("\\n", "\n").replaceAll('\\"', '"');
	}
	return value.replace(/\s+#.*$/, "");
}

/** Normalizes `KEY=value` lines, keeping comments and blank lines. Multi-line values are refused, never mangled. */
export function unquoteDotenv(text: string): string {
	return text
		.split("\n")
		.map(line => {
			if (/^\s*(#.*)?$/.test(line)) return line;
			const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(line);
			if (!match)
				throw new Error("unsupported line (only single-line KEY=value entries can be converted)");
			const value = unquoteValue(match[2]);
			if (value.includes("\n")) throw new Error(`${match[1]}: multi-line values are not supported`);
			return `${match[1]}=${value}`;
		})
		.join("\n");
}

if (import.meta.main) {
	const path = process.argv[2];
	if (!path) {
		console.error("Usage: bun scripts/dotenv-unquote.ts <file.env>");
		process.exit(2);
	}
	process.stdout.write(unquoteDotenv(await Bun.file(path).text()));
}
