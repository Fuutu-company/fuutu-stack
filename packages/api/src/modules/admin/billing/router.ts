import { featureRouter } from "../../../orpc/middleware/require-feature";
import { assignManualPlanProcedure } from "./procedures/assign";
import { listManualPlansProcedure } from "./procedures/list";
import { removeManualPlanProcedure } from "./procedures/remove";
import { updateManualPlanProcedure } from "./procedures/update";

/**
 * Manual billing (`paymentsConfig.manualBilling`, off by default): every
 * route answers NOT_FOUND while the module is off — checked before auth.
 */
export const adminBillingRouter = featureRouter("manualBilling", {
	manualPlans: {
		list: listManualPlansProcedure,
		assign: assignManualPlanProcedure,
		update: updateManualPlanProcedure,
		remove: removeManualPlanProcedure,
	},
});
