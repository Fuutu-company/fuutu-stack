import { getActiveSubscription } from "./procedures/active";
import { getSubscription } from "./procedures/get";
import { getManualPlan } from "./procedures/manual-plan";

export const subscriptionsRouter = {
	status: getSubscription,
	active: getActiveSubscription,
	manual: getManualPlan,
};
