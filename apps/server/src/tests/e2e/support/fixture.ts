import path from "node:path";

export const E2E_SOURCE_ID = "11111111-1111-4111-8111-111111111111";
export const E2E_PRIMARY_MEDIA_ID = "22222222-2222-4222-8222-222222222222";
export const E2E_SIMILAR_MEDIA_ID = "33333333-3333-4333-8333-333333333333";

export const E2E_SOURCE_NAME = "E2E Local Media";
export const E2E_PRIMARY_FILE_NAME = "e2e-primary.png";
export const E2E_SIMILAR_FILE_NAME = "e2e-similar.png";

export const longNameFixtures = [
	{
		locale: "ja",
		id: "77777777-7777-4777-8777-777777777777",
		fileName:
			"春の京都旅行_早朝の嵐山と渡月橋_桜並木に朝日が差し込む瞬間を川沿いから撮影した写真（色調補正済み）_最終版_042.png",
	},
	{
		locale: "en",
		id: "88888888-8888-4888-8888-888888888888",
		fileName:
			"Spring in Kyoto - Arashiyama at sunrise - CherryBlossomsAlongTheRiverAndTogetsukyoBridge_ColorCorrected_Final_042.png",
	},
] as const;

export function getE2eRuntimeDir(): string {
	const runtimeDir = process.env.E2E_RUNTIME_DIR;
	if (!runtimeDir) {
		throw new Error("E2E_RUNTIME_DIR must be set by the E2E runner");
	}
	return path.resolve(runtimeDir);
}

export function getE2eMediaDir(): string {
	return path.join(getE2eRuntimeDir(), "media");
}

export function getFixtureMediaPath(fileName: string): string {
	return path.join(getE2eMediaDir(), fileName);
}

export function externalViewerFixturePath(): string {
	return path.join(getE2eRuntimeDir(), "external-viewer-responses.json");
}

export function sourcePath(): string {
	return `/sources/${E2E_SOURCE_ID}`;
}

export function mediaPath(mediaId = E2E_PRIMARY_MEDIA_ID): string {
	return `/sources/${E2E_SOURCE_ID}/${mediaId}`;
}

export const E2E_WRONG_AUTHOR_ID = "44444444-4444-4444-8444-444444444444";
export const E2E_CORRECT_AUTHOR_ID = "55555555-5555-4555-8555-555555555555";
export const E2E_COAUTHOR_ID = "66666666-6666-4666-8666-666666666666";
