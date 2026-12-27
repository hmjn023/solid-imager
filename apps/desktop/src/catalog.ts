export const catalog = [
	{
		id: "ccip",
		name: "CCIP",
		repo: "deepghs/ccip_onnx",
		revision: "eb2acdd29af1703388d3d0c04221add322bc9110",
		files: [
			{
				path: "ccip-caformer-24-randaug-pruned/model_feat.onnx",
				bytes: 150248245,
				sha256:
					"4ea118d16496274f4f6e08d3afc768cc592389e8f7f32f8732ce2215c228ac5f",
			},
			{
				path: "ccip-caformer-24-randaug-pruned/model_metrics.onnx",
				bytes: 1649,
				sha256:
					"7e4646fdfbe369ad485b227ec47ac4092c98b8deef3af44e19fdbd8ba7bc25c1",
			},
		],
	},
	{
		id: "pixai",
		name: "PixAI Tagger v0.9",
		repo: "deepghs/pixai-tagger-v0.9-onnx",
		revision: "d8cf666911a2c3d10d586d7823259192313c7eb7",
		files: [
			{
				path: "model.onnx",
				bytes: 1271365854,
				sha256:
					"a8d479098b5e23f253543c93df42391736abbb77c21c2efd3a513b9cda7b3657",
			},
			{
				path: "selected_tags.csv",
				bytes: 596868,
				sha256:
					"76b5dd39354a7a4d9baefb94d63b44a09a4934ee15303b7eb86c38f2128eb68a",
			},
			{
				path: "thresholds.csv",
				bytes: 55,
				sha256:
					"675e7df423bb3e70da30d95f293db6ae1fe5f77e71c975699522da60698fbf18",
			},
		],
	},
	{
		id: "gemma",
		name: "EmbeddingGemma 2 Q8",
		repo: "onnx-community/embeddinggemma-2-ONNX",
		revision: "daa72c51243991dfcaf9f9137d2c573d8f7790c0",
		files: [
			{
				path: "onnx/model_quantized.onnx",
				bytes: 495165,
				sha256:
					"d06edd601f851c633a2519304cbeb8dc6170d7ceb61b436625c17fb9b6e74953",
			},
			{
				path: "onnx/model_quantized.onnx_data",
				bytes: 313724928,
				sha256:
					"278a7ff1248c3618e4bd11a607fc54f7bdc7778854230f3956d3f86bd9db4f3b",
			},
			{
				path: "onnx/vision_encoder_quantized.onnx",
				bytes: 162495,
				sha256:
					"bb0de2df53a2448a32dc7908a187c168c8afd514d4d6f674f7f46024875fa4e3",
			},
			{
				path: "onnx/vision_encoder_quantized.onnx_data",
				bytes: 195228672,
				sha256:
					"3dabd69c0a36e9a8771ad82030dde74daa5a0e02b7047a5d3f3382b1137bab89",
			},
			{
				path: "tokenizer.json",
				bytes: 32170510,
				sha256:
					"4d777ef5bdc1aa36227abdfb77c3e49e7b9c892d16e1b6bda41c393504828be4",
			},
		],
	},
] as const;
