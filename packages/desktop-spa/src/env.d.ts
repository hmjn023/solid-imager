/// <reference types="vite/client" />

interface ImportMetaEnv {
	readonly VITE_API_URL: string;
}

interface ImportMeta {
	readonly env: ImportMetaEnv;
}

interface Window {
	solidImagerDesktop?: import("@solid-imager/core/contract").DesktopBridge;
}
