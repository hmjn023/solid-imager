import {
	type CreatePresetRequest,
	type Preset,
	type PresetRepository,
	presetSchema,
	type UpdatePresetRequest,
} from "@solid-imager/core/presets";
import { eq, type InferSelectModel } from "drizzle-orm";
import { presets } from "../schema";
import type { DrizzleExecutor } from "../types";

export function createPresetRepository(
	getExecutor: (tx?: unknown) => DrizzleExecutor,
): PresetRepository {
	function mapToEntity(row: InferSelectModel<typeof presets>): Preset {
		// Older rows may store the search group as a JSON string inside JSONB.
		const value: unknown =
			typeof row.value === "string" ? JSON.parse(row.value) : row.value;
		return presetSchema.assert({
			id: row.id,
			name: row.name,
			value,
			sort: row.sort ?? undefined,
			order: row.order ?? undefined,
			mode: row.mode ?? undefined,
			createdAt: row.createdAt,
		});
	}

	return {
		async list(): Promise<Preset[]> {
			const rows = await getExecutor()
				.select()
				.from(presets)
				.orderBy(presets.id);
			return rows.map(mapToEntity);
		},

		async get(id: number): Promise<Preset | null> {
			const rows = await getExecutor()
				.select()
				.from(presets)
				.where(eq(presets.id, id))
				.limit(1);
			return rows.length > 0 ? mapToEntity(rows[0]) : null;
		},

		async getByName(name: string): Promise<Preset | null> {
			const rows = await getExecutor()
				.select()
				.from(presets)
				.where(eq(presets.name, name))
				.limit(1);
			return rows.length > 0 ? mapToEntity(rows[0]) : null;
		},

		async create(data: CreatePresetRequest): Promise<Preset> {
			const rows = await getExecutor()
				.insert(presets)
				.values({
					name: data.name,
					value: data.value,
					sort: data.sort,
					order: data.order,
					mode: data.mode,
				})
				.returning();
			return mapToEntity(rows[0]);
		},

		async update(
			id: number,
			data: UpdatePresetRequest,
		): Promise<Preset | null> {
			const rows = await getExecutor()
				.update(presets)
				.set({
					...(data.name !== undefined ? { name: data.name } : {}),
					...(data.value !== undefined ? { value: data.value } : {}),
					...(data.sort !== undefined ? { sort: data.sort } : {}),
					...(data.order !== undefined ? { order: data.order } : {}),
					...(data.mode !== undefined ? { mode: data.mode } : {}),
				})
				.where(eq(presets.id, id))
				.returning();
			return rows.length > 0 ? mapToEntity(rows[0]) : null;
		},

		async delete(id: number): Promise<boolean> {
			const rows = await getExecutor()
				.delete(presets)
				.where(eq(presets.id, id))
				.returning();
			return rows.length > 0;
		},
	};
}
