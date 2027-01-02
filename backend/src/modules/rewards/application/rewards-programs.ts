import { HttpException } from "~/shared/errors";
import { queryRaw } from "~/shared/infra/sql";

export type RewardsProgramType = "AIRLINE" | "GIFT_CARD" | "OTHER" | "PRODUCT" | "SERVICE" | "STORE";
export type RewardsProgramStatus = "APPROVED" | "REJECTED" | "SUGGESTED";

export const REWARDS_PROGRAM_TYPES: RewardsProgramType[] = [
	"AIRLINE",
	"GIFT_CARD",
	"OTHER",
	"PRODUCT",
	"SERVICE",
	"STORE",
];

export interface RewardsProgramRow {
	id: string;
	name: string;
	status: RewardsProgramStatus;
	type: RewardsProgramType;
	userId: string | null;
}

const programColumns = `id, name, type, status, "userId"`;

/** Catalog name comparison: no case, accents or repeated spaces. */
export function normalizeRewardsProgramName(name: string) {
	return name
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/gu, "")
		.toLowerCase()
		.replace(/\s+/gu, " ")
		.trim();
}

function validateProgram(name: string, type: string) {
	const trimmed = name.normalize("NFKC").trim().replace(/\s+/gu, " ");
	if (!trimmed || trimmed.length > 100) throw new HttpException("Informe o nome do programa", 400);
	if (!REWARDS_PROGRAM_TYPES.includes(type as RewardsProgramType))
		throw new HttpException("Tipo de programa inválido", 400);
	return {
		name: trimmed,
		normalizedName: normalizeRewardsProgramName(trimmed),
		type: type as RewardsProgramType,
	};
}

/** Programs the user can pick: the approved catalog plus their own creations. */
export async function listRewardsPrograms(userId: string) {
	return queryRaw<RewardsProgramRow>(
		`SELECT ${programColumns} FROM "RewardsProgram" WHERE status='APPROVED' OR "userId"=$1 ORDER BY name, id`,
		[userId],
	);
}

export async function listRewardsProgramSuggestions() {
	return queryRaw<RewardsProgramRow>(
		`SELECT ${programColumns} FROM "RewardsProgram" WHERE status='SUGGESTED' ORDER BY "createdAt", id`,
	);
}

/** A program the user creates is usable right away and suggested for the global catalog. */
export async function createRewardsProgram(
	userId: string,
	input: { name: string; type: string },
): Promise<RewardsProgramRow> {
	const { name, normalizedName, type } = validateProgram(input.name, input.type);
	const id = crypto.randomUUID();
	const [existing] = await queryRaw<RewardsProgramRow>(
		`SELECT ${programColumns} FROM "RewardsProgram" WHERE "normalizedName"=$1 AND (status='APPROVED' OR "userId"=$2) ORDER BY status='APPROVED' DESC, "createdAt" LIMIT 1`,
		[normalizedName, userId],
	);
	if (existing) return existing;
	const [row] = await queryRaw<RewardsProgramRow>(
		`INSERT INTO "RewardsProgram" (id, name, "normalizedName", type, status, "userId", "updatedAt") VALUES ($1,$2,$3,$4::"RewardsProgramType",'SUGGESTED',$5,NOW()) RETURNING ${programColumns}`,
		[id, name, normalizedName, type, userId],
	);
	return row!;
}

/** Admin catalog entry: immediately approved and shared by every user. */
export async function createCatalogRewardsProgram(input: { name: string; type: string }) {
	const { name, normalizedName, type } = validateProgram(input.name, input.type);
	const [existing] = await queryRaw<RewardsProgramRow>(
		`SELECT ${programColumns} FROM "RewardsProgram" WHERE "normalizedName"=$1 AND status='APPROVED' LIMIT 1`,
		[normalizedName],
	);
	if (existing) return existing;
	const [row] = await queryRaw<RewardsProgramRow>(
		`INSERT INTO "RewardsProgram" (id, name, "normalizedName", type, status, "updatedAt") VALUES ($1,$2,$3,$4::"RewardsProgramType",'APPROVED',NOW()) RETURNING ${programColumns}`,
		[crypto.randomUUID(), name, normalizedName, type],
	);
	return row!;
}

export async function reviewRewardsProgram(id: string, decision: "APPROVED" | "REJECTED") {
	const [row] = await queryRaw<RewardsProgramRow>(
		`UPDATE "RewardsProgram" SET status=$2::"RewardsProgramStatus", "updatedAt"=NOW() WHERE id=$1 AND status='SUGGESTED' RETURNING ${programColumns}`,
		[id, decision],
	);
	if (!row) throw new HttpException("Sugestão de programa não encontrada", 404);
	return row;
}

/** Program the user may use: approved catalog entries and their own. */
export async function assertVisibleRewardsProgram(userId: string, programId: string) {
	const [program] = await queryRaw<{ id: string }>(
		`SELECT id FROM "RewardsProgram" WHERE id=$1 AND (status='APPROVED' OR "userId"=$2)`,
		[programId, userId],
	);
	if (!program) throw new HttpException("Programa de recompensas não encontrado", 400);
}
