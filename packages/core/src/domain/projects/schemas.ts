import * as ark from "../../validation";

export const newProjectSchema = ark.object({
	name: ark.string().min(1, "Project name is required"),
	description: ark.string().optional(),
});

/** Partial project update; null archivedAt clears the archive timestamp. */
export const updateProjectSchema = ark.object({
	name: ark.string().min(1, "Project name is required").optional(),
	description: ark.string().optional(),
	archivedAt: ark.coerce.date().nullable().optional(),
});

export type NewProject = ark.Output<typeof newProjectSchema>;
export type UpdateProject = ark.Output<typeof updateProjectSchema>;

export const projectSchema = ark.object({
	id: ark.uuid(),
	name: ark.string(),
	description: ark.string().nullable(),
	createdAt: ark.coerce.date(),
	updatedAt: ark.coerce.date(),
	archivedAt: ark.coerce.date().nullable(),
	mediaCount: ark.number().int().nonnegative().optional(),
});

export type Project = ark.Output<typeof projectSchema>;
