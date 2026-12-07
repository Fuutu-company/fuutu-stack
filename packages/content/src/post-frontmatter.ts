import { z } from "zod";
import { isoDate } from "./iso-date";
import { postCoverSchema } from "./post-cover";

const postTextSchema = z.object({
	title: z.string().min(1),
	description: z.string().optional(),
});

export const postFrontmatterSchema = z.object({
	title: z.string().min(1),
	description: z.string().optional(),
	publishedAt: isoDate,
	draft: z.boolean().optional(),
	authors: z.array(z.string()).optional(),
	tags: z.array(z.string()).optional(),
	cover: postCoverSchema.optional(),
	translations: z.record(z.string(), postTextSchema).optional(),
});
