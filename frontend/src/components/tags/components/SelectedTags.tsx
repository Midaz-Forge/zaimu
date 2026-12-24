import { LuTags } from "react-icons/lu";
import { AppBadge } from "@/components/ui/AppBadge";

export function SelectedTags({
	placeholder = "Selecione ou crie tags",
	tags,
}: {
	placeholder?: string;
	tags: string[];
}) {
	if (!tags.length)
		return (
			<span className="text-muted-foreground flex items-center gap-2">
				<LuTags /> {placeholder}
			</span>
		);
	const selected = tags.toSorted((a, b) => a.localeCompare(b, "pt-BR", { sensitivity: "base" }));
	return (
		<>
			{selected.map(tag => (
				<AppBadge className="max-w-40" key={tag} variant="secondary">
					<span className="truncate">{tag}</span>
				</AppBadge>
			))}
		</>
	);
}
