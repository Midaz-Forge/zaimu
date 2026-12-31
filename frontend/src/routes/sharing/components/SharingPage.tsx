import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { LuUserPlus, LuUsers } from "react-icons/lu";
import { z } from "zod";
import { ActionGroup } from "@/components/ui/ActionGroup";
import { Button } from "@/components/ui/Button";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { Skeleton } from "@/components/ui/Skeleton";
import { useContacts } from "@/hooks/use-contacts";
import { useDataShares } from "@/hooks/use-data-shares";
import { useUrlViewState } from "@/hooks/use-url-view-state";
import { useAuthStore } from "@/stores/auth";
import {
	associatedPeople,
	matchesPeopleFilter,
	type PeopleFilter,
	peopleFilterLabels,
	peopleFilters,
} from "./people";
import { PersonCard } from "./PersonCard";
import { ShareDialog } from "./ShareDialog";

export function SharingPage() {
	const authenticated = useAuthStore(state => state.isAuthenticated);
	const userId = useAuthStore(state => state.user?.id);
	const shares = useDataShares();
	const contacts = useContacts();
	const [filter, setFilter] = useUrlViewState<PeopleFilter>("people", "all", z.enum(peopleFilters));
	const [inviting, setInviting] = useState(false);
	const header = (
		<PageHeader
			backTo="/more"
			description="Registre transferências com quem você conhece e escolha com quem compartilhar seus dados."
			title="Conhecidos"
		/>
	);
	if (!authenticated)
		return (
			<div className="mx-auto w-full max-w-3xl space-y-6 p-4 lg:py-10">
				{header}
				<p>Entre em sua conta Zaimu para adicionar conhecidos e compartilhar dados.</p>
				<ActionGroup>
					<Button asChild>
						<Link to="/auth">Entrar</Link>
					</Button>
				</ActionGroup>
			</div>
		);
	const people = associatedPeople(contacts.data ?? [], shares.data ?? [], userId);
	const visible = people.filter(person => matchesPeopleFilter(person, filter));
	return (
		<div className="mx-auto w-full max-w-3xl space-y-8 p-4 lg:py-10">
			{header}
			<ActionGroup>
				<Button onClick={() => setInviting(true)}>
					<LuUserPlus /> Adicionar conhecido
				</Button>
			</ActionGroup>
			{inviting && <ShareDialog onOpenChange={setInviting} open={inviting} />}
			{shares.isPending || contacts.isPending ? (
				<div className="grid gap-3">
					<Skeleton className="h-16 w-full" />
					<Skeleton className="h-40 w-full" />
					<Skeleton className="h-40 w-full" />
				</div>
			) : shares.isError || contacts.isError ? (
				<div role="alert">
					<p>Não foi possível carregar seus conhecidos.</p>
					<Button
						onClick={() => {
							void shares.refetch();
							void contacts.refetch();
						}}
						variant="outline"
					>
						Tentar novamente
					</Button>
				</div>
			) : people.length ? (
				<div className="space-y-4">
					<div className="max-w-xs">
						<CustomSelect
							autoSelectSingle={false}
							label="Compartilhamento"
							onValueChange={value => {
								if (peopleFilters.includes(value as PeopleFilter))
									setFilter(value as PeopleFilter);
							}}
							options={peopleFilters.map(value => ({
								label: peopleFilterLabels[value],
								value,
							}))}
							placeholder="Todos"
							sortOptions={false}
							value={filter}
						/>
					</div>
					{visible.length ? (
						<ul aria-label="Conhecidos" className="grid gap-3">
							{visible.map(person => (
								<PersonCard key={person.id} person={person} />
							))}
						</ul>
					) : (
						<p className="text-muted-foreground text-sm">Ninguém neste filtro.</p>
					)}
				</div>
			) : (
				<EmptyState
					description="Adicione alguém pelo e-mail para registrar transferências entre vocês e, se quiser, compartilhar dados."
					icon={<LuUsers className="size-6" />}
					title="Você ainda não tem conhecidos"
				/>
			)}
		</div>
	);
}
