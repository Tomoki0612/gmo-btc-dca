# フロントエンド（Vite）

## Deployment

本番は **Cloudflare Pages** で配信しています。`main` ブランチへの push で自動ビルド・デプロイされます。

### Cloudflare Pages 設定

| 項目 | 値 |
|---|---|
| Framework preset | 任意 |
| Build command | `npm run build` |
| Build output directory | `build` |
| Root directory | `frontend` |
| Node.js | `.node-version` で指定 |

Pagesに `NODE_VERSION=20` を設定している場合は、変数を削除して `.node-version` を使うか、
同ファイルと同じバージョンに更新してください。

バックエンド接続先には次の環境変数がすべて必須です。本番への誤接続を防ぐため、
1つでも未設定なら`npm start`と`npm run build`は失敗します。

| 環境変数 | SAM Output |
|---|---|
| `REACT_APP_API_BASE_URL` | `ApiBaseUrl` |
| `REACT_APP_COGNITO_USER_POOL_ID` | `UserPoolId` |
| `REACT_APP_COGNITO_USER_POOL_CLIENT_ID` | `UserPoolClientId` |

ローカル設定例は `.env.example` を参照してください。

API側のSAMパラメータ`FrontendOrigin`にも、ここでデプロイするフロントURLを末尾の
スラッシュなしで設定してください。

### API認証

ログイン後、`fetchAuthSession()` で取得したCognito IDトークンを、バックエンドAPIの
`Authorization` ヘッダーへ設定する。外部API（mempool.space）にはトークンを送信しない。

API Gateway、Cognito Authorizer、CORS、Lambda実行権限はすべて
`aws-lambda/template.yaml` で管理します。個別のAWS CLI設定は不要です。

### 二段階認証

CognitoでTOTPを必須にし、既存のAuthenticatorが初回のQR登録と次回以降のコード入力を扱います。
無料の単体アプリBitwarden AuthenticatorでQRコードを登録してください。発行元は「ツミビット」です。
コードが拒否された場合は端末の時刻を自動設定にし、新しい6桁コードで再試行します。
SMSは使いません。QR生成のための外部サービスも追加しません。
本番への適用順序と端末紛失時の手順は[バックエンドの説明](../aws-lambda/README.md#bitwarden-authenticatorでの二段階認証)を参照してください。

## ローカル開発

- `npm ci` でロックファイルどおりに依存をインストールします。
- `npm start` で開発サーバーを起動します。既定は `http://localhost:3000` です。
- `npm test` でユニットテストを実行します。
- `npm run build` で本番ファイルを `build` に生成します。
- `npm audit --package-lock-only --ignore-scripts` で依存関係を監査します。

## 積立ホームとリリース順序

**main へのマージ前に、同じ版の AWS SAM スタックを更新してください。**
購入 Lambda が `paused` を認識することと、設定 API が `paused`・`buyingPower`・
`nextCursor` を返すことが前提です。古い購入 Lambda に戻すと停止中の積立も
実行されるため、ロールバック前にスケジュールを確認してください。

- ホームには保存済みの予定を日本時間で表示します。積立設定の下書きは
  画面を切り替えても維持されます。再読み込みやサインアウトで破棄されます。
- 一時停止は、停止後に設定を読み取る購入処理に適用されます。進行中の注文は
  取り消さず、注文照合は続きます。停止中に設定を保存しても再開しません。
  GitHub Actions 版の購入スケジュールは独立しています。
- 買付余力は GMO コインの現物買付余力を使用します。取得できない場合は
  不足額を推測しません。更新ボタンで残高と履歴を再取得できます。
- 履歴は `nextCursor` をたどり、成功した実購入の投入額とBTC数量を合計します。
  平均取得単価は合計投入額÷購入数量です。参考損益は購入数量×現在のBTC価格から
  合計投入額を引いた値です。売却や外部からの入出金を含む口座損益とは異なります。
- 送金手数料はアカウントメニューから開けます。
