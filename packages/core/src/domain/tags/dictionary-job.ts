import * as ark from "../../validation";

export const TAG_DICTIONARY_JOB = "tag_dictionary_refresh";
export const tagDictionaryJobPayloadSchema = ark.object({
	trigger: ark.enum(["manual", "automatic"]),
});
