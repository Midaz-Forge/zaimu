import type { ReactNode } from "react";
import { policyPeriod, policyScope, policyTiers } from "@/components/institution-form";
import { Button } from "@/components/ui/Button";
import type { GetFinancialInstitutionsReviewCatalogByIdMergePreviewResponse } from "@/lib/api";
import { conflictTitle, conflictValueLabel, type PolicySnapshot } from "./merge-conflict-display";

export type InstitutionMergeConflict =
	GetFinancialInstitutionsReviewCatalogByIdMergePreviewResponse["conflicts"][number];

function PolicySnapshotView({ policy }: { policy: PolicySnapshot }) {
	return (
		<span className="grid gap-0.5 whitespace-normal">
			<span className="font-medium">
				{policy.profileName ? `${policy.profileName} - ` : ""}
				{policyScope(policy as never)}
			</span>
			<span>{policyPeriod(policy as never)}</span>
			{policyTiers(policy as never).map(line => (
				<span key={line}>{line}</span>
			))}
		</span>
	);
}

function ConflictChoice({
	children,
	label,
	onClick,
	selected,
}: {
	children: ReactNode;
	label: string;
	onClick: () => void;
	selected: boolean;
}) {
	return (
		<Button
			aria-pressed={selected}
			className="h-auto min-h-11 w-full min-w-0 cursor-pointer justify-start rounded-xl px-3 py-2 text-left text-xs leading-5 whitespace-normal sm:text-sm"
			onClick={onClick}
			type="button"
			variant={selected ? "default" : "outline"}
		>
			<span className="grid min-w-0 gap-1 break-words whitespace-normal">
				<span className="font-semibold">{label}</span>
				<span className="grid gap-1 font-normal break-words whitespace-normal">{children}</span>
			</span>
		</Button>
	);
}

export function MergeConflictRow({
	conflict,
	onResolve,
	resolution,
	sourceName,
	targetName,
}: {
	conflict: InstitutionMergeConflict;
	onResolve: (resolution: "SOURCE" | "TARGET") => void;
	resolution?: "SOURCE" | "TARGET";
	sourceName: string;
	targetName: string;
}) {
	const policy = conflict.kind === "POLICY";
	return (
		<fieldset className="grid min-w-0 gap-2 rounded-xl border p-3">
			<legend className="px-1 font-medium">{conflictTitle(conflict.key, conflict.kind)}</legend>
			<div className="grid min-w-0 gap-2 sm:grid-cols-2">
				<ConflictChoice
					label={`Origem - ${sourceName}`}
					onClick={() => onResolve("SOURCE")}
					selected={resolution === "SOURCE"}
				>
					{policy ? (
						<PolicySnapshotView policy={conflict.source as PolicySnapshot} />
					) : (
						conflictValueLabel(conflict, conflict.source)
					)}
				</ConflictChoice>
				<ConflictChoice
					label={`Destino - ${targetName}`}
					onClick={() => onResolve("TARGET")}
					selected={resolution === "TARGET"}
				>
					{policy
						? ((conflict.target as PolicySnapshot[]) ?? []).map((item, index) => (
								<PolicySnapshotView key={index} policy={item} />
							))
						: conflictValueLabel(conflict, conflict.target)}
				</ConflictChoice>
			</div>
		</fieldset>
	);
}
