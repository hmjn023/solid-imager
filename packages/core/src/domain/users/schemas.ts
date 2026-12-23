import * as ark from "../../validation";

/** Internal user record containing a password; do not expose directly as an API response. */
export const userSchema = ark.object({
	id: ark.uuid(),
	name: ark.string(),
	email: ark.email(),
	password: ark.string(),
	createdAt: ark.coerce.date(),
	updatedAt: ark.coerce.date(),
});

export const newUserSchema = userSchema.omit({
	id: true,
	createdAt: true,
	updatedAt: true,
});

export const updateUserSchema = newUserSchema.partial();

export type User = ark.Output<typeof userSchema>;
export type NewUser = ark.Output<typeof newUserSchema>;
export type UpdateUser = ark.Output<typeof updateUserSchema>;
