import { LuNetwork } from "react-icons/lu";
import { InstitutionLogo } from "@/components/institution-logo";

export function NetworkIcon({ iconUrl }: { iconUrl?: string | null }) {
	return (
		<InstitutionLogo
			className="text-muted-foreground size-5"
			fallback={LuNetwork}
			logoClassName="rounded-full"
			logoUrl={iconUrl}
		/>
	);
}
