import { t } from "@solid-imager/i18n";
import * as ark from "@solid-imager/core/validation";

export const createSourceFormSchema = (requireSecrets: boolean) =>
	ark
		.object({
			name: ark.string().trim().min(1, t("form.nameRequired")),
			description: ark.string(),
			type: ark.enum(["local", "sftp", "s3"]),
			path: ark.string(),
			host: ark.string(),
			port: ark.number().or(ark.nan()),
			username: ark.string(),
			password: ark.string(),
			remotePath: ark.string(),
			bucket: ark.string(),
			region: ark.string(),
			accessKeyId: ark.string(),
			secretAccessKey: ark.string(),
			prefix: ark.string(),
		})
		.superRefine((value, context) => {
			const requireField = (
				field:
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
					context.addIssue({ code: "custom", message, path: [field] });
				}
			};

			if (value.type === "local") {
				requireField("path", t("form.pathRequired"));
			} else if (value.type === "sftp") {
				if (!Number.isInteger(value.port) || value.port <= 0) {
					context.addIssue({
						code: "custom",
						message: t("formSchemas.portMustBePositive"),
						path: ["port"],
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
		});

export type SourceFormValues = ark.Output<
	ReturnType<typeof createSourceFormSchema>
>;

export const uploadFormSchema = ark.object({
	filename: ark.string().trim(),
	description: ark.string(),
	sourceUrl: ark.url(t("formSchemas.enterAValidURL")).or(ark.literal("")),
	conflictResolution: ark.enum(["overwrite", "skip", "rename"]),
});

export type UploadFormValues = ark.Output<typeof uploadFormSchema>;
