import "../../ark.config";
import { type } from "arktype";
import { coercedDateSchema, uuidSchema } from "../shared/primitives";

/** Internal user record containing a password; do not expose directly as an API response. */
export const userSchema = type({
	id: uuidSchema,
	name: "string",
	email: "string.email",
	password: "string",
	createdAt: coercedDateSchema,
	updatedAt: coercedDateSchema,
});

export const newUserSchema = userSchema.omit("id", "createdAt", "updatedAt");

export const updateUserSchema = newUserSchema.partial();

export type User = typeof userSchema.infer;
export type NewUser = typeof newUserSchema.infer;
export type UpdateUser = typeof updateUserSchema.infer;
