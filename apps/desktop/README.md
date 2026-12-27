# Electrobun 配布検証

Linux x64（glibc）のデスクトップ向けに、PGlite と sharp を同梱した検証専用アプリを作る。画面は開かず、処理後に Electrobun を終了する。既存のサーバや Tauri のデータは使わない。

## 実行

ルートで `bun install` を実行した後、次のコマンドで stable ビルドからインストール、再起動まで検証する。初回は Electrobun の CLI が Hutch とランタイムを取得する。

```sh
bun run --cwd apps/desktop smoke
```

GTK と WebKitGTK 4.1、tar、利用可能なディスプレイが必要。画面のない Linux では Xvfb と xauth を用意して実行する。

```sh
xvfb-run -a bun run --cwd apps/desktop smoke
```

ビルドだけなら `bun run --cwd apps/desktop build`、生成済みの `artifacts/linux-x64-SolidImagerProbe-Setup.tar.gz` の再検証は `bun run --cwd apps/desktop verify` を使う。

## 判定

検証スクリプトは一時 HOME にインストールし、配布物のネイティブランチャーを別プロセスで2回起動する。両方の終了コードが 0 で、次の順に結果が出れば成功。

- `PASS write` で PGlite に vector と pg_trgm を作成し、ベクトルを1件保存する。sharp で 128×96 の PNG から 32×24 の可逆 WebP を生成し、復号した寸法と先頭画素を照合する。
- `PASS read` で前回の DB から行を読み、ベクトルの距離と文字列類似度がともに 1 であることを確認する。WebP も再度読み込んで検査する。

終了時に一時 HOME を削除する。インストーラーを手動で実行した場合は通常のユーザー環境にインストールされ、アプリは `~/.solid-imager-probe/` にデータを保存する。

## 同梱方式

`electrobun.config.ts` で PGlite、pgvector、sharp をバンドル対象から外す。`scripts/stage.ts` が必要なパッケージをステージングし、Hutch が `Resources/app/node_modules` にコピーする。これにより、WASM、拡張アーカイブ、sharp のネイティブモジュールと libvips を各ローダーから相対参照できる。

sharp の依存や対象 OS、CPU、libc が変わる場合はステージング対象を見直す。この検証には既存の全マイグレーション、WebView 描画、CEF は含めていない。
