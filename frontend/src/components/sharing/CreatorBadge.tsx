import { AppBadge } from "@/components/ui/AppBadge";
import { useOwnerAccent } from "./use-owner-accent";
import { useOwnerName } from "./use-owner-name";

/** Marks an entry created by another Zaimu user. */
export function CreatorBadge({
	creatorId,
	creatorName,
	readOnly,
}: {
	creatorId: string;
	creatorName?: string | null;
	readOnly: boolean;
}) {
	const name = useOwnerName(creatorId, creatorName ?? undefined);
	const accent = useOwnerAccent();
	return (
		<AppBadge className={accent(creatorId).badge} variant="outline">
			<span className="truncate">{name}</span>
			<span className="sr-only">{readOnly ? "somente leitura" : "pode editar"}</span>
		</AppBadge>
	);
}
