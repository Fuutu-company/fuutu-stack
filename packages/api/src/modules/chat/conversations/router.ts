import { createConversationProcedure } from "./procedures/create";
import { deleteConversationProcedure } from "./procedures/delete";
import { listConversationsProcedure } from "./procedures/list";
import { renameConversationProcedure } from "./procedures/rename";

export const conversationsRouter = {
	list: listConversationsProcedure,
	create: createConversationProcedure,
	delete: deleteConversationProcedure,
	rename: renameConversationProcedure,
};
