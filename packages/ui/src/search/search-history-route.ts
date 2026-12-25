import "@solid-imager/core/ark-config";
import { uuidSchema } from "@solid-imager/core/primitives";
import { type } from "arktype";

export const searchHistoryQuerySchema = type({
	"search?": uuidSchema,
});
