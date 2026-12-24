import { HttpException } from "~/shared/errors";
import type { MonthlyBudgetBody } from "../infra/MonthlyBudgetsDTO";

export function validateMonthlyBudgetFields(body: MonthlyBudgetBody) {
	if (body.endMonth && body.endMonth < body.startMonth)
		throw new HttpException("Mês final anterior ao inicial", 400);
	if ((body.source === "TAG") !== Boolean(body.tag))
		throw new HttpException("Selecione uma tag somente para planejamento por tag", 400);
	if ((body.source === "STORE") !== Boolean(body.storeName?.trim()))
		throw new HttpException("Selecione uma loja somente para planejamento por loja", 400);
}
