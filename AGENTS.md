<!-- intent-skills:start -->
## Skill Loading

Use the repository’s installed Intent. If it is unavailable, report the missing dependency instead of downloading a replacement.
Before editing files for a substantial task:
- Run `bunx --no-install --package @tanstack/intent intent list` from the workspace root to see available local skills.
- If a listed skill matches the task, run `bunx --no-install --package @tanstack/intent intent load <package>#<skill>` before changing files.
- Use the loaded `SKILL.md` guidance while making the change.
- Monorepos: when working across packages, run the skill check from the workspace root and prefer the local skill for the package being changed.
- Multiple matches: prefer the most specific local skill for the package or concern you are changing; load additional skills only when the task spans multiple packages or concerns.
<!-- intent-skills:end -->

# AGENTS.md - solid-imager

## TanStack Intent の運用

- 小規模な修正・調査・レビューでも、対象技術に関係するスキルをルートで確認する。選んだスキルの `requires` も個別に読み、前提から適用する（[読み込み例](docs/development.md#tanstack-intent)）。
- スキルの例と実装が異なるときは、このリポジトリの規約と対象ワークスペースの依存バージョン・型定義を優先する。Solid 関連では `solid-js#solid-2.0` も読み、Router・Start の旧 API や React 向けの例をそのまま使わない。
- 依存追加・更新や初期設定の例を実行する前に、既存の構成とパッチを確認する。Oracles の探索には導入済みの版を使い、fast-check 互換パッチを維持する。
- DB スキーマ変更は `apps/server` の `db:generate` → `db:check` で検証し、適用時は `db:migrate` を使う。WebMCP のツール公開は既存の `registerWebTools` に集約する。

## プロジェクト概要

AI生成画像などを整理・検索・配信するメディア管理システム。

## 主要ドキュメント

- **UIデザインシステム:** [./DESIGN.md](./DESIGN.md)（実装前に参照し、`bun run design:lint` で検証）
- **API仕様:** [OpenAPI 仕様](./apps/server/public/openapi.json) に対応する HTTP API は `/api`。型付きクライアントには `OpenAPILink` を使う。Scalar API Reference は `/docs/scalar`。
- **API契約:** `packages/core/src/domain/contract/`（共有実装の集約は `packages/backend/src/api/app-router.ts`）
- **Web・デスクトップ共通画面**: [Web ルート](./apps/server/src/routes/)、[Electrobun ホスト](./apps/desktop/src/)
- **Web UI実装状況:** [`./REPORT.md`](./REPORT.md)
- **DBスキーマ:** `packages/db/src/schema.ts` (公開入口は `@solid-imager/db/schema`)
- **開発・管理スクリプト:** [docs/development.md](docs/development.md)（セットアップ、Bun実行、サービス初期化、パス解決）
- **CLI開発:** [apps/cli/README.md](apps/cli/README.md)
- **ブラウザ拡張開発:** [apps/xtracter/README.md](apps/xtracter/README.md)

## 開発ルール & 内部構成

### プロジェクト構成

- **`apps/server`**: `@solid-imager/server` (TanStack Start + oRPC)
- **`apps/desktop`**: `@solid-imager/desktop` (Electrobun 配布検証)
- **`packages/backend`**: `@solid-imager/backend` (共有 oRPC ルーター、DB 接続、ServiceRegistry、ジョブ、ファイル監視)
- **`apps/cli`**: `@solid-imager/cli` (Bun compileによるシングルバイナリ)
- **`apps/xtracter`**: ブラウザ拡張機能
- **`packages/core`**: `@solid-imager/core` (ドメインモデル、Zodスキーマ、contract、リポジトリIF)
- **`packages/application`**: `@solid-imager/application` (ユースケース・アプリケーションサービス)
- **`packages/db`**: `@solid-imager/db` (Drizzleスキーマ、DBリポジトリ実装)
- **`packages/i18n`**: `@solid-imager/i18n`（日本語・英語の文言辞書、翻訳キーと埋め込み引数の型）
- **`packages/ui`**: `@solid-imager/ui` (Shared UI Components)
- **`packages/client`**: `@solid-imager/client` (oRPC client factory)

### サーバー内部構成 (`apps/server/src/`)

- `infrastructure/`: HTTP・MCPの受付、共有バックエンドの起動、server固有のサービスとDB管理。
- `presentation/`: ルート定義, グローバルストア。
- `components/`, `routes/`, `hooks/`: UIおよびルーティング関連。

共通のユースケース・ポートは `packages/application/` に置き、server固有のサービス実装は `apps/server/src/infrastructure/services/` に置く。

### コア内部構成 (`packages/core/src/domain/`)

- ドメインごとにディレクトリを分離（`media`, `tags`, `characters`, `ips`, `authors` 等）。
- 各ドメイン配下に `schemas.ts` を配置し、Zodスキーマを定義する。
- APIやドメイン境界で共有する型はZod schemaから `z.infer` で導出し、同じデータ構造の型を別に手書きしない。

### パッケージの公開 API

- すべてのワークスペースは内部利用とし、`package.json` に `"private": true` を設定する。
- 境界をまたぐimportは `package.json` の `exports`、パッケージ内は相対import。TypeScript・Vite・Vitestでworkspace解決を共用する。
- 実行用アプリは `apps/*`、共有機能は `packages/*`。oRPC router実装は `packages/backend` 内、クライアントの契約型は `@solid-imager/core/contract` から取得する。
- ドメイン型・schema・portは `@solid-imager/core/media` など機能別入口、HTTPパスは `@solid-imager/core/http` を使う。
- ユースケースへ必要なrepository操作だけを渡し、serverでapplication factoryに依存を注入する。用途別port・移行先は[パッケージ境界](docs/architecture/workspace-public-api.md)を参照。
- DB組み立ては `@solid-imager/db` の `createRepositories`、テーブルは `@solid-imager/db/schema`。
- Web/ElectrobunのTailwindは `@solid-imager/ui/tailwind-preset` を使い、共有部品のクラス探索範囲は `theme.css` で指定する。
- `bun run lint:boundaries` で設定・スクリプト・テストを含む境界越え・未公開入口・未宣言workspace依存を検出する。
- 固定の画面文言は `@solid-imager/i18n` の `t` と日英辞書を使う。共通操作は `actions.*` を再利用し、文を連結せず埋め込み引数で表す。UI・通知・アクセシブル名・フォーム検証に直書きを追加すると `bun run lint:ui-text` が失敗する。技術的な識別子、ユーザーデータ、サーバーからの詳細は翻訳しない。新しい表示先を導入する場合は検査ルールと回帰ケースも追加する。運用は [文言と表示言語](docs/development.md#文言と表示言語) を参照。
- 状態と画面の入口を分ける（例: `@solid-imager/ui/search/state`、`@solid-imager/ui/screens/jobs`）。状態だけの利用で画面を読み込ませない。

### アーキテクチャルール (Clean Architecture)

- **依存方向:** `infrastructure` -> `application` -> `core` (Domain)。コアは他へ依存しない。
- **リポジトリ層:** DB行は `packages/db/src/repositories/` のmapperで変換し、二重キャストで不整合を隠さない。
- **セキュリティ:** 機密情報を含み得るエンティティは公開フィールドを明示したSafe DTOへ変換する。
- **データベース:** エンティティIDのDB既定値はUUID v7。中間テーブルは `media_{entity}` 命名とし、複合PKは各schemaに従う。
- **型安全性:** アプリケーション本体コードで `any`、不要な `unknown`、`as unknown as ...`、`as any` による型のごまかしは禁止。外部ライブラリ境界では公開型、型ガード、Zod schema、明示的 mapper を優先し、やむを得ない場合は最小スコープに限定して理由をコメントする。テストコードの mock では例外的に許容する。

## 共通の実装規約

- 型だけのimportは `import type`。名前付きexportを使用し、default exportは避ける。
- クラスの可視性は `private` / `protected` を使い、`#private` や明示的な `public` は使わない。再代入しないプロパティは `readonly`。
- 型・クラスはUpperCamelCase、変数・関数はlowerCamelCase、グローバル定数はCONSTANT_CASE。識別子の先頭・末尾の `_` は避ける。
- `var`、`namespace`、`const enum`、プリミティブのラッパーインスタンス、`eval` / `Function` は使わない。厳密等価比較を使い、意味のない `{}` 型は避ける。
- 明白な型は推論を使い、オプショナル値は `?`、単純な配列は `T[]` を優先する。JSDocにTypeScriptと重複する型を書かない。
- Bun固有APIはserver側で利用できる。ブラウザ・Electrobun・共有パッケージではNode互換APIまたはWeb標準APIを優先する。
- 通常のコード修正では開発サーバーを起動しない。UI・ブラウザ検証に必要な時は既存ポートを確認して起動する。
- 一覧・検索・メディア詳細・関連付け編集・タグ編集の操作配置を変更したら、`bun run review:ui` で撮影し、出力先の `review.md` に沿って両幅の画像を比較する。変更箇所が写っていない場合は対象の状態も確認する。ホバー・フォーカス・タッチ・複数選択の各状態で、操作の重なり、メニューとの重複、常時表示の必要性を確認する。既存UIから外れた配置や誤操作の原因を修正し、再撮影して確認する。[画面レビューの手順](docs/development.md#aiによる画面レビュー)
- フォーマットは `.oxfmtrc.json`、lintは `.oxlintrc.json` を正本とし、クォートやインデントの規則を別に重複定義しない。

## Web toolchain

- Web UI・CSS・クライアント側JSの実装前に、外部スキル `modern-web-guidance` で関連ガイドを検索・取得する。CLIは1.0.0以降を使い、導入・更新は [docs/development.md](docs/development.md#modern-web-guidance) を参照する。
- Viteを開発サーバーとビルドに使用する。
- Vitestをunit/integration testに使用する。
- Oxlintをlint、Oxfmtをformatに使用する。Oxlintのtype-awareルールと`@shadcn/lint`を有効化する。
- 依存取得後は `bun install`、検証時は `bun run check` と `bun run test` を実行する。
