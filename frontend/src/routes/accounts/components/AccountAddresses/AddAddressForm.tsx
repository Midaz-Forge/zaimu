import { useState } from "react";
import { LuLink } from "react-icons/lu";
import { NetworkIcon, networkOptions, useNetworks } from "@/components/network-suggestions";
import { ActionGroup } from "@/components/ui/ActionGroup";
import { Button } from "@/components/ui/Button";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { FormField } from "@/components/ui/FormField";
import { useChainSyncActions } from "@/hooks/use-chain-sync";
import { useDebouncedInput } from "@/hooks/use-debounced-input";

/** The catalog has over a thousand networks; the rest is reached by searching. */
const MAX_VISIBLE = 100;

/** One address on one or more networks: an EVM wallet has the same address on all of them. */
export function AddAddressForm({
	accountId,
	onCancel,
	onSaved,
}: {
	accountId: string;
	onCancel?: () => void;
	onSaved: () => void;
}) {
	const { add } = useChainSyncActions();
	const networks = useNetworks();
	const [address, setAddress] = useDebouncedInput("", () => undefined);
	const [networkIds, setNetworkIds] = useState<string[]>([]);
	const submit = () =>
		add.mutate(
			{ address: address.trim(), financialAccountId: accountId, networkIds },
			{
				onSuccess: () => {
					setAddress("");
					setNetworkIds([]);
					onSaved();
				},
			},
		);
	return (
		<form
			className="grid gap-3 rounded-2xl border border-white/8 p-3.5"
			onSubmit={event => {
				event.preventDefault();
				event.stopPropagation();
				submit();
			}}
		>
			<CustomSelect
				autoSelectSingle={false}
				error={networks.isError ? "Não foi possível carregar as redes." : undefined}
				isLoading={networks.isPending}
				label="Redes"
				maxVisible={MAX_VISIBLE}
				onRetry={() => void networks.refetch()}
				onValueChange={id =>
					setNetworkIds(ids =>
						ids.includes(id) ? ids.filter(entry => entry !== id) : [...ids, id],
					)
				}
				options={networkOptions(networks.data ?? [], {}).map(({ iconUrl, ...option }) => ({
					...option,
					icon: <NetworkIcon iconUrl={iconUrl} />,
				}))}
				placeholder="Ex: Ethereum, Polygon"
				required
				values={networkIds}
			/>
			<FormField
				autoCapitalize="none"
				autoComplete="off"
				id={`chain-address-${accountId}`}
				label="Endereço público"
				maxLength={120}
				name="chain-address"
				onChange={event => setAddress(event.currentTarget.value)}
				placeholder="Ex: 0xf8B1…b4410"
				required
				spellCheck={false}
				type="text"
				value={address}
			/>
			<p className="m-0 text-[12.5px] text-[#8b8b9e]">
				Nunca informe a chave privada ou a frase de recuperação. Todo o histórico é importado;
				lançamentos que você já fez são reconhecidos.
			</p>
			<ActionGroup>
				{onCancel && (
					<Button disabled={add.isPending} onClick={onCancel} type="button" variant="outline">
						Cancelar
					</Button>
				)}
				<Button disabled={add.isPending || !address.trim() || !networkIds.length} type="submit">
					<LuLink /> Vincular
				</Button>
			</ActionGroup>
		</form>
	);
}
