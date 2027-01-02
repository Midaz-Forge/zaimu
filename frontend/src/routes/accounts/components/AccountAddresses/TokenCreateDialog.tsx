import { CryptoAssetForm, type CryptoAssetFormInput } from "@/components/crypto-assets";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import type { ChainToken } from "@/hooks/use-chain-sync";

const tokenCode = (symbol: string) =>
	symbol
		.toUpperCase()
		.replace(/[^A-Z0-9]/g, "")
		.slice(0, 12);

/** Creates the crypto asset the reviewed token stands for and settles the token in one action. */
export function TokenCreateDialog({
	onOpenChange,
	onSubmit,
	open,
	token,
}: {
	onOpenChange: (open: boolean) => void;
	onSubmit: (body: CryptoAssetFormInput) => Promise<void>;
	open: boolean;
	token: ChainToken;
}) {
	const code = tokenCode(token.symbol);
	const name = (token.name || token.symbol).trim().slice(0, 100);
	return (
		<Dialog onOpenChange={onOpenChange} open={open}>
			<DialogContent>
				<DialogHeader>
					<DialogTitle>Criar criptomoeda</DialogTitle>
					<DialogDescription>
						{token.symbol}
						{token.name && token.name !== token.symbol && ` · ${token.name}`}. Uma sugestão fica
						visível só para você até a revisão de um administrador. O símbolo não muda depois, e
						as casas decimais só podem aumentar.
					</DialogDescription>
				</DialogHeader>
				{open && (
					<CryptoAssetForm
						initial={{
							code: code.length >= 2 ? code : "",
							decimals: token.decimals,
							name,
							peg: "USD",
							source: "PEG",
						}}
						onCancel={() => onOpenChange(false)}
						onSubmit={async body => {
							await onSubmit(body);
							onOpenChange(false);
						}}
						submitLabel="Criar e lançar"
					/>
				)}
			</DialogContent>
		</Dialog>
	);
}
