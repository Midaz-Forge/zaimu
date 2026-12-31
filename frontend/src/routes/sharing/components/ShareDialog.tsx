import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { CheckboxField } from "@/components/ui/CheckboxField";
import {
	Dialog,
	DialogBody,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/Dialog";
import { inputControlClassName } from "@/components/ui/input-styles";
import { RequiredMark } from "@/components/ui/RequiredMark";
import { useContactAction } from "@/hooks/use-contacts";
import { useDataShareAction } from "@/hooks/use-data-shares";
import type { DataShare } from "@/lib/api/data-shares";
import { toast } from "@/lib/toast";
import { draftsFromRules, isDraftComplete, newDraft, type RuleDraft, rulesFromDrafts } from "./rule-drafts";
import { ShareRulesEditor } from "./ShareRulesEditor";

/** Associate someone (optionally sharing data at once), share with an associated `person`, or edit an existing `share`. */
export function ShareDialog({
	onOpenChange,
	open,
	person,
	share,
}: {
	onOpenChange: (open: boolean) => void;
	open: boolean;
	person?: { email: string; name: string };
	share?: DataShare;
}) {
	const [email, setEmail] = useState("");
	const [drafts, setDrafts] = useState<RuleDraft[]>(() =>
		share ? draftsFromRules(share.rules) : [newDraft()],
	);
	const inviting = !share && !person;
	const [sharesData, setSharesData] = useState(!inviting);
	const action = useDataShareAction();
	const contactAction = useContactAction();
	const pending = action.isPending || contactAction.isPending;
	const complete = !sharesData || (drafts.length > 0 && drafts.every(isDraftComplete));
	const close = () => {
		onOpenChange(false);
		action.reset();
		contactAction.reset();
	};
	const callbacks = {
		onError: (error: Error) =>
			toast.error(error.message || "Não foi possível salvar o compartilhamento."),
		onSuccess: () => {
			toast.success(share ? "Regras atualizadas." : "Convite enviado.");
			setEmail("");
			close();
		},
	};
	return (
		<Dialog
			onOpenChange={value => {
				if (pending) return;
				if (value) setDrafts(share ? draftsFromRules(share.rules) : [newDraft()]);
				onOpenChange(value);
			}}
			open={open}
		>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>
						{share
							? `Regras para ${share.recipientName}`
							: person
								? `Compartilhar com ${person.name}`
								: "Adicionar conhecido"}
					</DialogTitle>
					<DialogDescription>
						{share
							? "As alterações valem imediatamente para quem já aceitou."
							: person
								? "A pessoa precisa aceitar o convite. Você pode encerrar o compartilhamento a qualquer momento."
								: "A pessoa precisa ter uma conta Zaimu com e-mail verificado e aceitar o convite. Depois disso, vocês podem registrar transferências um para o outro, e a sincronização bancária reconhece as que fizerem entre si."}
					</DialogDescription>
				</DialogHeader>
				<form
					className="flex min-h-0 flex-1 flex-col gap-6"
					onSubmit={event => {
						event.preventDefault();
						if (!complete) return;
						const recipientEmail = person?.email ?? email.trim();
						if (!sharesData) {
							contactAction.mutate({ email: recipientEmail, kind: "invite" }, callbacks);
							return;
						}
						const rules = rulesFromDrafts(drafts);
						action.mutate(
							share
								? { id: share.id, kind: "replaceRules", rules }
								: { kind: "create", recipientEmail, rules },
							callbacks,
						);
					}}
				>
					<DialogBody>
						<div className="space-y-5">
							{inviting && (
								<label className="grid gap-2">
									<span>
										E-mail da pessoa <RequiredMark />
									</span>
									<input
										autoComplete="email"
										className={`${inputControlClassName} placeholder:text-muted-foreground`}
										name="recipientEmail"
										onChange={event => setEmail(event.currentTarget.value)}
										placeholder="pessoa@exemplo.com"
										required
										type="email"
										value={email}
									/>
								</label>
							)}
							{inviting && (
								<CheckboxField
									checkboxProps={{
										checked: sharesData,
										onCheckedChange: checked => setSharesData(checked === true),
									}}
								>
									Compartilhar meus dados com esta pessoa
								</CheckboxField>
							)}
							{sharesData && <ShareRulesEditor drafts={drafts} onChange={setDrafts} />}
						</div>
					</DialogBody>
					<DialogFooter>
						<Button disabled={pending} onClick={close} type="button" variant="outline">
							Descartar
						</Button>
						<Button disabled={!complete || pending} type="submit">
							{share ? "Salvar" : "Enviar convite"}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
