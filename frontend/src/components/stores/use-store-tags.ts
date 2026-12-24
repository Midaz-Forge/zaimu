import { useRef } from "react";
import { addTagText } from "@/components/tags";

/**
 * Tags of a new entry after picking a store: the ones already chosen plus the store's global ones. Picking another
 * store takes back what the previous one added. Existing entries do not use this: their tags stay as they are.
 */
export function useStoreTags() {
	const added = useRef<string[]>([]);
	return (tags: string[], storeTags: string[]) => {
		const kept = tags.filter(tag => !added.current.includes(tag));
		const next = storeTags.reduce(addTagText, kept);
		added.current = next.slice(kept.length);
		return next;
	};
}
