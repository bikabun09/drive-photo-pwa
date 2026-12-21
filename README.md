# iPhonedrive (PWA)

iPhoneの写真をGoogleドライブの専用フォルダ（`iPhonedrive`）へ**撮影日順**にコピー＆閲覧するPWAアプリです。

## 主な機能

- **専用フォルダ自動管理**: Googleドライブに `iPhonedrive` フォルダがなければ自動作成して保存
- **撮影日順の並び替え両対応**:
  - ブラウザ上で写真のEXIF撮影日時（HEIC/JPEG対応）を自動読み取り
  - ファイル名を `YYYYMMDD_HHmmss_元ファイル名` に自動リネーム（Driveの「名前順」で撮影日順になる）
  - Drive APIの `createdTime` / `modifiedTime` も撮影日時に設定（Driveの「最終更新日順」でも撮影日順になる）
- **重複コピー防止**: ファイルハッシュ（`appProperties.fileHash`）とファイル名で既存チェックし、コピー済みの写真は自動スキップ
- **撮影日順ギャラリー**: 月別セクション表示・昇順/降順切替・フルスクリーン拡大表示・ゴミ箱移動

## セットアップ手順

### 1. Google Cloud Console で OAuth クライアントIDを作成

1. [Google Cloud Console](https://console.cloud.google.com/) でプロジェクトを作成（または既存を選択）
2. **APIとサービス → ライブラリ** から **Google Drive API** を有効化
3. **OAuth同意画面** を設定（User Type: 外部 / 公開ステータス: テスト）し、「テストユーザー」に自分のGoogleアカウントを追加
4. **認証情報 → 認証情報を作成 → OAuth クライアント ID** で「ウェブアプリケーション」を選択
5. **承認済みの JavaScript 生成元** にアクセスするURLを登録:
   - ローカルテスト用: `http://localhost:5173`
   - iPhoneから使う場合: 実際のHTTPS URL（例: Tailscale Serve / Cloudflare Pages / Vercel のURL）
   ※ Google OAuth は `localhost` 以外のアクセスでは **HTTPS** が必要です
6. 発行されたクライアントIDを `.env` に書く（またはアプリ右上の歯車アイコンから入力）

```bash
cp .env.example .env
# .env の VITE_GOOGLE_CLIENT_ID にクライアントIDを設定
```

### 2. ローカル起動（Ubuntu）

```bash
pnpm install
pnpm dev
```

ブラウザで `http://localhost:5173` を開くと動作します。

### 3. iPhoneでアプリとして使う

1. ビルド（`pnpm build`）した `dist/` をHTTPS公開する（例: Cloudflare Pages / Vercel の無料枠、または自宅Ubuntuで Tailscale Serve によるHTTPS公開）
2. iPhoneの Safari でそのURLを開く
3. 共有ボタン → **「ホーム画面に追加」** をタップ
