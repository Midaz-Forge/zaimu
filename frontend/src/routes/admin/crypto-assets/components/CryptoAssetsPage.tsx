import { ActionGroup } from "@/components/ui/ActionGroup";
import { AdminPageLayout } from "../../components/AdminPageLayout";
import { CreateCryptoAssetDialog } from "./CreateCryptoAssetDialog";
import { CryptoAssetCatalog } from "./CryptoAssetCatalog";
import { CryptoAssetReviewQueue } from "./CryptoAssetReviewQueue";

export function CryptoAssetsPage() {
	return (
		<AdminPageLayout
			description="Edite as criptomoedas disponíveis, cadastre novas e revise sugestões dos usuários."
			title="Criptomoedas"
		>
			<ActionGroup>
				<CreateCryptoAssetDialog />
			</ActionGroup>
			<CryptoAssetCatalog />
			<CryptoAssetReviewQueue />
		</AdminPageLayout>
	);
}
