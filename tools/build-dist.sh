#!/usr/bin/env bash
# サーバへアップロードする一式を TGS_site/ に生成する。
#
#   bash tools/build-dist.sh
#
# 対象は sample/index.html（3Dコックピット風SPA版）のみ。
# index-b.html・css/home-b.css・js/ui/home-b.js など、index.htmlが読み込まない
# ファイルは最初からコピー対象に含めない（二人体制の分業やindex-bの動作は考慮しない）。
#
# sample/ 配下のHTML・JSは `../assets/` と親ディレクトリを参照しているが、
# TGS_site ではすべて公開ルート直下に集約するので、コピー後にパスを書き換える。
#
# video/ は同梱しない。公開用の軽量版を用意できず、動画の掲載をやめた
# （2026-09-11）ため、index.html はどこからも video/ を参照していない。

set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$PWD"
SAMPLE="$ROOT/sample"
DIST="$ROOT/TGS_site"

echo "==> TGS_site/ を作り直す"
rm -rf "$DIST"
mkdir -p "$DIST"

echo "==> index.html が実際に読み込むファイルだけをコピー"

copy_file() {
  # $1: コピー元（sample/ または assets/ からの相対パス, 先頭に元ディレクトリを含む）
  local rel="$1"
  local src="$2"
  mkdir -p "$DIST/$(dirname "$rel")"
  cp "$src/$rel" "$DIST/$rel"
}

# --- HTML / .htaccess ---
copy_file "index.html" "$SAMPLE"
copy_file ".htaccess" "$SAMPLE"

# --- CSS（index.htmlの<head>が読むもののみ。home-b.cssは対象外） ---
for f in tokens base content core-3d ui-fx responsive; do
  copy_file "css/$f.css" "$SAMPLE"
done

# --- JS（index.htmlの<script>が読むもののみ。home-b.jsは対象外） ---
copy_file "js/vendor/gsap.min.js" "$SAMPLE"
copy_file "js/ui/main.js" "$SAMPLE"
copy_file "js/ui/home-extras.js" "$SAMPLE"
copy_file "js/core/scene.js" "$SAMPLE"
copy_file "data.js" "$SAMPLE"

# --- 掲載データ（data.js / home-extras.js が非同期取得するJSON） ---
copy_file "data/documentary.json" "$SAMPLE"
copy_file "data/voices.json" "$SAMPLE"
copy_file "data/eventInfo.json" "$SAMPLE"

# --- 画像（コード（HTML/CSS/JS/JSON）から実際に参照されている分だけ。grepで確認済み） ---
copy_file "img/krc_logo.svg" "$SAMPLE"
copy_file "img/tekki-poster.webp" "$SAMPLE"
copy_file "img/splash/door-left.webp" "$SAMPLE"
copy_file "img/splash/door-right.webp" "$SAMPLE"
copy_file "img/developer.webp" "$SAMPLE"
copy_file "img/teacher.webp" "$SAMPLE"
copy_file "img/ロボット演出/壁.webp" "$SAMPLE"
copy_file "img/ロボット演出/煙.webp" "$SAMPLE"
for ep in 01 02 03 04 05 06 07; do
  copy_file "img/documentary/ep$ep.webp" "$SAMPLE"
done

# --- assets/（sampleの一つ上の階層。data.js・main.jsが ../assets/ で参照） ---
echo "==> assets/ をコピー（ゲームサムネ・3Dモデルのみ。_original原本は除外）"
mkdir -p "$DIST/assets/games" "$DIST/assets/glb"
for f in "$ROOT"/assets/games/*.webp; do
  cp "$f" "$DIST/assets/games/"
done
cp "$ROOT/assets/glb/testmodel.glb" "$DIST/assets/glb/"

echo "==> 親ディレクトリ参照（../）を公開ルート基準に書き換え"
sed -i 's|\.\./assets/|assets/|g' "$DIST/index.html" "$DIST/js/ui/main.js" "$DIST/data.js"

echo "==> 残っている ../ 参照をチェック"
# 注意: css/ui-fx.css の ../img/ は sample/ 内の css→img 兄弟参照で、
# TGS_site でも同じ階層関係が保たれるため書き換え不要（誤検知を避けるため対象外）。
if grep -rn -E "['\"]\.\./(assets|video)/" "$DIST" --include=*.html --include=*.js --include=*.css --include=*.json; then
  echo "!! 上記の ../assets/ ../video/ 参照が残っている。公開ルート基準に直すこと" >&2
  exit 1
fi

echo "==> video/ への参照が無いかチェック"
if grep -rn -E "(src|href)=\"[^\"]*video/" "$DIST" --include=*.html --include=*.js --include=*.css; then
  echo "!! video/ を参照している。動画を再掲するなら軽量版を TGS_site/video/ に同梱すること" >&2
  exit 1
fi

echo "==> 完了"
du -sh "$DIST"
find "$DIST" -maxdepth 1 -mindepth 1 | sort
