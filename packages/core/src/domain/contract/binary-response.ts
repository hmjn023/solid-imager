import "../../ark.config";
import { type } from "arktype";

// Exported so @ark/aot can statically evaluate binaryResponseBody(...) calls across modules.
export const binaryBodies = {
	"*/*": type
		.instanceOf(ReadableStream)
		.as<ReadableStream<Uint8Array>>()
		.configure({
			jsonSchema: {
				type: "string",
				format: "binary",
				contentMediaType: "*/*",
			},
		}),
	"image/*": type
		.instanceOf(ReadableStream)
		.as<ReadableStream<Uint8Array>>()
		.configure({
			jsonSchema: {
				type: "string",
				format: "binary",
				contentMediaType: "image/*",
			},
		}),
	"image/webp": type
		.instanceOf(ReadableStream)
		.as<ReadableStream<Uint8Array>>()
		.configure({
			jsonSchema: {
				type: "string",
				format: "binary",
				contentMediaType: "image/webp",
			},
		}),
	"video/mp4": type
		.instanceOf(ReadableStream)
		.as<ReadableStream<Uint8Array>>()
		.configure({
			jsonSchema: {
				type: "string",
				format: "binary",
				contentMediaType: "video/mp4",
			},
		}),
	"application/octet-stream": type
		.instanceOf(ReadableStream)
		.as<ReadableStream<Uint8Array>>()
		.configure({
			jsonSchema: {
				type: "string",
				format: "binary",
				contentMediaType: "application/octet-stream",
			},
		}),
} as const;

export type BinaryResponseMediaType = keyof typeof binaryBodies;

export function binaryResponseBody(mediaType: BinaryResponseMediaType) {
	return binaryBodies[mediaType];
}
