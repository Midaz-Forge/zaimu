import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
	Dialog,
	DialogBody,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/Dialog";
import { Skeleton } from "@/components/ui/Skeleton";
import {
	type FinancialAccount,
	getFinancialAccountsByIdProfiles,
	putFinancialAccountsByIdProfilePeriods,
} from "@/lib/api";
import { runBackgroundModalAction } from "@/lib/background-modal-actions";
import { getFinancialAccountDisplayName } from "@/lib/financial-account";
import { queryKeys, useCacheIdentity } from "@/lib/query-cache";
import { useAuthStore } from "@/stores/auth";
import { AccountProfileSuggestions } from "./AccountProfileSuggestions";
import { ProfilePeriodsEditor } from "./ProfilePeriodsEditor";

/** Periods in which an account follows a profile instead of its default yield rule. */
export function AccountProfileDialog({
	account,
	onOpenChange,
	open,
}: {
	account: FinancialAccount;
	onOpenChange: (open: boolean) => void;
	open: boolean;
}) {
	const client = useQueryClient();
	const identity = useCacheIdentity();
	const guest = useAuthStore(state => state.isGuestMode);
	const owned = account.access === undefined || account.access === "OWNER";
	const timeline = useQuery({
		enabled: open && !guest,
		queryFn: () =>
			getFinancialAccountsByIdProfiles({ path: { id: account.id } }).then(result => result.data),
		queryKey: [...queryKeys.accounts.all(identity!), "profiles", account.id],
	});
	const close = () => onOpenChange(false);
	return (
		<Dialog onOpenChange={onOpenChange} open={open}>
			<DialogContent className="sm:max-w-lg">
				<DialogHeader>
					<DialogTitle>Perfil de {getFinancialAccountDisplayName(account)}</DialogTitle>
					<DialogDescription>
						Escolha o perfil de cada período. Fora deles vale o rendimento padrão da conta. Salvar
						recalcula o rendimento desde o primeiro dia alterado.
					</DialogDescription>
				</DialogHeader>
				{guest ? (
					<DialogBody>
						<p>Perfis de conta exigem conexão e conta do Zaimu.</p>
					</DialogBody>
				) : timeline.isPending ? (
					<DialogBody>
						<div className="space-y-3">
							<Skeleton className="h-20 w-full" />
							<Skeleton className="h-20 w-full" />
						</div>
					</DialogBody>
				) : timeline.isError ? (
					<DialogBody>
						<p role="alert">{timeline.error.message}</p>
					</DialogBody>
				) : (
					<ProfilePeriodsEditor
						history={timeline.data.history}
						// Only a saved timeline resets the draft: creating a profile keeps the unsaved periods.
						key={JSON.stringify(timeline.data.history)}
						onCancel={close}
						onSave={periods =>
							runBackgroundModalAction({
								cache: { client, operations: ["account"] },
								close,
								conflictKey: `account-periods:${account.id}`,
								failureMessage: "Não foi possível salvar os períodos de perfil.",
								loadingMessage: "Salvando períodos e recalculando rendimento...",
								recovery: {
									entityId: account.id,
									kind: `account-periods:${account.id}`,
									payload: {},
								},
								run: () =>
									putFinancialAccountsByIdProfilePeriods({
										body: { periods },
										path: { id: account.id },
									}).then(result => result.data),
								successMessage: "Períodos de perfil salvos.",
							})
						}
						profiles={timeline.data.profiles}
					>
						{owned && (
							<AccountProfileSuggestions institution={account.institution ?? undefined} />
						)}
						<h3 className="font-medium">Períodos</h3>
					</ProfilePeriodsEditor>
				)}
			</DialogContent>
		</Dialog>
	);
}
