export default {
	app: {
		name: "SolidImagerProbe",
		identifier: "dev.solid-imager.probe",
		version: "0.0.1",
	},
	runtime: { exitOnLastWindowClosed: false },
	build: {
		mainProcess: "bun",
		bun: {
			entrypoint: "src/main.ts",
			define: { "process.env.NODE_ENV": JSON.stringify("production") },
			external: [
				"sharp",
				"@electric-sql/pglite",
				"@electric-sql/pglite/*",
				"@electric-sql/pglite-pgvector",
			],
		},
		views: { mainview: { entrypoint: "src/view.ts" } },
		copy: {
			".runtime/spa/electrobun.html": "views/mainview/index.html",
			".runtime/spa/assets": "views/mainview/assets",
			".runtime/node_modules": "node_modules",
			".runtime/drizzle": "drizzle",
			".runtime/inference-worker.cjs": "bun/inference-worker.cjs",
			".runtime/_libs": "bun/_libs",
		},
	},
};
