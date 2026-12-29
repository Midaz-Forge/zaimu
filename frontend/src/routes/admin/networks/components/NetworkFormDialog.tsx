import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/Button";
import {
	Dialog,
	DialogBody,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "@/components/ui/Dialog";
import { FormField } from "@/components/ui/FormField";
import { useDebouncedInput } from "@/hooks/use-debounced-input";
import { patchCryptoNetworksById, postCryptoNetworks } from "@/lib/api";
import { captureCacheMutation, invalidateMutationCache, mutationCacheMeta } from "@/lib/mutation-cache";
import { showToast } from "@/stores";
import { NetworkRuleFields, type NetworkRules } from "./NetworkRuleFields";
import type { AdminNetwork } from "./types";

function NetworkForm({
	network,
	networks,
	onClose,
}: {
	network?: AdminNetwork;
	networks: AdminNetwork[];
	onClose: () => void;
}) {
	const queryClient = useQueryClient();
	const [name, setName] = useDebouncedInput(network?.name ?? "", () => undefined);
	const [rules, setRules] = useState<NetworkRules>({
		allowedAssetCodes: network?.allowedAssetCodes ?? [],
		allowedDestinationIds: network?.allowedDestinationIds ?? [],
	});
	const [pending, setPending] = useState(false);
	return (
		<form
			className="contents"
			onSubmit={event => {
				event.preventDefault();
				const start = captureCacheMutation();
				const body = { name: name.trim() };
				setPending(true);
				void (
					network
						? patchCryptoNetworksById({ body: { ...body, ...rules }, path: { id: network.id } })
						: postCryptoNetworks({ body })
				)
					.then(result => result.data)
					.then(async () => {
						await invalidateMutationCache(queryClient, start, mutationCacheMeta("network"));
						showToast(network ? "Rede atualizada" : "Rede criada", "positive");
						onClose();
					})
					.catch(error => showToast(error.message, "negative"))
					.finally(() => setPending(false));
			}}
		>
			<DialogBody>
				<FormField
					id="network-name"
					label="Nome da rede"
					maxLength={100}
					name="network-name"
					onChange={event => setName(event.currentTarget.value)}
					placeholder="Ex: Ethereum"
					required
					type="text"
					value={name}
				/>
				{network && (
					<NetworkRuleFields
						network={network}
						networks={networks}
						onChange={setRules}
						rules={rules}
					/>
				)}
			</DialogBody>
			<DialogFooter>
				<Button disabled={pending} onClick={onClose} type="button" variant="outline">
					Descartar
				</Button>
				<Button disabled={pending || !name.trim()} type="submit">
					Salvar
				</Button>
			</DialogFooter>
		</form>
	);
}

/** Admin dialog to create a network or edit its name and restrictions; changes publish immediately. */
export function NetworkFormDialog({
	network,
	networks = [],
	trigger,
}: {
	network?: AdminNetwork;
	networks?: AdminNetwork[];
	trigger: ReactNode;
}) {
	const [open, setOpen] = useState(false);
	return (
		<Dialog onOpenChange={setOpen} open={open}>
			<DialogTrigger asChild>{trigger}</DialogTrigger>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>{network ? `Editar rede - ${network.name}` : "Criar rede"}</DialogTitle>
					<DialogDescription>
						As mudanças valem para todos os usuários assim que forem salvas.
					</DialogDescription>
				</DialogHeader>
				{open && <NetworkForm network={network} networks={networks} onClose={() => setOpen(false)} />}
			</DialogContent>
		</Dialog>
	);
}
