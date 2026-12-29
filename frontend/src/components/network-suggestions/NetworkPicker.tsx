import { useEffect, useRef, useState } from "react";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { Skeleton } from "@/components/ui/Skeleton";
import { networkOptions, suggestedNetwork } from "./network-options";
import { NetworkIcon } from "./NetworkIcon";
import { NetworkSuggestionForm } from "./NetworkSuggestionForm";
import { useNetworks } from "./useNetworks";

const SUGGEST_VALUE = "__suggest-network__";
/** The catalog has over a thousand networks; the rest is reached by searching. */
const MAX_VISIBLE = 100;

export function NetworkPicker({
	assetCode,
	disabled,
	label = "Rede",
	onChange,
	originNetworkId,
	placeholder = "Ex: Ethereum",
	value,
}: {
	/** Asset being moved: its known networks come first and networks that refuse it are left out. */
	assetCode?: string | null;
	disabled?: boolean;
	label?: string;
	onChange: (networkId: string | null) => void;
	/** For the destination of a transfer: leaves out networks the origin cannot reach. */
	originNetworkId?: string | null;
	placeholder?: string;
	value: string | null;
}) {
	const networks = useNetworks();
	const [suggesting, setSuggesting] = useState(false);
	const catalog = networks.data;
	const previousAsset = useRef(assetCode);
	// The catalog loads after the form opens, so the default can only be filled in once it arrives.
	useEffect(() => {
		if (!catalog || disabled) return;
		const assetChanged = previousAsset.current !== assetCode;
		previousAsset.current = assetCode;
		const next = suggestedNetwork(catalog, { assetChanged, assetCode, originNetworkId, value });
		if (next !== value) onChange(next);
	}, [assetCode, catalog, disabled, onChange, originNetworkId, value]);
	if (networks.isPending) return <Skeleton className="h-16" />;
	if (networks.isError) return <p role="alert">Não foi possível carregar as redes.</p>;
	const options = [
		{ label: "Sugerir nova rede", special: true, value: SUGGEST_VALUE },
		...networkOptions(networks.data ?? [], { assetCode, originNetworkId, value }).map(
			({ iconUrl, ...option }) => ({ ...option, icon: <NetworkIcon iconUrl={iconUrl} /> }),
		),
	];
	return (
		<div className="grid gap-3">
			<CustomSelect
				autoSelectSingle={false}
				disabled={disabled}
				label={label}
				maxVisible={MAX_VISIBLE}
				onValueChange={id => {
					if (id === SUGGEST_VALUE) return setSuggesting(true);
					setSuggesting(false);
					onChange(id);
				}}
				options={options}
				placeholder={placeholder}
				searchable
				value={value ?? undefined}
			/>
			{suggesting && !disabled && (
				<NetworkSuggestionForm
					onCancel={() => setSuggesting(false)}
					onSuggested={id => {
						setSuggesting(false);
						onChange(id);
					}}
				/>
			)}
		</div>
	);
}
