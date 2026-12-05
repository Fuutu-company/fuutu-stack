import { adminBillingRouter } from "./billing/router";
import { adminOrganizationsRouter } from "./organizations/router";
import {
	auditLogFeedProcedure,
	exportAuditLogsProcedure,
} from "./procedures/audit-log-feed";
import {
	eraseAuditPersonalDataProcedure,
	previewAuditErasureProcedure,
} from "./procedures/erase-audit-personal-data";
import { listAuditLogsProcedure } from "./procedures/list-audit-logs";
import { stopImpersonatingProcedure } from "./procedures/stop-impersonating";
import { adminSystemRouter } from "./system/router";
import { adminUsersRouter } from "./users/router";

export const adminRouter = {
	auditLogs: {
		list: listAuditLogsProcedure,
		feed: auditLogFeedProcedure,
		export: exportAuditLogsProcedure,
		erase: eraseAuditPersonalDataProcedure,
		erasePreview: previewAuditErasureProcedure,
	},
	users: adminUsersRouter,
	organizations: adminOrganizationsRouter,
	system: adminSystemRouter,
	billing: adminBillingRouter,
	impersonation: {
		stop: stopImpersonatingProcedure,
	},
};
