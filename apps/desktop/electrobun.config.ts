export default {
	app: {
		name: "SolidImagerProbe",
		identifier: "dev.solid-imager.probe",
		version: "0.0.1",
	},
	build: {
		mainProcess: "bun",
		bun: {
			entrypoint: "src/main.ts",
			external: [
				"sharp",
				"@electric-sql/pglite",
				"@electric-sql/pglite/*",
				"@electric-sql/pglite-pgvector",
			],
		},
		copy: { ".runtime/node_modules": "node_modules" },
	},
};
