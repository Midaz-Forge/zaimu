import { AdminPageLayout } from "../../components/AdminPageLayout";
import { YieldProfileCatalog } from "./YieldProfileCatalog";
import { YieldProfileProposalReview } from "./YieldProfileProposalReview";

export function AccountProfilesPage() {
	return (
		<AdminPageLayout
			description="Cadastre perfis de rendimento globais e revise as sugestões dos usuários."
			title="Perfis de conta"
		>
			<YieldProfileCatalog />
			<YieldProfileProposalReview />
		</AdminPageLayout>
	);
}
