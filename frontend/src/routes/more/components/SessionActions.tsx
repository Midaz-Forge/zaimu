import { useMutation } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { LuCloudUpload, LuLogOut, LuRefreshCw } from "react-icons/lu";
import { ActionGroup } from "@/components/ui/ActionGroup";
import { Button } from "@/components/ui/Button";
import { CatSpinner } from "@/components/ui/ZaimuLoader";
import { dataService } from "@/lib/dataService";
import { showToast, useAuthStore } from "@/stores";

/** Sync and sign-out, or account creation for guests: the phone layout has no other place for them. */
export function SessionActions() {
	const navigate = useNavigate();
	const isAuthenticated = useAuthStore(state => state.isAuthenticated);
	const isGuestMode = useAuthStore(state => state.isGuestMode);
	const logout = useAuthStore(state => state.logout);
	const sync = useMutation({
		mutationFn: async () => {
			const { errors } = await dataService.sync.syncAll();
			if (errors.length) throw new Error(errors[0]);
		},
		onError: () => showToast("Não foi possível sincronizar os dados.", "negative"),
		onSuccess: () => showToast("Dados sincronizados", "positive"),
	});
	const signOut = useMutation({
		mutationFn: async () => {
			await logout();
			const state = useAuthStore.getState();
			if (state.error) throw new Error(state.error);
			// Another account of this device took over: its local data stays.
			if (state.isAuthenticated) {
				showToast("Conta encerrada.", "info");
				return;
			}
			await dataService.sync.clearLocalData();
			await navigate({ to: "/auth" });
		},
		onError: error => showToast(error.message || "Não foi possível sair.", "negative"),
	});

	if (!isAuthenticated && !isGuestMode) return null;
	return (
		<ActionGroup>
			{isAuthenticated ? (
				<Button disabled={sync.isPending} onClick={() => sync.mutate()} variant="outline">
					{sync.isPending ? <CatSpinner /> : <LuRefreshCw />}
					{sync.isPending ? "Sincronizando…" : "Sincronizar dados"}
				</Button>
			) : (
				<Button asChild variant="outline">
					<Link to="/auth">
						<LuCloudUpload /> Criar conta para sincronizar
					</Link>
				</Button>
			)}
			<Button disabled={signOut.isPending} onClick={() => signOut.mutate()} variant="destructive">
				<LuLogOut /> {isAuthenticated ? "Sair" : "Sair do modo convidado"}
			</Button>
		</ActionGroup>
	);
}
