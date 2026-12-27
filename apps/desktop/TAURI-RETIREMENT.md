# Tauri から Electrobun への移行記録

デスクトップアプリを [Electrobun](README.md) に統合した。Tauri のホスト、Rust プロジェクト、プラグイン依存と Rust 用 CI は撤去した。接続設定の初回移行と正式配布までの確認事項を以下に記す。

## 分類の前提

ローカルと既存サーバーの両方を維持する。[操作別の分類と件数](IPC.md) は共有契約の操作名を単位とする。

| 分類 | 判断基準 | 撤廃時の扱い |
| --- | --- | --- |
| デスクトップ対応必須 | 現行の画面やその一連の処理を維持するために必要 | 通常 IPC、用途を限定した専用経路、既存サーバーへの HTTP のいずれかで動作を確認する |
| 後回し | 現行画面で独立した用途が見当たらない、または他の取得方法で目的を満たせる | 代替手順を確認する。到達可能な画面に未対応の操作が残る場合は再分類する |
| サーバー専用 | 外部連携やサーバー管理の入口、または Bun 内で完結できる低水準の処理 | ローカルの汎用 IPC に追加しない。リモート利用時の既存機能は HTTP で維持する |

例えば `config.mcpCatalog` は リモート接続中の設定画面から呼ばれるが、対象は接続先の MCP 公開設定なのでサーバー専用とする。一方、`jobs.downloadArtifact` は利用者が成果物を保存するために必須とし、ループバック HTTP 経由で取得する。必須件数をそのまま IPC の追加件数として扱わない。

## 進める順番と合格条件

### 1. SPA と接続先を切り離す

- [x] [共有 SPA](../../packages/desktop-spa/src/main.tsx) を Electrobun の WebView と [ブラウザー用テスト](../server/src/tests/e2e/desktop-app/vite.config.ts) に接続した。
- [x] [クライアント選択](../../packages/desktop-spa/src/orpc-client.ts) と [HTTP 経路](../../packages/desktop-spa/src/infrastructure/fetch-helpers.ts) を整理する。ローカルは IPC と用途別の配信経路、既存サーバーは HTTP を使う。ローカル IPC がない場合に別のサーバーへ接続しない。
- [x] [接続設定](src/connections.ts) は Tauri の一覧と選択を初回に引き継ぐ。Linux の検証で模擬サーバー A → B → 接続不能 → ローカルの順に切り替え、プロジェクトのクエリ結果、同じ ID の画像、ジョブ通知と再起動後の選択を照合した。

### 2. 日常操作を配布版で通す

| 確認先 | 合格条件 |
| --- | --- |
| [画像詳細](../../packages/ui/src/media/connected-media.tsx)・[領域編集](../../packages/ui/src/media/region-workspace-context.tsx) | タグ、評価、関連付け、領域編集と切り出しが保存され、再検索と再起動で反映される。複数画像の移動・コピー・削除はキャンセルと部分失敗でも元ファイルと DB が一致する |
| [管理](../../packages/ui/src/hooks/use-manager-screen-adapter.ts)・[統計](../../packages/desktop-spa/src/routes/statistics.tsx)・[プリセット](../../packages/desktop-spa/src/infrastructure/api/clients/preset-client.ts) | プロジェクト、IP、キャラクター、作者、辞書、重複検出、クラスタリングと統計が開ける。プリセットの保存・復元・更新・削除を確認する |
| [ジョブ](../../packages/desktop-spa/src/routes/jobs.tsx)・[取り込み](../../packages/desktop-spa/src/infrastructure/api-clients/imports-api.ts) | 画像差し替え、入出力、成果物保存、取り込みの保留・承認・取消を通す。失敗の再実行、通知の再接続、二重登録の防止を確認する |
| [外部ビューア](../../packages/ui/src/external-viewer/route.tsx)・[外部ログイン](src/external.ts) | Danbooru と Pixiv で検索から取り込みまで通す。Pixiv の認証・失効・ログアウト・ブックマーク、X の本人確認を試し、許可外 URL を開かない |
| [ソースと配信](src/media-server.ts)・[設定](../../packages/desktop-spa/src/routes/config.tsx) | ローカルフォルダと既存リモートソースをそれぞれ確認する。画像以外の対応形式、原本閲覧、サーバー設定、モデル取得と削除、AI 処理・類似検索・意味検索を確認する |

- [ ] 各行について、対象の接続モード、配布物の版、成功・失敗時の結果を PR に記録する。全画面の初期表示と操作時に未対応呼び出しがないことを確認する。
- [x] [IPC 検査](src/ipc-coverage.test.ts) で必須・後回しの未公開項目がないことを確認した。`sources.events` は `download-error` も転送する。個別の画面操作と外部サービスの検証は上表で別に判定する。

### 3. データと配布を検証する

- [ ] [検証用の保存先](src/main.ts) と正式版の保存先を整理する。既存サーバーの DB、元画像、旧キャッシュを上書きしない。ローカル PGlite は新規作成・旧版からの更新・バックアップ復元を試す。旧 Tauri の接続情報の移行とサーバーのデータ移送は別に扱う。
- [ ] 二重起動、スキャンや AI 処理中の終了、異常終了後の再起動で DB のロック、イベント購読、ワーカーと配信ポートが残らず、処理を再開または再実行できる。
- [ ] 配布対象の OS・CPU を明記し、各対象で開発環境なしの新規インストール、更新、再起動、旧版への復帰を確認する。現在の [配布検証](README.md) は Linux x64 向け。PGlite 拡張、sharp、ONNX Runtime とモデル取得を含めて確認する。

### 4. ビルドと回帰検査

- [CI](../../.github/workflows/main-pr-tests.yml) はデスクトップ SPA のビルドと IPC 検査を実行する。Playwright の `desktop-spa` プロジェクトはブラウザーで共有画面を検査する。
- Linux x64 のインストールと再起動は `bun run --cwd apps/desktop smoke` で検証する。上の未チェック項目は正式配布に向けた確認事項。
