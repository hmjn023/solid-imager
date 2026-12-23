import * as ark from "../../validation";

export function binaryResponseBody(mediaType: string) {
	return ark.instanceof(ReadableStream<Uint8Array>).meta({
		type: "string",
		format: "binary",
		contentMediaType: mediaType,
	});
}
