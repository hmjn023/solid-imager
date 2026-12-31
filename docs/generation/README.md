# 生成プリセットと生成記録の API

Solid Imager はプリセット、参照画像、生成済みの画像と記録を管理する。生成の実行と進捗の管理は外部ツールで行う。

## プリセットを読み出す

「管理」→「生成プリセット」で作成・編集・複製・削除できる。画像のメニューで「プリセットに登録」を選ぶと、その画像をサムネイルと参照画像に設定した状態で登録画面が開く。

以下の例では `BASE` に Solid Imager のオリジンを設定する。API の型と必須項目は [OpenAPI 仕様](../../apps/server/public/openapi.json) またはサーバーの `/docs/scalar` で確認できる。

```sh
curl --fail-with-body "$BASE/api/generation-presets?kind=outfit"
curl --fail-with-body "$BASE/api/generation-presets/$PRESET_ID"
curl --fail-with-body "$BASE/api/sources/$SOURCE_ID/media/$MEDIA_ID/content" -o reference.png
```

一覧は `kind`、`name`、`characterId` で絞り込める。種別は `character`、`outfit`、`style`、`background`、`composition`。参照画像には `references[]` の `sourceId` と `mediaId` を使う。参照先が削除された場合は `missingReferences` と `missingCharacter` を確認する。

## 画像と生成記録を保存する

クライアント側で実行ごとに UUID を発行し、同じ実行の各出力には異なる `output.artifactId` を付ける。次は `record.json` の例。実行時のプリセットを `snapshot.settings.presets` に ID と設定を含めて保存すると、その後プリセットを変更・削除しても元の条件を確認できる。

```json
{
  "id": "0fd40931-5350-49cd-9472-9cfe97084f44",
  "promptId": "prompt-123",
  "snapshot": {
    "settings": {
      "presets": [], "positive": "blue sky", "negative": "",
      "useReferences": false, "useLoras": false, "references": [], "seed": "123"
    },
    "model": "model.safetensors", "revision": "v1",
    "positive": "blue sky", "negative": "",
    "references": [], "loras": [], "changes": []
  },
  "output": {
    "artifactId": "image-001", "node": "9", "row": null, "batch": 0,
    "positive": "blue sky", "negative": "", "seed": "123"
  }
}
```

画像は PNG、JPEG、WebP に対応する。大きなシードは精度を保つため文字列で渡す。保存先の UUID を `SOURCE_ID` に指定する。

```sh
curl --fail-with-body "$BASE/api/generation/import" \
  -F "sourceId=$SOURCE_ID" -F 'file=@output.png;type=image/png' -F 'record=<record.json'
```

同じ実行 ID と出力 ID で再送すると登録済みのメディアを返す。異なる生成条件で同じ実行 ID を再利用すると競合する。画像を変更した場合も新しい出力 ID を使う。

## 既存の画像に記録を追加・取得する

```sh
curl --fail-with-body -X PUT "$BASE/api/generation/media/$MEDIA_ID" \
  -H 'Content-Type: application/json' --data-binary @record.json
curl --fail-with-body "$BASE/api/generation/media/$MEDIA_ID"
```

PUT は同じ記録の再送を受け付け、別の記録による上書きには HTTP 409 を返す。GET は記録がなければ null を返す。詳細画面の「生成情報」で、画像の埋め込み情報と保存した記録を個別に確認できる。「生成条件をコピー」で上記と同じ形式の JSON を取得できる。
