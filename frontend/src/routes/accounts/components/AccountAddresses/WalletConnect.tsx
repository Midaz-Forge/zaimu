import { isTauri } from "@tauri-apps/api/core";
import { useState } from "react";
import { LuWallet } from "react-icons/lu";
import { Button } from "@/components/ui/Button";
import {
	type DiscoveredWallet,
	discoverWallets,
	walletConnectError,
	type WalletConnection,
} from "@/lib/wallet-connect";
import { showToast } from "@/stores";

const kindLabel = { evm: "EVM", solana: "Solana" } as const;

/** Connects a wallet installed in the browser and hands its addresses and networks to the address form. */
export function WalletConnect({ onConnected }: { onConnected: (connection: WalletConnection) => void }) {
	const [wallets, setWallets] = useState<DiscoveredWallet[] | null>(null);
	const [connecting, setConnecting] = useState(false);

	const connect = async (wallet: DiscoveredWallet) => {
		setConnecting(true);
		try {
			const connection = await wallet.connect();
			if (!connection.addresses.length) {
				showToast("A carteira não retornou nenhum endereço.", "negative");
				return;
			}
			setWallets(null);
			onConnected(connection);
			showToast("Carteira conectada.", "positive");
		} catch (error) {
			showToast(walletConnectError(error), "negative");
		} finally {
			setConnecting(false);
		}
	};

	const discover = async () => {
		if (isTauri()) {
			showToast(
				"Conectar carteira do navegador não funciona no app desktop. Informe o endereço manualmente.",
				"info",
			);
			return;
		}
		setConnecting(true);
		try {
			const found = await discoverWallets();
			if (!found.length) {
				setWallets(null);
				showToast("Nenhuma carteira compatível encontrada neste navegador.", "info");
			} else if (found.length === 1) await connect(found[0]!);
			else setWallets(found);
		} finally {
			setConnecting(false);
		}
	};

	return (
		<div className="grid gap-2">
			<Button
				className="justify-self-start"
				disabled={connecting}
				onClick={() => void discover()}
				size="sm"
				type="button"
				variant="outline"
			>
				<LuWallet /> {connecting ? "Conectando…" : "Conectar carteira"}
			</Button>
			{wallets && wallets.length > 0 && (
				<ul className="m-0 grid list-none gap-1.5 p-0">
					{wallets.map(wallet => (
						<li key={wallet.id}>
							<Button
								className="w-full justify-start"
								disabled={connecting}
								onClick={() => void connect(wallet)}
								size="sm"
								type="button"
								variant="outline"
							>
								{wallet.icon && (
									<img alt="" className="size-4 shrink-0 rounded-sm" src={wallet.icon} />
								)}
								<span>{wallet.name}</span>
								<span className="text-[11px] text-[#8b8b9e]">{kindLabel[wallet.kind]}</span>
							</Button>
						</li>
					))}
				</ul>
			)}
			<p className="m-0 text-[12px] text-[#8b8b9e]">
				Conecta carteiras EVM e Solana instaladas neste navegador. Bitcoin precisa ser informado
				manualmente.
			</p>
		</div>
	);
}
