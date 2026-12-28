import type { InstitutionProfileRules } from "@zaimu/finance/institution-card-rules";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import {
	Dialog,
	DialogBody,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/Dialog";
import { FormSection } from "@/components/ui/FormSection";
import { DebouncedTextField } from "./DebouncedTextField";
import { institutionDefaults } from "./profile-rules";
import { ProfileCardRulesSection } from "./ProfileCardRulesSection";
import { ProfileCashbackRulesSection } from "./ProfileCashbackRulesSection";
import { ProfileInvoiceSection } from "./ProfileInvoiceSection";
import { ProfileLoanRulesSection } from "./ProfileLoanRulesSection";
import { ProfilePolicies } from "./ProfilePolicies";
import { profileNameProblem, renameProfile } from "./proposal";
import type { ExistingProfile, InstitutionFormState } from "./types";

export interface ProfileTarget {
	/** Id of an existing profile; absent for one created in this edit. */
	id?: string;
	/** Key of a profile created in this edit. */
	key?: string;
	name: string;
}

/**
 * Submodal that edits what one profile changes in the institution rules. Changes go straight to the form
 * state, except the name, applied on close once valid; discarding restores what the profile had on opening.
 */
export function ProfileDialog({
	disabled,
	institutionId,
	offersCards,
	offersYield,
	onChange,
	onClose,
	profiles,
	state,
	target,
}: {
	disabled: boolean;
	institutionId?: string;
	offersCards: boolean;
	offersYield: boolean;
	onChange: (patch: Partial<InstitutionFormState>) => void;
	onClose: () => void;
	profiles: ExistingProfile[];
	state: InstitutionFormState;
	target: ProfileTarget;
}) {
	const [snapshot] = useState(() => ({
		newProfiles: state.newProfiles,
		policies: state.policies,
		profileRules: state.profileRules,
		removedPolicies: state.removedPolicies,
	}));
	const existing = profiles.find(profile => profile.id === target.id);
	const created = state.newProfiles.find(profile => profile.key === target.key);
	const savedName = (existing ?? created)?.name ?? target.name;
	const [name, setName] = useState(savedName);
	const [nameError, setNameError] = useState("");
	const applyName = () => {
		const problem = profileNameProblem(
			name,
			[
				...profiles.filter(profile => profile !== existing),
				...state.newProfiles.filter(profile => profile !== created),
			].map(profile => profile.name),
		);
		if (!problem && name.trim() !== savedName) onChange(renameProfile(state, target, name.trim()));
		return problem;
	};
	const rules: InstitutionProfileRules | null = existing
		? existing.id in state.profileRules
			? state.profileRules[existing.id]!
			: existing.creditCardRules
		: (created?.rules ?? null);
	const setRules = (next: InstitutionProfileRules | null) => {
		if (existing) onChange({ profileRules: { ...state.profileRules, [existing.id]: next } });
		else if (created)
			onChange({
				newProfiles: state.newProfiles.map(profile =>
					profile.key === created.key ? { ...profile, rules: next } : profile,
				),
			});
	};
	const section = { disabled, institution: institutionDefaults(state), onChange: setRules, rules };
	return (
		<Dialog
			onOpenChange={open => {
				if (open) return;
				applyName();
				onClose();
			}}
			open
		>
			<DialogContent className="sm:max-w-3xl">
				<DialogHeader>
					<DialogTitle>Perfil {savedName}</DialogTitle>
					<DialogDescription>
						Cada regra segue o padrão da instituição até você escolher outro valor para este
						perfil. Nada vale até a edição inteira ser salva.
					</DialogDescription>
				</DialogHeader>
				<DialogBody>
					<DebouncedTextField
						disabled={disabled}
						error={nameError}
						id="institution-form-profile-name"
						label="Nome do perfil"
						maxLength={100}
						name="profile-name"
						onValueChange={value => {
							setName(value);
							setNameError("");
						}}
						placeholder="Ex: Meli+"
						required
						value={name}
					/>
					{offersCards && (
						<>
							<ProfileInvoiceSection {...section} />
							<ProfileCardRulesSection {...section} />
						</>
					)}
					<ProfileCashbackRulesSection {...section} />
					<ProfileLoanRulesSection {...section} />
					{offersYield && (
						<FormSection summary="Faixas e períodos do perfil" title="Políticas de rendimento">
							<ProfilePolicies
								disabled={disabled}
								groupKey={existing ? `id:${existing.id}` : `name:${savedName.trim()}`}
								institutionId={institutionId}
								onChange={onChange}
								profiles={profiles}
								state={state}
							/>
						</FormSection>
					)}
				</DialogBody>
				<DialogFooter>
					<Button
						onClick={() => {
							onChange(snapshot);
							onClose();
						}}
						type="button"
						variant="outline"
					>
						Descartar
					</Button>
					<Button
						disabled={disabled}
						onClick={() => {
							const problem = applyName();
							setNameError(problem);
							if (!problem) onClose();
						}}
						type="button"
					>
						Salvar
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
