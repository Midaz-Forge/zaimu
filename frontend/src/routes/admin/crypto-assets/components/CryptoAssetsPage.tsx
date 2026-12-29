import { ActionGroup } from "@/components/ui/ActionGroup";
import { AdminPageLayout } from "../../components/AdminPageLayout";
import { CreateCryptoAssetDialog } from "./CreateCryptoAssetDialog";
import { CryptoAssetCatalog } from "./CryptoAssetCatalog";

export function CryptoAssetsPage() {
	return (
		<AdminPageLayout
			description="Edite as criptomoedas disponíveis e cadastre novas, com ou sem cotação de mercado."
			title="Criptomoedas"
		>
			<ActionGroup>
				<CreateCryptoAssetDialog />
			</ActionGroup>
			<CryptoAssetCatalog />
		</AdminPageLayout>
	);
}
