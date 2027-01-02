import { useState } from "react";
import { LuPlus } from "react-icons/lu";
import { NetworkIcon, networkOptions, useNetworks } from "@/components/network-suggestions";
import { ActionGroup } from "@/components/ui/ActionGroup";
import { Button } from "@/components/ui/Button";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { FormField } from "@/components/ui/FormField";
import { useChainSyncActions } from "@/hooks/use-chain-sync";
import { useDebouncedInput } from "@/hooks/use-debounced-input";
import { shortAddress } from "@/lib/short-address";
import { type WalletConnection, walletNetworkIds } from "@/lib/wallet-connect";
import { WalletConnect } from "./WalletConnect";

/** The catalog has over a thousand networks; the rest is reached by searching. */
const MAX_VISIBLE = 100;

/**
 * One address on one or more networks: an EVM wallet has the same address on all of them.
 * With a fixed address it only adds networks to the existing entry instead of linking a new one.
 */
export function AddAddressForm({
	accountId,
	address: fixedAddress,
	linkedNetworkIds,
	onCancel,
	onSaved,
	submitLabel = "Vincular",
}: {
	accountId: string;
	address?: string;
	linkedNetworkIds?: readonly string[];
	onCancel?: () => void;
	onSaved: () => void;
	submitLabel?: string;
}) {
	const { add } = useChainSyncActions();
	const networks = useNetworks();
	const [typedAddress, setTypedAddress] = useDebouncedInput("", () => undefined);
	const [networkIds, setNetworkIds] = useState<string[]>([]);
	const [accounts, setAccounts] = useState<string[]>([]);
	const address = (fixedAddress ?? typedAddress).trim();
	const linked = new Set(linkedNetworkIds);
	const connected = (connection: WalletConnection) => {
		setAccounts(connection.addresses);
		setTypedAddress(connection.addresses[0] ?? "");
		const matched = walletNetworkIds(connection, networks.data ?? []).filter(id => !linked.has(id));
		if (matched.length) setNetworkIds(ids => [...new Set([...ids, ...matched])]);
	};
	const submit = () =>
		add.mutate(
			{ address, financialAccountId: accountId, networkIds },
			{
				onSuccess: () => {
					setTypedAddress("");
					setNetworkIds([]);
					setAccounts([]);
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
			{!fixedAddress && <WalletConnect onConnected={connected} />}
			{fixedAddress ? (
				<p className="m-0 text-[12.5px] text-[#8b8b9e]">
					Adicionar redes ao endereço{" "}
					<span className="text-[#c4c4d2] tabular-nums" title={fixedAddress}>
						{shortAddress(fixedAddress)}
					</span>
				</p>
			) : (
				<>
					{accounts.length > 1 && (
						<CustomSelect
							label="Conta"
							onValueChange={setTypedAddress}
							options={accounts.map(account => ({
								label: shortAddress(account),
								value: account,
							}))}
							placeholder="Escolha a conta"
							value={typedAddress}
						/>
					)}
					<FormField
						autoCapitalize="none"
						autoComplete="off"
						id={`chain-address-${accountId}`}
						label="Endereço público"
						maxLength={120}
						name="chain-address"
						onChange={event => {
							setAccounts([]);
							setTypedAddress(event.currentTarget.value);
						}}
						placeholder="Ex: 0xf8B1…b4410"
						required
						spellCheck={false}
						type="text"
						value={typedAddress}
					/>
				</>
			)}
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
				options={networkOptions(networks.data ?? [], {})
					.filter(option => !linked.has(option.value))
					.map(({ iconUrl, ...option }) => ({
						...option,
						icon: <NetworkIcon iconUrl={iconUrl} />,
					}))}
				placeholder="Ex: Ethereum, Polygon"
				required
				values={networkIds}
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
				<Button disabled={add.isPending || !address || !networkIds.length} type="submit">
					<LuPlus /> {submitLabel}
				</Button>
			</ActionGroup>
		</form>
	);
}
