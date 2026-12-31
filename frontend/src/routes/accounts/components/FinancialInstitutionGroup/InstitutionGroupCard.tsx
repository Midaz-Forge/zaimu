import type { ReactNode } from "react";
import { LuList } from "react-icons/lu";
import { PreferredMoneyAmount } from "@/components/currency/PreferredMoneyAmount";
import { OwnerBadge } from "@/components/sharing";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import { cn } from "@/lib/utils";
import { InstitutionAccountsPreview } from "./InstitutionAccountsPreview";
import { InstitutionBrandTile } from "./InstitutionBrandTile";
import type { InstitutionGroupSummary } from "./types";

/** Desktop card of an institution: brand, account count, total, first accounts and its actions. */
export function InstitutionGroupCard({
	actions,
	create,
	group,
	onOpen,
}: {
	actions: ReactNode;
	create: ReactNode;
	group: InstitutionGroupSummary;
	onOpen: () => void;
}) {
	const { accounts, balances, institution, sharedOwner, title } = group;
	return (
		<Card
			className={cn(
				"relative min-w-0 gap-4 overflow-visible rounded-[24px] p-5 transition hover:-translate-y-0.5 hover:border-white/16",
				sharedOwner && `border-l-[3px] ${sharedOwner.stripe}`,
			)}
			role="article"
			variant="glass"
		>
			<div className="flex items-start gap-3">
				<InstitutionBrandTile institution={institution} size={46} />
				<div className="flex min-w-0 flex-1 flex-col gap-1.5">
					<h2 className="m-0 truncate text-[17px] font-extrabold tracking-[-0.01em] text-[#f4f4f8]">
						{title}
					</h2>
					<div className="flex flex-wrap gap-[5px]">
						<Chip>
							{accounts.length} {accounts.length === 1 ? "conta" : "contas"}
						</Chip>
						{sharedOwner ? (
							<OwnerBadge
								access={sharedOwner.access}
								className="h-6 rounded-full text-[11.5px]"
								ownerId={sharedOwner.ownerId}
							/>
						) : null}
					</div>
				</div>
				{actions ? <div className="relative flex shrink-0 gap-1.5">{actions}</div> : null}
			</div>
			<div className="flex flex-col gap-[3px]">
				<p className="m-0 text-xs text-[#8b8b9e]">Saldos</p>
				<p className="m-0 text-[27px] font-extrabold tracking-[-0.03em] text-[#f4f4f8] tabular-nums">
					<PreferredMoneyAmount highlightNegative values={balances} />
				</p>
			</div>
			<InstitutionAccountsPreview accounts={accounts} />
			<div className={cn("mt-auto grid gap-2", create ? "grid-cols-2" : "grid-cols-1")}>
				{create}
				<Button className="h-10 text-[13.5px]" onClick={onOpen} size="xl" variant="accent">
					<LuList aria-hidden="true" />
					Ver contas
				</Button>
			</div>
		</Card>
	);
}
