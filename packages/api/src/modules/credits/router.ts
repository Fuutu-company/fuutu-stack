import { featureRouter } from "../../orpc/middleware/require-feature";
import { getBalance } from "./procedures/balance";
import { getHistory } from "./procedures/history";
import { getMemberUsage } from "./procedures/members";
import { getPackages } from "./procedures/packages";
import { updateMemberAllowance } from "./procedures/update-member";

/** Off when credits are disabled (`config.features.credits`): NOT_FOUND. */
export const creditsRouter = featureRouter("credits", {
	balance: getBalance,
	history: getHistory,
	packages: getPackages,
	members: getMemberUsage,
	updateMember: updateMemberAllowance,
});
