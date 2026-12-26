import "@solid-imager/core/ark-config";
import { t } from "@solid-imager/i18n";
import { type, type Traversal } from "arktype";

const sourceFormBaseFields = {
	name: "string.trim",
	description: type.string,
	type: "'local' | 'sftp' | 's3'",
	path: "string",
	host: "string",
	port: "number | number.NaN",
	username: "string",
	password: "string",
	remotePath: "string",
	bucket: "string",
	region: "string",
	accessKeyId: "string",
	secretAccessKey: "string",
	prefix: "string",
} as const;

const sourceFormBaseSchema = type(sourceFormBaseFields);
type SourceFormBase = typeof sourceFormBaseSchema.infer;

function validateSourceForm(
	value: SourceFormBase,
	ctx: Traversal,
	requireSecrets: boolean,
): boolean {
	const requireField = (
		field:
			| "name"
			| "path"
			| "host"
			| "username"
			| "remotePath"
			| "bucket"
			| "region"
			| "accessKeyId"
			| "secretAccessKey",
		message: string,
	) => {
		if (!value[field].trim()) {
			ctx.error({ message, relativePath: [field] });
		}
	};

	if (value.name.length < 1) {
		ctx.error({ message: t("form.nameRequired"), relativePath: ["name"] });
	}

	if (value.type === "local") {
		requireField("path", t("form.pathRequired"));
	} else if (value.type === "sftp") {
		if (!Number.isInteger(value.port) || value.port <= 0) {
			ctx.error({
				message: t("formSchemas.portMustBePositive"),
				relativePath: ["port"],
			});
		}
		requireField("host", t("form.hostRequired"));
		requireField("username", t("form.usernameRequired"));
		requireField("remotePath", t("form.remotePathRequired"));
	} else {
		requireField("bucket", t("form.bucketRequired"));
		requireField("region", t("form.regionRequired"));
		if (requireSecrets) {
			requireField("accessKeyId", t("form.accessKeyRequired"));
			requireField("secretAccessKey", t("form.secretKeyRequired"));
		}
	}

	return true;
}

export const sourceFormCreateSchema = type(sourceFormBaseFields).narrow(
	(value, ctx) => validateSourceForm(value, ctx, true),
);

export const sourceFormEditSchema = type(sourceFormBaseFields).narrow(
	(value, ctx) => validateSourceForm(value, ctx, false),
);

export function createSourceFormSchema(requireSecrets: boolean) {
	return requireSecrets ? sourceFormCreateSchema : sourceFormEditSchema;
}

export type SourceFormValues = typeof sourceFormCreateSchema.infer;

const optionalSourceUrlSchema = type("string")
	.narrow((value, ctx) => {
		if (value === "" || URL.parse(value.trim()) !== null) return true;
		return ctx.reject({ message: t("formSchemas.enterAValidURL") });
	})
	.pipe((value) => (value === "" ? "" : value.trim()));

export const uploadFormSchema = type({
	filename: "string.trim",
	description: type.string,
	sourceUrl: optionalSourceUrlSchema,
	conflictResolution: "'overwrite' | 'skip' | 'rename'",
});

export type UploadFormValues = typeof uploadFormSchema.infer;
