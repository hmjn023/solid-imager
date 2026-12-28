# デスクトップ移行記録

Tauri の Rust ホストとプラグインを撤去した後、Electrobun で使用していた独立した Solid SPA と専用の oRPC 転送処理を廃止した。現在は [Web 版の SSR と API を同梱](README.md)し、WebView の JSON API とネイティブ操作を Electrobun RPC でホストに渡す。

旧 Tauri の設定は [connections.ts](src/connections.ts) で初回のみ読み取る。元のファイルは書き換えない。既存の Electrobun のデータディレクトリとアプリ ID は維持する。
