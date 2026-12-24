import "../../ark.config";
import { type } from "arktype";

export const TAG_DICTIONARY_JOB = "tag_dictionary_refresh";
export const tagDictionaryJobPayloadSchema = type({
	trigger: "'manual' | 'automatic'",
});
