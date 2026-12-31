import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { LuStore, LuUnplug } from "react-icons/lu";
import { ActionGroup } from "@/components/ui/ActionGroup";
import { Button } from "@/components/ui/Button";
import { ConfirmActionButton } from "@/components/ui/ConfirmActionButton";
import { FormSection } from "@/components/ui/FormSection";
import { Skeleton } from "@/components/ui/Skeleton";
import { bankSyncKeys, useBankSyncOverview } from "@/hooks/use-bank-sync";
import { bankSyncApi } from "@/lib/api";
import { openExternalUrl } from "@/lib/open-external-url";
import { useCacheIdentity } from "@/lib/query-cache";
import {
	BankSyncLayout,
	ConnectBankForm,
	ConnectionsList,
	SyncPendenciesCard,
	SyncSearchActions,
} from "@/routes/bank-sync/components";
import type { PendingAuthorization } from "@/routes/bank-sync/components/types";
import { showToast, useAuthStore } from "@/stores";

export function BankSyncPage() {
	const authenticated = useAuthStore(s => s.isAuthenticated);
	const identity = useCacheIdentity();
	const overview = useBankSyncOverview({ watchPending: true });
	const client = useQueryClient();
	const [disconnecting, setDisconnecting] = useState(false);
	const [authorization, setAuthorization] = useState<PendingAuthorization | null>(null);
	const refresh = async () => {
		await client.invalidateQueries({ queryKey: bankSyncKeys.overview(identity) });
	};
	const finishBindings = async () => {
		await refresh();
		await bankSyncApi.sync(true);
		await client.invalidateQueries({ queryKey: bankSyncKeys.status(identity) });
	};
	const checkAuthorization = async (connectionId: string) => {
		try {
			client.setQueryData(
				bankSyncKeys.overview(identity),
				await bankSyncApi.refreshConnection(connectionId),
			);
		} catch (error) {
			showToast(
				error instanceof Error ? error.message : "Não foi possível verificar a autorização",
				"negative",
			);
		}
	};
	const connected = async (result: PendingAuthorization) => {
		setAuthorization(result);
		await refresh();
		if (!result.authorizeUrl) {
			showToast("Já existe um link ativo. Use Reautorizar para gerar outro.", "info");
			return;
		}
		showToast("Abra agora a autorização: o link expira em cerca de 1 minuto.", "info");
		try {
			await openExternalUrl(result.authorizeUrl);
		} catch {
			showToast("Não foi possível abrir o navegador. Use o botão de autorização.", "negative");
		}
	};
	if (!authenticated)
		return (
			<BankSyncLayout>
				<p>Entre em sua conta para conectar seus bancos.</p>
				<ActionGroup>
					<Button asChild>
						<Link to="/auth">Entrar</Link>
					</Button>
				</ActionGroup>
			</BankSyncLayout>
		);
	if (overview.isPending)
		return (
			<BankSyncLayout>
				<Skeleton className="h-32" />
				<Skeleton className="h-48" />
				<Skeleton className="h-48" />
			</BankSyncLayout>
		);
	if (overview.isError)
		return (
			<BankSyncLayout>
				<p role="alert">{overview.error.message}</p>
				<ActionGroup>
					<Button onClick={() => void overview.refetch()} variant="outline">
						Tentar novamente
					</Button>
				</ActionGroup>
			</BankSyncLayout>
		);
	const data = overview.data;
	const available = data.providers.filter(provider => provider.available);
	const servesCountry = data.providers.some(provider => provider.credentials);
	const countryName = data.country
		? (new Intl.DisplayNames(document.documentElement.lang || "pt-BR", { type: "region" }).of(
				data.country,
			) ?? data.country)
		: null;
	if (!available.length)
		return (
			<BankSyncLayout>
				<p>
					{servesCountry
						? "Sincronização bancária indisponível neste servidor."
						: countryName
							? `A sincronização bancária ainda não está disponível para ${countryName}. Ela depende de um provedor no país escolhido em Preferências.`
							: "Escolha seu país em Preferências para ver se a sincronização bancária está disponível."}
				</p>
			</BankSyncLayout>
		);
	return (
		<BankSyncLayout controls={data.connections.length > 0 ? <SyncSearchActions /> : undefined}>
			<div className="space-y-6">
				{/* As pendências ficam no topo, acessíveis sem rolar por conexões e lojas. */}
				{data.connections.length > 0 && (
					<section className="space-y-3">
						<h2 className="text-lg font-semibold">Pendências da sincronização</h2>
						<SyncPendenciesCard
							authorization={authorization}
							connections={data.connections}
							onChanged={refresh}
							onCheckAuthorization={checkAuthorization}
							onReauthorized={connected}
							providers={data.providers}
						/>
					</section>
				)}

				{data.connections.length ? (
					<section className="space-y-3">
						<h2 className="text-lg font-semibold">Conexões e destinos</h2>
						<ConnectionsList
							authorization={authorization}
							connections={data.connections}
							onCheckAuthorization={checkAuthorization}
							onReauthorized={connected}
							onSaved={finishBindings}
							providers={data.providers}
						/>
					</section>
				) : (
					/* Sem conexões: o formulário de conexão fica aberto (onboarding). */
					<section className="space-y-3">
						<h2 className="text-lg font-semibold">Conectar banco</h2>
						<ConnectBankForm onConnected={connected} providers={available} />
					</section>
				)}

				{data.connections.length > 0 && (
					<section className="space-y-3">
						<h2 className="text-lg font-semibold">Lojas não identificadas</h2>
						<p className="text-muted-foreground text-sm">
							Dê uma loja às compras em que o banco não informou nenhuma e crie regras para as
							próximas.
						</p>
						<ActionGroup>
							<Button asChild variant="outline">
								<Link to="/bank-sync/stores">
									<LuStore />
									Identificar lojas
								</Link>
							</Button>
						</ActionGroup>
					</section>
				)}

				{/* Com conexões existentes, o formulário de adicionar fica colapsível. */}
				{data.connections.length > 0 && (
					<FormSection
						collapsible
						defaultExpanded={false}
						summary="Adicionar uma nova conexão bancária"
						title="Conectar banco"
					>
						<ConnectBankForm onConnected={connected} providers={available} />
					</FormSection>
				)}

				{data.connections.length > 0 && (
					<ActionGroup className="ml-auto">
						<ConfirmActionButton
							confirmation="Desconectar todas as conexões e apagar vínculos? Histórico será preservado."
							confirmChildren={
								<>
									<LuUnplug />
									Confirmar
								</>
							}
							disabled={disconnecting}
							onConfirm={async () => {
								setDisconnecting(true);
								try {
									await bankSyncApi.disconnect();
									showToast(
										"Sincronização desconectada. Histórico preservado.",
										"positive",
									);
									await refresh();
								} catch (error) {
									showToast(
										error instanceof Error
											? error.message
											: "Não foi possível desconectar",
										"negative",
									);
								} finally {
									setDisconnecting(false);
								}
							}}
							variant="outline"
						>
							<LuUnplug />
							Desconectar sincronização
						</ConfirmActionButton>
					</ActionGroup>
				)}
			</div>
		</BankSyncLayout>
	);
}
