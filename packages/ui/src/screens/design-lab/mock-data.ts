export type MockMedia = {
	id: string;
	name: string;
	extension: "JPG" | "PNG";
	src: string;
	resolution: string;
	size: string;
	tags: string[];
};

export type DesignFilterState = {
	searchQuery: string;
	selectedIps: string[];
	selectedCharacters: string[];
	selectedTags: string[];
	excludeTags: string[];
	selectedAuthors: string[];
	selectedProjects: string[];
};

export type FilterArrayKey = Exclude<keyof DesignFilterState, "searchQuery">;

export type FilterToken = {
	id: string;
	key: keyof DesignFilterState;
	prefix: string;
	value: string;
	destructive?: boolean;
};

export type DesignLabView =
	| "detail"
	| "interactions"
	| "jobs"
	| "layouts"
	| "library"
	| "manager"
	| "overlays"
	| "settings";

export type MockSource = {
	count: number;
	id: string;
	name: string;
	status: "online" | "syncing";
	type: string;
};

export type MockJob = {
	completed: number;
	error?: string;
	id: string;
	name: string;
	source: string;
	started: string;
	status: "completed" | "failed" | "queued" | "running";
	total: number;
	type: string;
};

export type ManagerArea =
	| "characters"
	| "duplicates"
	| "ips"
	| "projects"
	| "tagging"
	| "transfer"
	| "vectors";

export type MockManagerEntity = {
	description: string;
	id: string;
	mediaCount: number;
	modified: string;
	name: string;
	relations: string[];
};

export type SettingsCategory =
	| "ai"
	| "downloads"
	| "jobs"
	| "logging"
	| "media"
	| "storage";

export type SettingsDraft = {
	aiTimeout: string;
	aiUrl: string;
	generalConcurrency: string;
	aiConcurrency: string;
	imageExtensions: string;
	logLevel: string;
	requestInterval: string;
	thumbnailDirectory: string;
	thumbnailQuality: string;
	thumbnailSize: string;
	videoExtensions: string;
};

export type ScreenLayoutKind =
	| "collection"
	| "detail"
	| "management"
	| "settings";

export type DrawerDraft = {
	description: string;
	tags: string;
	characters: string;
	ips: string;
	projects: string;
};

export type DrawerFieldKey = Exclude<keyof DrawerDraft, "description">;

export type SearchMode = "simple" | "pro";

export const EMPTY_DRAWER_DRAFT: DrawerDraft = {
	description: "",
	tags: "",
	characters: "",
	ips: "",
	projects: "",
};

export const MOCK_SOURCES: MockSource[] = [
	{
		count: 864,
		id: "local-assets",
		name: "Local assets",
		status: "online",
		type: "Local",
	},
	{
		count: 312,
		id: "production-s3",
		name: "Production S3",
		status: "online",
		type: "S3",
	},
	{
		count: 72,
		id: "reference-sftp",
		name: "References",
		status: "syncing",
		type: "SFTP",
	},
];

export const MOCK_JOBS: MockJob[] = [
	{
		completed: 184,
		id: "job-batch-tags",
		name: "Extract tags",
		source: "Local assets",
		started: "2 min ago",
		status: "running",
		total: 240,
		type: "AI batch",
	},
	{
		completed: 38,
		id: "job-sync-s3",
		name: "Sync source",
		source: "Production S3",
		started: "Just now",
		status: "running",
		total: 112,
		type: "Source sync",
	},
	{
		completed: 0,
		id: "job-vectors",
		name: "Extract CCIP vectors",
		source: "References",
		started: "Queued 1 min ago",
		status: "queued",
		total: 72,
		type: "AI batch",
	},
	{
		completed: 61,
		error: "AI service stopped responding after 30 seconds.",
		id: "job-crop",
		name: "Detect characters",
		source: "Local assets",
		started: "12 min ago",
		status: "failed",
		total: 96,
		type: "AI batch",
	},
	{
		completed: 312,
		id: "job-import",
		name: "Import metadata",
		source: "Production S3",
		started: "Today, 10:42",
		status: "completed",
		total: 312,
		type: "Import",
	},
];

export const MANAGER_AREAS: Array<{
	description: string;
	group: "Entities" | "Tools";
	label: string;
	value: ManagerArea;
}> = [
	{
		description: "制作単位と用途",
		group: "Entities",
		label: "Projects",
		value: "projects",
	},
	{
		description: "作品・シリーズ",
		group: "Entities",
		label: "IPs",
		value: "ips",
	},
	{
		description: "人物と所属IP",
		group: "Entities",
		label: "Characters",
		value: "characters",
	},
	{
		description: "AIタグを一括付与",
		group: "Tools",
		label: "Batch tagging",
		value: "tagging",
	},
	{
		description: "CCIP特徴量を生成",
		group: "Tools",
		label: "Vector extraction",
		value: "vectors",
	},
	{
		description: "重複候補を整理",
		group: "Tools",
		label: "Duplicates",
		value: "duplicates",
	},
	{
		description: "書き出しと復元",
		group: "Tools",
		label: "Data transfer",
		value: "transfer",
	},
];

export const MOCK_MANAGER_ENTITIES: Record<
	"characters" | "ips" | "projects",
	MockManagerEntity[]
> = {
	projects: [
		{
			description: "夏季キャンペーン向けのキービジュアルと資料",
			id: "project-summer",
			mediaCount: 184,
			modified: "2 min ago",
			name: "Summer Visuals",
			relations: ["学園アイドルマスター", "花海咲季"],
		},
		{
			description: "商品ページ用の切り抜き・物撮り素材",
			id: "project-catalog",
			mediaCount: 96,
			modified: "Yesterday",
			name: "Product Catalog",
			relations: ["Production S3"],
		},
		{
			description: "背景と構図のリファレンス集",
			id: "project-reference",
			mediaCount: 312,
			modified: "Jul 28",
			name: "Reference Board",
			relations: ["References", "scenery"],
		},
		{
			description: "公開前のキャラクター案と差分",
			id: "project-character",
			mediaCount: 72,
			modified: "Jul 24",
			name: "Character Studies",
			relations: ["Local assets"],
		},
	],
	ips: [
		{
			description: "学園を舞台にしたアイドルプロジェクト",
			id: "ip-gakumas",
			mediaCount: 428,
			modified: "Today",
			name: "学園アイドルマスター",
			relations: ["花海咲季", "月村手毬", "藤田ことね"],
		},
		{
			description: "アイドルマスターシリーズ共通分類",
			id: "ip-idolmaster",
			mediaCount: 684,
			modified: "Jul 26",
			name: "THE IDOLM@STER",
			relations: ["5 Characters"],
		},
	],
	characters: [
		{
			description: "初星学園 普通科1年",
			id: "character-saki",
			mediaCount: 108,
			modified: "Today",
			name: "花海咲季",
			relations: ["学園アイドルマスター"],
		},
		{
			description: "初星学園 普通科1年",
			id: "character-temari",
			mediaCount: 92,
			modified: "Yesterday",
			name: "月村手毬",
			relations: ["学園アイドルマスター"],
		},
		{
			description: "初星学園 普通科1年",
			id: "character-kotone",
			mediaCount: 86,
			modified: "Jul 27",
			name: "藤田ことね",
			relations: ["学園アイドルマスター"],
		},
	],
};

export const INITIAL_SETTINGS_DRAFT: SettingsDraft = {
	aiConcurrency: "2",
	aiTimeout: "30000",
	aiUrl: "http://ai-worker.local:3000",
	generalConcurrency: "4",
	imageExtensions: ".jpg, .jpeg, .png, .webp, .gif",
	logLevel: "Info",
	requestInterval: "1200",
	thumbnailDirectory: "./data/thumbnails",
	thumbnailQuality: "82",
	thumbnailSize: "480",
	videoExtensions: ".mp4, .webm, .mov",
};

export const DRAWER_FIELDS: Array<{ key: DrawerFieldKey; label: string }> = [
	{ key: "tags", label: "Tags" },
	{ key: "characters", label: "Characters" },
	{ key: "ips", label: "IPs" },
	{ key: "projects", label: "Projects" },
];

export const FILTER_FIELDS: Array<{
	key: FilterArrayKey;
	label: string;
	placeholder: string;
	prefix: string;
	primary: boolean;
}> = [
	{
		key: "selectedTags",
		label: "タグ（すべて含む）",
		placeholder: "scenery, summer",
		prefix: "tag",
		primary: true,
	},
	{
		key: "excludeTags",
		label: "除外タグ",
		placeholder: "R18, spoiler",
		prefix: "-tag",
		primary: true,
	},
	{
		key: "selectedCharacters",
		label: "キャラクター",
		placeholder: "花海咲季",
		prefix: "character",
		primary: true,
	},
	{
		key: "selectedIps",
		label: "IP",
		placeholder: "学園アイドルマスター",
		prefix: "ip",
		primary: false,
	},
	{
		key: "selectedAuthors",
		label: "作者",
		placeholder: "作者名・ID",
		prefix: "author",
		primary: false,
	},
	{
		key: "selectedProjects",
		label: "プロジェクト",
		placeholder: "Summer Visuals",
		prefix: "project",
		primary: false,
	},
];

export const MOCK_MEDIA: MockMedia[] = [
	{
		id: "field",
		name: "scenery_field_summer.jpg",
		extension: "JPG",
		src: "https://picsum.photos/seed/solid-field/960/720",
		resolution: "3840 × 2160",
		size: "4.2 MB",
		tags: ["scenery", "summer", "sky", "field"],
	},
	{
		id: "night",
		name: "city_after_rain.png",
		extension: "PNG",
		src: "https://picsum.photos/seed/solid-night/720/720",
		resolution: "2048 × 2048",
		size: "3.8 MB",
		tags: ["city", "night", "rain"],
	},
	{
		id: "coast",
		name: "coastal_drive.jpg",
		extension: "JPG",
		src: "https://picsum.photos/seed/solid-coast/960/720",
		resolution: "4096 × 3072",
		size: "5.1 MB",
		tags: ["coast", "travel", "vehicle"],
	},
	{
		id: "objects",
		name: "soft_shapes.png",
		extension: "PNG",
		src: "https://picsum.photos/seed/solid-objects/720/720",
		resolution: "2048 × 2048",
		size: "2.7 MB",
		tags: ["objects", "pastel", "reference"],
	},
	{
		id: "mountain",
		name: "alpine_lake.jpg",
		extension: "JPG",
		src: "https://picsum.photos/seed/solid-mountain/960/720",
		resolution: "5120 × 2880",
		size: "6.4 MB",
		tags: ["mountain", "lake", "nature"],
	},
	{
		id: "portrait",
		name: "portrait_study.jpg",
		extension: "JPG",
		src: "https://picsum.photos/seed/solid-portrait/720/720",
		resolution: "2400 × 2400",
		size: "3.2 MB",
		tags: ["portrait", "study", "warm"],
	},
	{
		id: "machine",
		name: "machine_companion.png",
		extension: "PNG",
		src: "https://picsum.photos/seed/solid-machine/720/720",
		resolution: "2048 × 2048",
		size: "3.0 MB",
		tags: ["machine", "character", "concept"],
	},
	{
		id: "interior",
		name: "quiet_interior.jpg",
		extension: "JPG",
		src: "https://picsum.photos/seed/solid-interior/960/720",
		resolution: "4200 × 2800",
		size: "5.8 MB",
		tags: ["interior", "light", "architecture"],
	},
	{
		id: "food",
		name: "late_lunch.jpg",
		extension: "JPG",
		src: "https://picsum.photos/seed/solid-food/720/720",
		resolution: "3000 × 3000",
		size: "4.0 MB",
		tags: ["food", "reference", "warm"],
	},
	{
		id: "illustration",
		name: "character_profile.png",
		extension: "PNG",
		src: "https://picsum.photos/seed/solid-illustration/720/720",
		resolution: "2048 × 2048",
		size: "2.9 MB",
		tags: ["character", "profile", "illustration"],
	},
	{
		id: "space",
		name: "deep_space.jpg",
		extension: "JPG",
		src: "https://picsum.photos/seed/solid-space/960/720",
		resolution: "3840 × 2160",
		size: "4.7 MB",
		tags: ["space", "dark", "concept"],
	},
	{
		id: "chair",
		name: "chair_catalog.png",
		extension: "PNG",
		src: "https://picsum.photos/seed/solid-chair/720/720",
		resolution: "1800 × 1800",
		size: "2.1 MB",
		tags: ["product", "chair", "catalog"],
	},
	{
		id: "texture",
		name: "painted_texture.jpg",
		extension: "JPG",
		src: "https://picsum.photos/seed/solid-texture/720/720",
		resolution: "3200 × 3200",
		size: "6.1 MB",
		tags: ["texture", "paint", "reference"],
	},
	{
		id: "bicycle",
		name: "green_bicycle.jpg",
		extension: "JPG",
		src: "https://picsum.photos/seed/solid-bicycle/960/720",
		resolution: "3600 × 2400",
		size: "4.4 MB",
		tags: ["bicycle", "green", "object"],
	},
	{
		id: "architecture",
		name: "white_facade.png",
		extension: "PNG",
		src: "https://picsum.photos/seed/solid-building/720/720",
		resolution: "2160 × 2160",
		size: "3.6 MB",
		tags: ["architecture", "minimal", "white"],
	},
];

export const MOCK_IMPORT_POSTS = [
	{
		author: "@visual_archive",
		id: "import-field",
		media: MOCK_MEDIA[0],
		source: "X / Twitter",
	},
	{
		author: "@night_reference",
		id: "import-night",
		media: MOCK_MEDIA[1],
		source: "X / Twitter",
	},
	{
		author: "coastal-sketch",
		id: "import-coast",
		media: MOCK_MEDIA[2],
		source: "Pixiv",
	},
	{
		author: "product-notes",
		id: "import-objects",
		media: MOCK_MEDIA[3],
		source: "Web page",
	},
];
