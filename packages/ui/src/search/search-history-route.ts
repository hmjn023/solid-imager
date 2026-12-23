import * as ark from "@solid-imager/core/validation";

export const searchHistoryQuerySchema = ark.object({
	search: ark.uuid().optional(),
});
