import { z } from "zod";

/** A LINE user ID as issued by the Messaging API: "U" + 32 lowercase hex characters. */
export const lineUserIdSchema = z.string().regex(/^U[0-9a-f]{32}$/);
