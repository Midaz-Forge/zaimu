import { CARD_NETWORKS, type CardNetwork } from "@zaimu/finance/card-identity";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { FormField } from "@/components/ui/FormField";
import { FormSection } from "@/components/ui/FormSection";
import { CARD_NETWORK_LABELS } from "@/lib/card-network";

const networkOptions = CARD_NETWORKS.map(network => ({
	label: CARD_NETWORK_LABELS[network],
	value: network,
}));

/** Network and last four digits printed on the card; bank sync fills them when the bank reports them. */
export function CardIdentityFields({
	cardTier,
	cardTiers = [],
	lastFourDigits,
	network,
	onCardTierChange,
	onLastFourDigitsChange,
	onNetworkChange,
}: {
	cardTier: string;
	/** Tiers offered by the card's institution; empty hides the field. */
	cardTiers?: string[];
	lastFourDigits: string;
	network: "" | CardNetwork;
	onCardTierChange: (value: string) => void;
	onLastFourDigitsChange: (value: string) => void;
	onNetworkChange: (value: "" | CardNetwork) => void;
}) {
	const tierOptions = [...new Set([...cardTiers, ...(cardTier ? [cardTier] : [])])].map(tier => ({
		label: tier,
		value: tier,
	}));
	return (
		<FormSection collapsible={false} title="Cartão">
			<div className="grid gap-4 sm:grid-cols-2">
				<CustomSelect
					label="Bandeira"
					onValueChange={value => onNetworkChange(value as CardNetwork)}
					options={networkOptions}
					placeholder="Selecione a bandeira"
					value={network}
				/>
				{cardTiers.length > 0 && (
					<CustomSelect
						label="Nível do cartão"
						onValueChange={onCardTierChange}
						options={[{ label: "Sem nível", special: true, value: "" }, ...tierOptions]}
						placeholder="Ex: Platinum"
						value={cardTier}
					/>
				)}
				<FormField
					autoComplete="off"
					id="card-last-four-digits"
					inputMode="numeric"
					label="Final do cartão"
					name="card-last-four-digits"
					onChange={event => {
						const digits = event.currentTarget.value.replace(/\D/g, "");
						// A pasted full number keeps its last four digits; typing stops at four.
						const pasted = digits.length - lastFourDigits.length > 1;
						onLastFourDigitsChange(pasted ? digits.slice(-4) : digits.slice(0, 4));
					}}
					pattern="[0-9]{4}"
					placeholder="1234"
					type="text"
					value={lastFourDigits}
				/>
			</div>
		</FormSection>
	);
}
