# ツミビットを Umbrel で運用する

対象は単一利用者の GMO コイン現物 BTC 積立。既存の AWS 版と GitHub Actions 版を変更せず、独立したアプリとして検証する。初期状態は試算モードかつ一時停止。購入を逃しても過去分は自動発注しない。

## 移行設計

| 現行 | Umbrel 版 | 確認点 |
|---|---|---|
| Cloudflare Pages / React | 同じ画面部品をローカル配信 | Cognito と外部の API URL を使わない |
| API Gateway / Cognito | app_proxy + FastAPI + パスワードと TOTP | セッション、更新競合、認証失敗時の拒否 |
| Lambda / EventBridge | 1 プロセスの毎分チェック | JST の正時だけ判定。起動直後の追い掛け発注なし |
| DynamoDB | 永続領域の SQLite | 注文前の記録、時間枠の一意制約、復旧時の再照合 |
| SSM | ホストで管理する読取専用の秘密ファイル | 画面・ログ・イメージ・履歴に鍵を含めない |
| SNS / Discord | アプリ内記録と任意の Discord 通知 | 通知失敗と発注の成否を分離 |

## 取引の境界

- 金額、曜日、毎月の日付、JST 時刻、ボーナスの扱いは既存版と照合する。注文は積立スケジュールからのみ。手動発注 API は用意しない。
- 同一 JST 時間枠を SQLite の書き込みトランザクションで確保し、未確定履歴をコミットしてから一度だけ注文要求を行う。DB と取引所は別システムのため完全な exactly-once は保証できない。
- 応答喪失や書き込み失敗なら未確定のまま止める。注文 ID が既知なら参照 API のみで照合する。応答喪失時は発注前に保存した clientOrderId で注文情報を照会し、一意に特定できなければ取引所の履歴と突き合わせる。未確定のまま次の実注文を許可しない。
- 試算の履歴は実績から分離する。売買権限を持つ鍵を試験に使わない。常時稼働の AI エージェントや監視アプリには秘密ファイル、DB、Docker ソケットを共有しない。

## 切り替えの受入条件

1. 隔離した環境で試算、停止・再開、注文応答喪失、複数起動、バックアップ復旧を検証する。
2. 旧環境の設定、全履歴、未確定注文を確認し、機密を取り除いたコピーを停止状態で移す。件数・最終約定・累計金額・BTC 数量を照合する。
3. 本人が切り替えを決めた後に限り、旧 EventBridge と GitHub Actions の発注経路が両方停止し、実行中の処理がないことを確認する。最終差分を再確認し、次の未実行枠より前に設定する。AWS とローカルの排他制御は共有されない。
4. 戻す場合も先に Umbrel 側を停止し、取引所で最終約定を確認する。復元後に過去の DB だけを根拠に再開しない。

本番データの移送、鍵の登録、旧環境停止、イメージの公開、実注文はこの開発作業には含めない。

## ローカル試験（Docker Compose）

リポジトリ直下から実行。Linux では実行ユーザーの UID/GID 1000 に data の書き込みと keys の読み取りが必要。空のディレクトリで始める。

```sh
mkdir -p umbrel/data umbrel/keys
chmod 700 umbrel/data umbrel/keys
docker compose -f umbrel/compose.yaml up -d --build
docker compose -f umbrel/compose.yaml exec web python -m app.admin init
```

管理端末で自分だけのパスワードを設定し、表示される TOTP 秘密値を認証アプリに手動登録してコードで確認する。録画・共有端末を避け、秘密値は安全な別媒体にも保管する。初回登録を繰り返してアカウントを上書きする機能はない。端末の時刻を合わせる。

同じマシンから http://127.0.0.1:18791 を開く。リモート検証時は SSH ポート転送などの暗号化された経路を使う。通常の LAN に平文で公開しない。初期登録後、試算の表示を確認して金額と時刻を保存し、再開する。毎時 00 分の判定後、右上のメニューを開き直して記録を確認。試算は予定額だけを記録し、GMO の注文 API は呼ばない。ネットワーク手数料表示を開いた場合のみ、ブラウザは mempool.space にアクセスする。

## Umbrel 用ビルドと配布

- 試験用 Compose とストア版は別インストール。どちらか一方を使う。アプリのポートは 18791。Umbrel 版は app_proxy の認証を維持し、コンテナのポートを直接公開しない。
- 次のコマンドは ARM64 のローカルビルド例。対応する Docker Buildx と必要に応じてエミュレーションが必要。

```sh
docker buildx build --platform linux/arm64 --load -f umbrel/Dockerfile -t tsumibit-local:0.1.0 .
```

- ストア版は配布用テンプレート。公開やレジストリへの push は自動実行しない。レビュー済みイメージを Umbrel が取得できるレジストリに用意し、実際の digest を指定して次を実行する。

```sh
python3 umbrel/package-store.py "$IMAGE_WITH_DIGEST" ../tsumibit-store
```

- 生成先の内容を専用 Git リポジトリのルートに置き、その URL を Umbrel の Community App Store に登録する。この開発リポジトリの URL を直接登録してもインストールできない。データや秘密ファイルはストアに入れない。
- インストール後の初期登録は web コンテナの対話端末から `python -m app.admin init`。ホストのアプリ用データ下の db が /data、keys が /keys。アプリ側の認証は Umbrel へのログインとは独立している。

## 運用

- /keys は読み取り専用。必要なら gmo.json に apiKey と apiSecret の2項目を持つ JSON オブジェクトを配置する。ファイルは UID 1000 のみ読み取り可能にして、検証中は照会専用。Discord の任意の Webhook URL は discord ファイルに置く。秘密情報は平文のため OS、バックアップと管理者の権限を制限する。
- enable-live ファイルがなくても試算と残高照会は動作する。本番を有効にするには事前の受入確認・旧系停止・取引専用権限の確認後に管理端末で enable-live の内容を厳密に `ENABLE REAL ORDERS` とする。設定はプロセスの起動時に読み込む。ファイル削除だけで稼働中の発注は止まらない。緊急時はアプリ停止と取引所側の API キー失効を行い、注文状況を確認する。
- 本番起動時は常に一時停止。画面から再開するまで実注文は行わない。セッションは30分有効で、再ログインすると以前のセッションは無効。履歴と残高は手動更新できる。
- Discord は本番時のみ。通知は失敗時に再送し、通信状況によって重複する場合がある。試算中は残高不足の通知も送らない。
- 取引所の成行注文では見積価格と約定価格が異なることがある。履歴の数量・価格・手数料は約定結果を参照する。結果不明なら次の実注文も保留する。ID のあるものは5分ごとに参照する。取引所の注文 ID が不明なら、JST の時間枠から作った clientOrderId で検索する。照合できない場合は人手による確認とデータ修復が必要。未確定記録を単に削除しない。
- 旧版の GET /settings の公開項目と GET /history の全ページの items をまとめた JSON（settings と items）を、空の移行先にのみ `python -m app.admin import` の標準入力で渡す。認証情報は含めない。試算に使った DB と移行先は分ける。
- 移行前に履歴 ID と注文 ID の重複、未確定注文を確認する。成功した購入には正の整数の金額（円）と正の有限な BTC 数量が必要。違反があれば設定を含む取込全体を取り消す。注文 ID のない旧履歴は注文単位の重複判定ができないため、事前に取引所の履歴と突き合わせる。注文 ID が `DRY_RUN` の購入は移行対象から除く。
- バックアップはコンテナ内で `python -m app.admin backup backup01` を実行し、/data/backup01.sqlite を暗号化して別媒体へ退避。TOTP 秘密値を含む。鍵ファイルは別管理。復旧時はプロセスを停止し、空の別ディレクトリに tsumi.db として戻し、鍵なしの試算状態で確認する。

## 回帰テスト

リポジトリ直下で以下を実行する。外部サービスの鍵は使わない。ブラウザ試験では毎回、一時 DB と使い捨てのログイン情報を作成する。

```sh
python -m pip install -r umbrel/requirements.txt
(cd umbrel && python -m unittest -v test_local)
(cd frontend && npm ci && npm test)
node umbrel/build.mjs
python -m pip install playwright
python -m playwright install chromium
(cd umbrel && python browser_smoke.py)
```

既存の Chromium を使う場合は CHROMIUM_PATH にその実行ファイルを指定する。PR の ARM64 ジョブはビルドと起動確認だけを行い、レジストリ公開、実機への配布、鍵の設定を行わない。
