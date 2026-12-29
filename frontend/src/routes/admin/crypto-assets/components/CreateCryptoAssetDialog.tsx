import { LuPlus } from "react-icons/lu";
import { Button } from "@/components/ui/Button";
import { CryptoAssetFormDialog } from "./CryptoAssetFormDialog";

export function CreateCryptoAssetDialog() {
	return (
		<CryptoAssetFormDialog
			trigger={
				<Button>
					<LuPlus />
					Criar criptomoeda
				</Button>
			}
		/>
	);
}
