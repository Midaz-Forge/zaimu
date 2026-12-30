import { type InfiniteData, useInfiniteQuery, useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ActionGroup } from "@/components/ui/ActionGroup";
import { Button } from "@/components/ui/Button";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { FormField } from "@/components/ui/FormField";
import { Skeleton } from "@/components/ui/Skeleton";
import { useDebouncedInput } from "@/hooks/use-debounced-input";
import { useUrlViewState } from "@/hooks/use-url-view-state";
import {
	getAdminAccess,
	getAdminUsers,
	type GetAdminUsersResponse,
	postAdminUsersByIdDemote,
	postAdminUsersByIdPromote,
} from "@/lib/api";
import { mutationCacheMeta } from "@/lib/mutation-cache";
import { useCacheIdentity } from "@/lib/query-cache";
import { isOwnerRole } from "@/lib/roles";
import { viewString } from "@/lib/view-state";
import { showToast, useAuthStore } from "@/stores";
import { AdminUserRow } from "./AdminUserRow";

const roleFilters = [
	{ label: "Todos os papéis", value: "" },
	{ label: "Administradores", value: "ADMIN" },
	{ label: "Proprietários", value: "OWNER" },
	{ label: "Usuários", value: "USER" },
];

export function AdminUsers() {
	const identity = useCacheIdentity();
	const userId = useAuthStore(state => state.user?.id);
	const [search, setSearch] = useUrlViewState("search", "", viewString);
	const [localSearch, setLocalSearch] = useDebouncedInput(search, setSearch);
	const [role, setRole] = useUrlViewState("role", "", viewString);
	const access = useQuery({
		queryFn: () => getAdminAccess({}).then(result => result.data),
		queryKey: ["admin-access", userId],
		retry: false,
	});
	const canManageRoles = isOwnerRole(access.data?.role);
	const query = useInfiniteQuery<
		GetAdminUsersResponse,
		Error,
		InfiniteData<GetAdminUsersResponse>,
		readonly unknown[],
		string | undefined
	>({
		enabled: identity !== null,
		getNextPageParam: page => (page.hasMore ? (page.nextCursor ?? undefined) : undefined),
		initialPageParam: undefined as string | undefined,
		queryFn: ({ pageParam }) =>
			getAdminUsers({
				query: {
					cursor: pageParam,
					limit: 50,
					role: role ? (role as "ADMIN" | "OWNER" | "USER") : undefined,
					search: search.trim() || undefined,
				},
			}).then(result => result.data),
		queryKey: ["admin-users", identity, role, search],
	});
	const [pending, setPending] = useState<string[]>([]);
	const changeRole = useMutation({
		meta: mutationCacheMeta("adminUser"),
		mutationFn: ({ id, nextRole }: { id: string; nextRole: "ADMIN" | "USER" }) =>
			(nextRole === "ADMIN"
				? postAdminUsersByIdPromote({ path: { id } })
				: postAdminUsersByIdDemote({ path: { id } })
			).then(result => result.data),
		onError: error => showToast(error.message, "negative"),
		onMutate: ({ id }) => setPending(current => [...current, id]),
		onSettled: (_data, _error, { id }) => setPending(current => current.filter(value => value !== id)),
		onSuccess: (_data, { nextRole }) => {
			showToast(
				nextRole === "ADMIN"
					? "Permissão administrativa concedida."
					: "Permissão administrativa removida.",
				"positive",
			);
		},
	});
	const users = query.data?.pages.flatMap(page => page.items) ?? [];
	const filtered = Boolean(search.trim() || role);
	const summary = query.isPending
		? "Carregando usuários..."
		: query.isError
			? "Usuários indisponíveis"
			: `${users.length}${query.hasNextPage ? "+" : ""} ${users.length === 1 ? "usuário" : "usuários"}`;

	return (
		<section className="bg-card grid gap-4 rounded-2xl border p-4 sm:p-6">
			<div className="flex flex-wrap items-baseline justify-between gap-2">
				<h2 className="text-lg font-semibold">Contas cadastradas</h2>
				<p className="text-muted-foreground text-sm">{summary}</p>
			</div>
			<div className="grid gap-3 sm:grid-cols-[1fr_220px]">
				<FormField
					id="admin-user-search"
					label="Buscar por nome ou e-mail"
					name="admin-user-search"
					onChange={event => setLocalSearch(event.currentTarget.value)}
					placeholder="Ex: pessoa@exemplo.com"
					type="text"
					value={localSearch}
				/>
				<CustomSelect
					label="Papel"
					onValueChange={setRole}
					options={roleFilters}
					placeholder="Todos os papéis"
					sortOptions={false}
					value={role}
				/>
			</div>
			{query.isPending ? (
				<div className="space-y-3">
					{[0, 1, 2].map(id => (
						<Skeleton className="h-24 w-full rounded-xl" key={id} />
					))}
				</div>
			) : !query.data ? (
				<div className="space-y-3">
					<p role="alert">{query.error?.message ?? "Não foi possível carregar os usuários."}</p>
					<ActionGroup>
						<Button onClick={() => void query.refetch()} variant="outline">
							Tentar novamente
						</Button>
					</ActionGroup>
				</div>
			) : (
				<>
					{users.length === 0 ? (
						<p className="text-muted-foreground text-sm">
							{filtered ? "Nenhum usuário encontrado." : "Nenhum usuário cadastrado."}
						</p>
					) : (
						<div className="space-y-3">
							{users.map(user => (
								<AdminUserRow
									canManageRoles={canManageRoles}
									key={user.id}
									onRoleChange={(id, nextRole) => changeRole.mutate({ id, nextRole })}
									pending={pending.includes(user.id)}
									user={user}
								/>
							))}
						</div>
					)}
					{query.isFetchNextPageError && (
						<div className="space-y-2">
							<p role="alert">{query.error?.message}</p>
							<ActionGroup>
								<Button onClick={() => void query.fetchNextPage()} variant="outline">
									Tentar novamente
								</Button>
							</ActionGroup>
						</div>
					)}
					{query.hasNextPage && !query.isFetchNextPageError && (
						<ActionGroup>
							<Button
								disabled={query.isFetchingNextPage}
								onClick={() => void query.fetchNextPage()}
								variant="outline"
							>
								{query.isFetchingNextPage ? "Carregando..." : "Carregar mais"}
							</Button>
						</ActionGroup>
					)}
				</>
			)}
		</section>
	);
}
