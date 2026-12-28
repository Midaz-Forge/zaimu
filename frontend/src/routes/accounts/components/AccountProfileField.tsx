import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { LuPlus } from "react-icons/lu";
import { Button } from "@/components/ui/Button";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { getFinancialInstitutionsByIdProfiles } from "@/lib/api";
import { useCacheIdentity } from "@/lib/query-cache";
import { useAuthStore } from "@/stores/auth";
import { yieldProfileSummary } from "./yield-profile-summary";
import { yieldProfilesQuery } from "./yield-profiles";
import { YieldProfileDialog } from "./YieldProfileDialog";

const DEFAULT = "default";

/** Profile a new account starts with; an empty value follows the default yield rule. */
export function AccountProfileField({
	institution,
	onValueChange,
	value,
}: {
	institution?: { id: string; name: string };
	onValueChange: (profileId: string) => void;
	value: string;
}) {
	const identity = useCacheIdentity();
	const userId = useAuthStore(state => state.user?.id);
	const [creating, setCreating] = useState(false);
	const personal = useQuery(yieldProfilesQuery(identity!));
	const institutional = useQuery({
		enabled: Boolean(institution),
		queryFn: () =>
			getFinancialInstitutionsByIdProfiles({ path: { id: institution!.id } }).then(
				result => result.data,
			),
		queryKey: ["institution-profiles", userId, institution?.id],
	});
	const failed = personal.isError || institutional.isError;
	return (
		<div className="grid gap-3">
			<CustomSelect
				error={failed ? "Não foi possível carregar os perfis. Tente novamente." : undefined}
				isLoading={personal.isPending || (Boolean(institution) && institutional.isPending)}
				label="Perfil da conta"
				onRetry={() => {
					void personal.refetch();
					if (institution) void institutional.refetch();
				}}
				onValueChange={next => onValueChange(next === DEFAULT ? "" : next)}
				options={[
					{ label: "Padrão", special: true, value: DEFAULT },
					...(institutional.data ?? [])
						.filter(profile => !profile.isDefault)
						.map(profile => ({ label: profile.name, value: profile.id })),
					...(personal.data ?? [])
						.filter(
							profile =>
								profile.institutionId === null || profile.institutionId === institution?.id,
						)
						.map(profile => ({
							label: `${profile.name} (${yieldProfileSummary(profile)})`,
							value: profile.id,
						})),
				]}
				placeholder="Padrão"
				value={value || DEFAULT}
			/>
			<div className="flex flex-wrap items-center justify-between gap-3">
				<p className="text-muted-foreground min-w-0 flex-1 basis-56 text-xs">
					Vale a partir de hoje e pode mudar por período depois. O padrão segue a regra abaixo ou a
					da instituição.
				</p>
				<Button onClick={() => setCreating(true)} size="sm" type="button" variant="outline">
					<LuPlus /> Novo perfil
				</Button>
			</div>
			{creating && (
				<YieldProfileDialog
					institution={institution}
					onClose={() => setCreating(false)}
					onSaved={profile => onValueChange(profile.id)}
				/>
			)}
		</div>
	);
}
