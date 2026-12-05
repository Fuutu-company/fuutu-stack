import { listMySecurityActivityProcedure } from "../audit-logs/procedures/my-activity";
import { listRecentActivityProcedure } from "./procedures/list-recent-activity";

export const activityRouter = {
	recent: listRecentActivityProcedure,
	security: listMySecurityActivityProcedure,
};
