import { listMessagesProcedure } from "./procedures/list";
import { sendMessageProcedure } from "./procedures/send";
import { streamMessageProcedure } from "./procedures/stream";

export const messagesRouter = {
	list: listMessagesProcedure,
	send: sendMessageProcedure,
	stream: streamMessageProcedure,
};
