import type { CountryCredentials, CredentialField } from "./provider";
import type { ConnectInput } from "./remote";

/** Who authorized a connection: enough to tell two connections apart, never the whole document. */
export interface ConnectionHolder {
	/** Masked final digits, e.g. `123-45`. */
	ending: string;
	/** Document name in the provider's country, e.g. `CPF`. */
	label: string;
}
const FALLBACK_DIGITS = 4;

/** The last two groups of the document's mask, or its last digits when those would reveal more than half of it. */
function documentEnding(value: string, field: CredentialField) {
	const [ending = ""] = /\d+\D+\d+$/.exec(field.mask) ?? [];
	const revealed = ending.replace(/\D/g, "").length;
	if (!revealed || revealed * 2 > field.digits)
		return value.slice(-Math.min(FALLBACK_DIGITS, field.digits >> 1));
	let index = value.length - revealed;
	return ending.replace(/\d/g, () => value[index++] ?? "");
}

/** Business connections belong to the company, even though the representative's document is also required. */
export function connectionHolder(
	input: Pick<ConnectInput, "businessTaxId" | "taxId">,
	{ business, personal }: CountryCredentials,
): ConnectionHolder {
	return input.businessTaxId && business
		? { ending: documentEnding(input.businessTaxId, business), label: business.label }
		: { ending: documentEnding(input.taxId, personal), label: personal.label };
}
