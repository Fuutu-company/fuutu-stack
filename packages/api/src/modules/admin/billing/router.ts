import { featureRouter } from "../../../orpc/middleware/require-feature";
import { assignManualPlanProcedure } from "./procedures/assign";
import {
	grantCreditsProcedure,
	revokeCreditsProcedure,
} from "./procedures/credit-grants";
import { listManualPlansProcedure } from "./procedures/list";
import { listCreditGrantsProcedure } from "./procedures/list-credit-grants";
import { removeManualPlanProcedure } from "./procedures/remove";
import { updateManualPlanProcedure } from "./procedures/update";

/** Off with `paymentsConfig.manualBilling` (NOT_FOUND, before auth). */
export const adminBillingRouter = featureRouter("manualBilling", {
	manualPlans: {
		list: listManualPlansProcedure,
		assign: assignManualPlanProcedure,
		update: updateManualPlanProcedure,
		remove: removeManualPlanProcedure,
	},
	creditGrants: {
		list: listCreditGrantsProcedure,
		grant: grantCreditsProcedure,
		revoke: revokeCreditsProcedure,
	},
});
