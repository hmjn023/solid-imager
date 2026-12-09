import { t } from "@solid-imager/i18n";
import type {
	MediaSourceInfo,
	SafeMediaSource,
} from "@solid-imager/core/sources";
import { getErrorMessage } from "@solid-imager/core/utils";
import { createForm } from "../utils/create-form";
import { createEffect, createSignal, Show } from "solid-js";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "../primitives/alert-dialog";
import { Button } from "../primitives/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "../primitives/dialog";
import {
	FormError,
	FormFieldMessage,
	getFormErrorMessage,
} from "../primitives/form-message";
import {
	createSourceFormSchema,
	type SourceFormValues,
} from "../shared/form-schemas";
import { Input } from "../primitives/input";
import { Label } from "../primitives/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectLabel,
	SelectTrigger,
	SelectValue,
} from "../primitives/select";
import {
	TextField,
	TextFieldErrorMessage,
	TextFieldInput,
	TextFieldLabel,
} from "../primitives/text-field";
import { parseSelectValue } from "../utils/parse-select-value";

const DEFAULT_SFTP_PORT = 22;

export type SourceFormType = "local" | "sftp" | "s3";

export type SourceFormData = {
	name: string;
	description: string;
	type: SourceFormType;
	connectionInfo: Record<string, string | number>;
};

export type SourceFormSubmitData = Omit<
	SourceFormData,
	"connectionInfo" | "description"
> & {
	description: string | null;
	connectionInfo: Record<string, string | number | undefined>;
};

export type SourceFormModalProps = {
	isOpen: boolean;
	onClose: () => void;
	onSubmit: (data: SourceFormSubmitData) => void | Promise<void>;
	editingSource?: MediaSourceInfo | SafeMediaSource | null;
	initialValues?: SourceFormData;
	sourceTypes?: SourceFormType[];
	description?: string;
	submitLabel?: string;
};

const SOURCE_TYPE_OPTIONS: { value: SourceFormType; label: string }[] = [
	{ value: "local", label: t("sourceFormModal.localFilesystem") },
	{ value: "sftp", label: t("sourceFormModal.sFTP") },
	{ value: "s3", label: t("sourceFormModal.s3CompatibleStorage") },
];

const SOURCE_TYPE_VALUES = SOURCE_TYPE_OPTIONS.map(
	(option) => option.value,
) as readonly SourceFormType[];

const getTypeLabel = (type: SourceFormType) =>
	SOURCE_TYPE_OPTIONS.find((option) => option.value === type)?.label ?? type;

function emptySourceFormValues(type: SourceFormType): SourceFormValues {
	return {
		name: "",
		description: "",
		type,
		path: "",
		host: "",
		port: DEFAULT_SFTP_PORT,
		username: "",
		password: "",
		remotePath: "",
		bucket: "",
		region: "",
		accessKeyId: "",
		secretAccessKey: "",
		prefix: "",
	};
}

function valuesFromSource(
	source: MediaSourceInfo | SafeMediaSource,
): SourceFormValues {
	const values = emptySourceFormValues(source.type);
	values.name = source.name;
	values.description = source.description ?? "";
	const connection = source.connectionInfo;
	if ("path" in connection) {
		values.path = connection.path;
	}
	if ("host" in connection) {
		values.host = connection.host;
		values.port = connection.port;
		values.username = connection.username;
		values.password =
			"password" in connection ? (connection.password ?? "") : "";
		values.remotePath = connection.remotePath;
	}
	if ("bucket" in connection) {
		values.bucket = connection.bucket;
		values.region = connection.region;
		values.accessKeyId =
			"accessKeyId" in connection ? connection.accessKeyId : "";
		values.secretAccessKey =
			"secretAccessKey" in connection ? connection.secretAccessKey : "";
		values.prefix = connection.prefix ?? "";
	}
	return values;
}

function valuesFromInitial(
	initial: SourceFormData,
	fallbackType: SourceFormType,
): SourceFormValues {
	const values = emptySourceFormValues(initial.type ?? fallbackType);
	values.name = initial.name;
	values.description = initial.description;
	for (const key of [
		"path",
		"host",
		"username",
		"password",
		"remotePath",
		"bucket",
		"region",
		"accessKeyId",
		"secretAccessKey",
		"prefix",
	] as const) {
		const value = initial.connectionInfo[key];
		values[key] = typeof value === "string" ? value : "";
	}
	const port = initial.connectionInfo.port;
	values.port = typeof port === "number" ? port : DEFAULT_SFTP_PORT;
	return values;
}

export function toSourceFormSubmitData(
	values: SourceFormValues,
): SourceFormSubmitData {
	let connectionInfo: Record<string, string | number | undefined>;
	if (values.type === "local") {
		connectionInfo = { path: values.path };
	} else if (values.type === "sftp") {
		connectionInfo = {
			host: values.host,
			port: values.port,
			username: values.username,
			password: values.password || undefined,
			remotePath: values.remotePath,
		};
	} else {
		connectionInfo = {
			bucket: values.bucket,
			region: values.region,
			accessKeyId: values.accessKeyId || undefined,
			secretAccessKey: values.secretAccessKey || undefined,
			prefix: values.prefix || undefined,
		};
	}
	return {
		name: values.name.trim(),
		description: values.description.trim() || null,
		type: values.type,
		connectionInfo,
	};
}

type SourceTextInputProps = {
	id: string;
	label: string;
	value: string;
	errors: unknown[];
	onBlur: () => void;
	onChange: (value: string) => void;
	placeholder?: string;
	type?: "text" | "password";
};

function SourceTextInput(props: SourceTextInputProps) {
	const errorMessage = () => getFormErrorMessage(props.errors[0]);
	return (
		<TextField
			class="space-y-2"
			validationState={props.errors.length > 0 ? "invalid" : "valid"}
		>
			<TextFieldLabel>{props.label}</TextFieldLabel>
			<TextFieldInput
				id={props.id}
				onBlur={props.onBlur}
				onInput={(event) => props.onChange(event.currentTarget.value)}
				placeholder={props.placeholder}
				type={props.type ?? "text"}
				value={props.value}
			/>
			<Show when={errorMessage()}>
				{(message) => (
					<TextFieldErrorMessage aria-live="polite">
						{message()}
					</TextFieldErrorMessage>
				)}
			</Show>
		</TextField>
	);
}

export function SourceFormModal(props: SourceFormModalProps) {
	const [showDiscardDialog, setShowDiscardDialog] = createSignal(false);
	const [submitError, setSubmitError] = createSignal<string | null>(null);
	const sourceTypes = () => props.sourceTypes ?? ["local"];
	const defaultValues = () => {
		const fallbackType = sourceTypes()[0] ?? "local";
		if (props.initialValues) {
			return valuesFromInitial(props.initialValues, fallbackType);
		}
		if (props.editingSource) {
			return valuesFromSource(props.editingSource);
		}
		return emptySourceFormValues(fallbackType);
	};
	const form = createForm(() => ({
		defaultValues: defaultValues(),
		listeners: {
			onChange: () => setSubmitError(null),
		},
		validators: {
			onSubmit: createSourceFormSchema(props.editingSource?.type !== "s3"),
		},
		onSubmit: async ({ value }) => {
			setSubmitError(null);
			try {
				await props.onSubmit(toSourceFormSubmitData(value));
			} catch (error) {
				setSubmitError(getErrorMessage(error));
			}
		},
	}));
	const isSubmitting = form.useSelector((state) => state.isSubmitting);

	let wasOpen = false;
	let restoreFocusElement: HTMLElement | undefined;
	createEffect(
		() => (props.isOpen ? defaultValues() : null),
		(values) => {
			if (values && !wasOpen) {
				const activeElement = document.activeElement;
				restoreFocusElement =
					activeElement instanceof HTMLElement ? activeElement : undefined;
				form.reset(values);
				setSubmitError(null);
				setShowDiscardDialog(false);
			}
			wasOpen = values !== null;
		},
	);

	const selectOptions = () =>
		SOURCE_TYPE_OPTIONS.filter((option) =>
			sourceTypes().includes(option.value),
		);
	const fieldError = (errors: unknown[]) => getFormErrorMessage(errors[0]);
	const requestClose = () => {
		if (isSubmitting()) return false;
		if (form.state.isDirty) {
			setShowDiscardDialog(true);
			return false;
		}
		props.onClose();
		return true;
	};
	const discardAndClose = () => {
		form.reset(defaultValues());
		setSubmitError(null);
		setShowDiscardDialog(false);
		props.onClose();
	};

	return (
		<>
			<Dialog
				onOpenChange={(open, details) => {
					if (!open && !requestClose()) details.cancel();
				}}
				open={props.isOpen}
			>
				<DialogContent
					class="workspace-theme sm:max-w-dialog-sm"
					closeDisabled={isSubmitting()}
					onCloseAutoFocus={(event) => {
						if (restoreFocusElement?.isConnected) {
							event.preventDefault();
							restoreFocusElement.focus();
						}
					}}
				>
					<DialogHeader>
						<DialogTitle>
							{props.editingSource
								? t("sourceFormModal.editSource")
								: t("sourceFormModal.addNewSource")}
						</DialogTitle>
						<DialogDescription>
							{props.description ??
								t(
									"sourceFormModal.configureTheConnectionDetailsForYourMediaSource",
								)}
						</DialogDescription>
					</DialogHeader>

					<form
						class="space-y-4"
						onSubmit={(event) => {
							event.preventDefault();
							event.stopPropagation();
							void form.handleSubmit();
						}}
					>
						<form.Field name="name">
							{(field) => (
								<TextField
									class="space-y-2"
									validationState={
										field().state.meta.errors.length > 0 ? "invalid" : "valid"
									}
								>
									<TextFieldLabel>{t("labels.name")}</TextFieldLabel>
									<TextFieldInput
										id={field().name}
										onBlur={field().handleBlur}
										onInput={(event) =>
											field().handleChange(event.currentTarget.value)
										}
										placeholder={t("sourceFormModal.myMediaSource")}
										value={field().state.value}
									/>
									<Show when={fieldError(field().state.meta.errors)}>
										{(message) => (
											<TextFieldErrorMessage aria-live="polite">
												{message()}
											</TextFieldErrorMessage>
										)}
									</Show>
								</TextField>
							)}
						</form.Field>

						<form.Field name="description">
							{(field) => (
								<TextField class="space-y-2">
									<TextFieldLabel>
										{t("sourceFormModal.descriptionOptional")}
									</TextFieldLabel>
									<TextFieldInput
										id={field().name}
										onBlur={field().handleBlur}
										onInput={(event) =>
											field().handleChange(event.currentTarget.value)
										}
										placeholder={t("sourceFormModal.photosFromMyCamera")}
										value={field().state.value}
									/>
								</TextField>
							)}
						</form.Field>

						<Show when={sourceTypes().length > 1}>
							<form.Field name="type">
								{(field) => (
									<Select
										class="space-y-2"
										itemComponent={(itemProps) => (
											<SelectItem item={itemProps.item}>
												{itemProps.item.rawValue.label}
											</SelectItem>
										)}
										onChange={(value) =>
											field().handleChange(
												parseSelectValue(
													value?.value,
													SOURCE_TYPE_VALUES,
													"local",
												),
											)
										}
										optionTextValue="label"
										optionValue="value"
										options={selectOptions()}
										value={{
											value: field().state.value,
											label: getTypeLabel(field().state.value),
										}}
									>
										<SelectLabel>{t("jobsScreen.type")}</SelectLabel>
										<SelectTrigger>
											<SelectValue<{ value: string; label: string }>>
												{(state) => state.selectedOption().label}
											</SelectValue>
										</SelectTrigger>
										<SelectContent />
									</Select>
								)}
							</form.Field>
						</Show>

						<form.Subscribe selector={(state) => state.values.type}>
							{(type) => (
								<div class="space-y-4 rounded-md border p-4">
									<h4 class="font-medium text-sm">
										{t("sourceFormModal.connectionDetails")}
									</h4>
									<Show when={type() === "local"}>
										<form.Field name="path">
											{(field) => (
												<SourceTextInput
													errors={field().state.meta.errors}
													id={field().name}
													label={t("sourceFormModal.directoryPath")}
													onBlur={field().handleBlur}
													onChange={field().handleChange}
													placeholder={t("sourceFormModal.mntDataPhotos")}
													value={field().state.value}
												/>
											)}
										</form.Field>
									</Show>
									<Show when={type() === "sftp"}>
										<div class="grid gap-4 sm:grid-cols-2">
											<form.Field name="host">
												{(field) => (
													<SourceTextInput
														errors={field().state.meta.errors}
														id={field().name}
														label={t("sourceFormModal.host")}
														onBlur={field().handleBlur}
														onChange={field().handleChange}
														placeholder="192.168.1.10"
														value={field().state.value}
													/>
												)}
											</form.Field>
											<form.Field name="port">
												{(field) => (
													<div class="space-y-2">
														<Label for={field().name}>
															{t("sourceFormModal.port")}
														</Label>
														<Input
															aria-describedby={`${field().name}-error`}
															aria-invalid={
																field().state.meta.errors.length > 0
																	? "true"
																	: "false"
															}
															id={field().name}
															min="1"
															onBlur={field().handleBlur}
															onInput={(event) =>
																field().handleChange(
																	event.currentTarget.valueAsNumber,
																)
															}
															type="number"
															value={field().state.value}
														/>
														<FormFieldMessage
															id={`${field().name}-error`}
															message={fieldError(field().state.meta.errors)}
														/>
													</div>
												)}
											</form.Field>
										</div>
										<form.Field name="username">
											{(field) => (
												<SourceTextInput
													errors={field().state.meta.errors}
													id={field().name}
													label={t("sourceFormModal.username")}
													onBlur={field().handleBlur}
													onChange={field().handleChange}
													placeholder={t("sourceFormModal.user")}
													value={field().state.value}
												/>
											)}
										</form.Field>
										<form.Field name="password">
											{(field) => (
												<SourceTextInput
													errors={field().state.meta.errors}
													id={field().name}
													label={t("sourceFormModal.passwordOptional")}
													onBlur={field().handleBlur}
													onChange={field().handleChange}
													placeholder="********"
													type="password"
													value={field().state.value}
												/>
											)}
										</form.Field>
										<form.Field name="remotePath">
											{(field) => (
												<SourceTextInput
													errors={field().state.meta.errors}
													id={field().name}
													label={t("sourceFormModal.remotePath")}
													onBlur={field().handleBlur}
													onChange={field().handleChange}
													placeholder={t("sourceFormModal.homeUserPhotos")}
													value={field().state.value}
												/>
											)}
										</form.Field>
									</Show>
									<Show when={type() === "s3"}>
										<div class="grid gap-4 sm:grid-cols-2">
											<form.Field name="bucket">
												{(field) => (
													<SourceTextInput
														errors={field().state.meta.errors}
														id={field().name}
														label={t("sourceFormModal.bucket")}
														onBlur={field().handleBlur}
														onChange={field().handleChange}
														placeholder={t("sourceFormModal.myBucket")}
														value={field().state.value}
													/>
												)}
											</form.Field>
											<form.Field name="region">
												{(field) => (
													<SourceTextInput
														errors={field().state.meta.errors}
														id={field().name}
														label={t("sourceFormModal.region")}
														onBlur={field().handleBlur}
														onChange={field().handleChange}
														placeholder={t("sourceFormModal.usEast1")}
														value={field().state.value}
													/>
												)}
											</form.Field>
										</div>
										<form.Field name="accessKeyId">
											{(field) => (
												<SourceTextInput
													errors={field().state.meta.errors}
													id={field().name}
													label={t("sourceFormModal.accessKeyID")}
													onBlur={field().handleBlur}
													onChange={field().handleChange}
													placeholder={t("sourceFormModal.aKIA")}
													value={field().state.value}
												/>
											)}
										</form.Field>
										<form.Field name="secretAccessKey">
											{(field) => (
												<SourceTextInput
													errors={field().state.meta.errors}
													id={field().name}
													label={t("sourceFormModal.secretAccessKey")}
													onBlur={field().handleBlur}
													onChange={field().handleChange}
													placeholder="********"
													type="password"
													value={field().state.value}
												/>
											)}
										</form.Field>
										<form.Field name="prefix">
											{(field) => (
												<SourceTextInput
													errors={field().state.meta.errors}
													id={field().name}
													label={t("sourceFormModal.prefixOptional")}
													onBlur={field().handleBlur}
													onChange={field().handleChange}
													placeholder={t("sourceFormModal.photos")}
													value={field().state.value}
												/>
											)}
										</form.Field>
									</Show>
								</div>
							)}
						</form.Subscribe>

						<FormError message={submitError()} />

						<DialogFooter>
							<Button
								disabled={isSubmitting()}
								onClick={requestClose}
								type="button"
								variant="outline"
							>
								{t("actions.cancel")}
							</Button>
							<form.Subscribe
								selector={(state) => ({
									canSubmit: state.canSubmit,
									isSubmitting: state.isSubmitting,
								})}
							>
								{(state) => (
									<Button
										aria-busy={state().isSubmitting ? "true" : "false"}
										disabled={!state().canSubmit || state().isSubmitting}
										type="submit"
									>
										{state().isSubmitting
											? t("status.saving")
											: (props.submitLabel ??
												(props.editingSource
													? t("actions.saveChanges")
													: t("actions.addSource")))}
									</Button>
								)}
							</form.Subscribe>
						</DialogFooter>
					</form>
				</DialogContent>
			</Dialog>
			<AlertDialog
				onOpenChange={setShowDiscardDialog}
				open={showDiscardDialog()}
			>
				<AlertDialogContent class="workspace-theme">
					<AlertDialogHeader>
						<AlertDialogTitle>
							{t("sourceFormModal.discardSourceChanges")}
						</AlertDialogTitle>
						<AlertDialogDescription>
							{t("sourceFormModal.theValuesEnteredInThisFormHaveNotBeen")}
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>
							{t("configScreen.keepEditing")}
						</AlertDialogCancel>
						<AlertDialogAction onClick={discardAndClose} variant="destructive">
							{t("sourceFormModal.discardChanges")}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</>
	);
}
