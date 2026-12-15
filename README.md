# tgs-promo-site

東京ゲームショウ（TGS）への出展を紹介するプロモーションサイトです。ロボットのコックピットに搭乗する演出の、**3Dコックピット風 SPA**（Three.js 使用）です。学生制作のゲーム作品、ドキュメンタリー、Steam 公開作品、学校の紹介を、1つのサイトにまとめています。

## 特徴

- Three.js による3D背景と、コックピット風のUI（HUD・レーダー・搭乗/脱出ボタン）
- 画面ごとの切り替え（ホーム・ゲーム一覧・ドキュメンタリー・Steam・学校紹介）を、3Dの遷移演出でつなぐ
- WebGL に対応しない環境では、2D の背景に切り替わる
- スマホでの閲覧を主に想定したレスポンシブ対応
- ビルド不要。HTML・CSS・JavaScript のみで、サーバーさえあれば公開できる

## 技術構成

| 区分 | 技術 |
|---|---|
| 3D | Three.js（ESM。CDN から読み込み）/ GLB モデル |
| アニメーション | GSAP（`sample/js/vendor/`） |
| 画面 | 素の HTML / CSS / JavaScript（`<template>` で画面を差し替え） |
| 掲載データ | `sample/data.js` と `sample/data/*.json`。CSV から生成するスクリプトつき |
| 公開 | 静的ファイルをレンタルサーバーに手動アップロード |

## ディレクトリ構成

```text
sample/
├── index.html           サイト本体（3Dコックピット風SPA）
├── index-b.html         別デザイン案
├── data.js              ゲーム作品・Steam・学校情報のデータ
├── data/                ドキュメンタリー・声・出展情報（JSON）
├── css/                 スタイル（tokens / base / content / core-3d / ui-fx / responsive）
├── js/
│   ├── core/scene.js    3Dシーン（Three.js）
│   └── ui/              画面の制御・演出
└── img/                 サイトで使う画像
assets/
├── glb/                 3Dモデル
├── games/               ゲーム作品のサムネイル（WebP）
└── img/                 ロゴ・写真
tools/
├── dev-server.js        ローカル確認用の静的サーバー
├── build-dist.sh        公開用ファイル一式（TGS_site/）の生成
├── import-content.js    CSV から sample/data.js を生成
└── check-glb-model.js   差し替える GLB が scene.js と合うかの事前チェック
掲載情報_入力用/          掲載データの入力用 CSV テンプレートと記入ルール
```

## ローカルで確認する

`file://` で直接開くと、ESM と GLB の読み込みがブラウザにブロックされて動きません。ローカルサーバー経由で開いてください。

```bash
node tools/dev-server.js 8080
```

ブラウザで `http://localhost:8080/sample/index.html` を開きます。

依存パッケージのインストールは不要です。`npx http-server . -p 8000 -c-1` や `python3 -m http.server 8000` でも確認できます。

> `npx serve` は使わないでください。`/sample/index-b.html` が `/sample/index-b/` にリダイレクトされ、相対パスがずれて全アセットが 404 になります。

### スマホ実機で確認する

PC とスマホを同じ Wi-Fi につなぎ、ローカルサーバーを起動したうえで、スマホのブラウザから `http://<PCのIPアドレス>:8080/sample/index.html` を開きます。

## 掲載データを更新する

作品・Steam・学校の情報は CSV で管理しています。

1. `掲載情報_入力用/` の CSV に記入する（列の意味は同フォルダの `README.md`）
2. `node tools/import-content.js` で `sample/data.js` を再生成する

`title` が空欄の行は、データを創作しないために反映されず、スキップした件数が表示されます。

## 公開用ファイルを作る

```bash
bash tools/build-dist.sh
```

`TGS_site/` に、公開ルートにそのまま置ける一式が生成されます。中身を FTP/SFTP で、バイナリモードでアップロードします。詳しい手順は [デプロイ手順.md](デプロイ手順.md) を参照してください。

## ドキュメント

| ファイル | 内容 |
|---|---|
| [役割分担.md](役割分担.md) | サイト構造（ブロック1〜13）、フェーズ、ブランチ運用 |
| [情報設計.md](情報設計.md) | 画面ごとの情報の優先順位、ホーム構成、ナビ設計 |
| [掲載情報一覧.md](掲載情報一覧.md) | 掲載するデータ項目の定義 |
| [index-b拡張仕様.md](index-b拡張仕様.md) | 別デザイン案の拡張仕様 |
| [デプロイ手順.md](デプロイ手順.md) | 公開用ファイルの生成とアップロード |
| [CLAUDE.md](CLAUDE.md) | Claude Code 向けのプロジェクトルール |

## Claude Code のスキル

`.claude/skills/` に、作業を支援するスキルを入れています。

| スキル | 内容 |
|---|---|
| `block-check` | これから触る内容がどのブロックに当たるかを判定し、必要なブランチ運用を示す |
| `phase2-branch` | コンテンツ層の担当者ブランチの作成と、PR までを支援する |
| `content-fill` | `掲載情報一覧.md` の実データをテンプレートに差し込む |
| `pair-review` | 3Dコア層の差分を、Three.js 未経験者向けにレビュー観点つきでまとめる |

## 開発の進め方

- コミットメッセージは日本語で、Conventional Commits（`feat:` / `fix:` / `docs:` など）に従う
- `.env*` はコミットしない
- 3Dコア層は2人で同じブランチで交互に作業し、コンテンツ層は担当ごとにブランチを分けて PR で `main` に取り込む
