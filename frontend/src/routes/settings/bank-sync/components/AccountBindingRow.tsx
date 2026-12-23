import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { LuListChecks, LuPause, LuPlay, LuSave, LuUnplug } from "react-icons/lu";
import { useAccountOptionLabel } from "@/components/sharing";
import { ActionGroup } from "@/components/ui/ActionGroup";
import { Button } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { bankSyncApi, type FinancialAccount } from "@/lib/api";
import { invalidateCacheOperation, useCacheIdentity } from "@/lib/query-cache";
import { showToast } from "@/stores";
import { createLocalDestination } from "./create-local-destination";
import { RemoteTransactions } from "./RemoteTransactions";
import type { BankSyncConnectionSummary } from "./types";
const CREATE_DESTINATION = "create";
export function AccountBindingRow({
	account,
	connection,
	destinations,
	errors,
	onSaved,
}: {
	account: BankSyncConnectionSummary["remoteAccounts"][number];
	connection: BankSyncConnectionSummary;
	destinations: FinancialAccount[];
	/** Messages of the last search that failed for this account. */
	errors: string[];
	onSaved: () => Promise<void>;
}) {
	const accountLabel = useAccountOptionLabel();
	const identity = useCacheIdentity();
	const queryClient = useQueryClient();
	const binding = connection.bindings.find(b => b.remoteAccountId === account.id);
	const card = account.kind === "CREDIT";
	const investment = account.kind === "INVESTMENT";
	const [destination, setDestination] = useState(
		binding?.creditCardId ?? binding?.financialAccountId ?? CREATE_DESTINATION,
	);
	const [pending, setPending] = useState(false);
	const [showTransactions, setShowTransactions] = useState(false);
	const boundId = binding?.creditCardId ?? binding?.financialAccountId;
	const bound = boundId ? destinations.find(a => (card ? a.creditCard?.id : a.id) === boundId) : undefined;
	const supported =
		["BANK", "CREDIT", "INVESTMENT"].includes(account.kind) && account.currencyCode === "BRL";
	const save = async (requested: string, paused = false) => {
		setPending(true);
		try {
			let target = requested;
			if (target === CREATE_DESTINATION) {
				target = await createLocalDestination(account, connection);
				if (identity) await invalidateCacheOperation(queryClient, identity, "account");
			}
			await bankSyncApi.saveBinding(connection.id, {
				creditCardId: card && target !== "none" ? target : null,
				financialAccountId: !card && target !== "none" ? target : null,
				paused,
				remoteAccountId: account.id,
			});
			setDestination(target);
			showToast(
				target === "none" ? "Vínculo removido" : paused ? "Vínculo pausado" : "Vínculo salvo",
				"positive",
			);
			await onSaved();
		} catch (error) {
			showToast(error instanceof Error ? error.message : "Não foi possível salvar vínculo", "negative");
		} finally {
			setPending(false);
		}
	};
	return (
		<div className="space-y-3 rounded-lg border p-4">
			<div>
				<p className="font-medium">{account.name}</p>
				<p className="text-muted-foreground text-xs">
					{card
						? "Cartão de crédito"
						: investment
							? "Renda fixa"
							: account.kind === "BANK"
								? "Conta bancária"
								: "Tipo indisponível"}{" "}
					- {binding?.paused ? "Pausado" : binding ? "Vinculado" : "Sem vínculo"}
				</p>
			</div>
			{errors.map((message, i) => (
				<Callout key={i} role="alert">
					{message}
				</Callout>
			))}
			<CustomSelect
				disabled={pending || !supported}
				label="Destino local"
				onValueChange={setDestination}
				options={[
					{
						label: card
							? "Criar cartão automaticamente"
							: investment
								? "Criar conta de renda fixa automaticamente"
								: "Criar conta automaticamente",
						special: true,
						value: CREATE_DESTINATION,
					},
					...(bound
						? [
								{
									label: accountLabel(bound),
									value: card ? bound.creditCard!.id : bound.id,
								},
							]
						: []),
				]}
				placeholder="Selecione conta ou cartão"
				value={destination}
			/>
			<ActionGroup>
				<Button disabled={pending} onClick={() => void save(destination)} size="sm">
					<LuSave />
					Salvar vínculo
				</Button>
				{binding && (
					<>
						<Button
							disabled={pending}
							onClick={() =>
								void save(
									binding.creditCardId ?? binding.financialAccountId!,
									!binding.paused,
								)
							}
							size="sm"
							variant="outline"
						>
							{binding.paused ? <LuPlay /> : <LuPause />}
							{binding.paused ? "Retomar" : "Pausar"}
						</Button>
						<Button
							disabled={pending}
							onClick={() => void save("none")}
							size="sm"
							variant="outline"
						>
							<LuUnplug />
							Desvincular
						</Button>
					</>
				)}
				<Button
					aria-expanded={showTransactions}
					onClick={() => setShowTransactions(shown => !shown)}
					size="sm"
					variant="outline"
				>
					<LuListChecks />
					{showTransactions ? "Ocultar transações" : "Ver transações"}
				</Button>
			</ActionGroup>
			{showTransactions && <RemoteTransactions accountId={account.id} connectionId={connection.id} />}
		</div>
	);
}
