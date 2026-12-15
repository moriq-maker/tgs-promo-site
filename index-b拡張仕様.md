# index-b 拡張仕様

> 対象: `sample/index-b.html`（ホーム改稿案B）。`sample/index.html`（現行の実装対象）は一切変更しない。
> 前提: [役割分担.md](役割分担.md) のブロック構成、[情報設計.md](情報設計.md) の優先順位に従う。
> このドキュメントは「ホーム改稿案Bをどこまで自由に触っていいか」の技術的な線引きと、
> その上で追加する4項目（チャット風イントロ／フッター再デザイン／ゲーム一覧のピック表示／
> ドキュメンタリーページ）の実装指示。

---

## 0. 分離原則（最重要・最初に読むこと）

`index-b.html` は `index.html` の**まるごとコピー**であり、`<template id="tpl-home">` の中身と
`<title>`、`css/home-b.css` ／ `js/ui/home-b.js` の読み込みだけが違う（実測済み・diff確認済み）。
つまり以下が成立する。

### 触ってよい（index.html に影響しない）
- `sample/css/home-b.css` — index-b.html だけが読む
- `sample/js/ui/home-b.js` — index-b.html だけが読む（末尾で `js/ui/main.js` の後に読み込み）
- `sample/index-b.html` 内の `<template>` 各タグ（tpl-home / tpl-games / tpl-documentary /
  tpl-steam / tpl-school）や `<header>` `<nav>` `<footer>` の**マークアップ自体**
  → index.html 側は物理的に別ファイルなので即座に壊れることはない。
  ただし「コピーなので今は同じ」なだけで、以後は自然に乖離していく。将来 index-b.html を
  正式版に昇格する／index.html に機能を戻す、となったときに手動マージが要る。これは
  一度きりの既知コストとして許容する（役割分担.mdにもまだ存在しないファイルなので、
  昇格するかどうかは二人で合意してから）。

### 触ってはいけない（index.html にも即座に影響する共有ファイル）
`index-b.html` と `index.html` は次を**同じ物理ファイルとして**リンクしている。ここを編集すると
index.html の見た目・挙動がその場で変わる。
- `css/tokens.css`, `css/base.css`, `css/content.css`, `css/core-3d.css`, `css/ui-fx.css`, `css/responsive.css`
- `data.js`, `js/vendor/gsap.min.js`, `js/ui/main.js`, `js/core/scene.js`

新しい見た目・演出はすべて `home-b.css` / `home-b.js` 側に足す（home-b.js 冒頭のコメント
「index.html / main.js / 既存CSSには一切手を入れない」という既存方針をそのまま踏襲する）。

### 例外：`data/*.json` は共有してよい（意図的に）
`data/documentary.json` などのコンテンツデータは `掲載情報一覧.md` 由来の実データなので、
index.html 側でも同じ内容が正しい。ここは遠慮なく編集してよい共有ファイル。

---

## 1. ホーム：スクロール連動チャット風イントロ

現状の `tpl-home`（改稿案B）は 01ヒーロー → 02概要 → 03目玉動画 → 04想い → 05学生の声 →
06会場 → 07細帯 → 08CTA の構成。これはこれで完成された1本のLPなので置き換えない。
今回追加するのは **01ヒーローと02概要の間に挟む「00.5」の新セクション**。

### 仕様
- 背景（ロボット3D背景・ヒーローと同じ画）は固定したまま、スクロールに応じて
  LINE風の吹き出しメッセージが1つずつフェードイン→フェードアウトする「ピン留め型」演出。
- メッセージ（順番固定）:
  ```
  「TGSかぁ～」
  「ブース何があるん？」
  「なにあのロボット！？」
  「国際理工カレッジだって！」
  「あんなの作れるん？」
  「ゲーム内で操縦できるらしいよ！」
  「このサイト内でも操れるって！」
  「見に行こ！」
  ```
- 全メッセージを見終える＝スクロールがこのセクションの高さぶん進む、で次（02概要）に
  自然につながる。

### 実装方針（isolatedファイルのみで完結）
- `index-b.html` の `<template id="tpl-home">` 内、01ヒーローの `</section>` 直後に
  新セクションを追加：
  ```html
  <section class="b-chat-intro" data-b="chatIntro" aria-label="来場者の会話">
    <!-- 中身は js/ui/home-b.js が組み立てる -->
  </section>
  ```
- `home-b.js` の `SLOTS` に `chatIntro` を追加。DOM生成後、`IntersectionObserver` で
  セクションの可視割合を見て、進捗に応じて吹き出し要素の `opacity` を切り替える
  （filmIO と同じ「observer は使い回す」原則に合わせる）。
- 高さは `8メッセージ × 100vh程度` を目安にした固定height（`position:sticky`で背景相当を
  中に留める）。3D背景自体はページ全体で1枚なので、単に前面のチャットレイヤーだけを
  sticky にすれば「背景は動かず文字だけ変わる」効果になる。
- CSSは `home-b.css` に `.b-chat-intro` 一式を追加。吹き出しの見た目は資料②
  （CHINTAIの吹き出しUI）を参考に、角丸・アイコン・尻尾付きの吹き出しにする。
- `prefers-reduced-motion: reduce` のときは、home-b.js の他の演出同様フェードを省略し
  全メッセージを静的に縦積み表示する（既存の `reduce` 変数をそのまま使い回せる）。

---

## 2. フッター再デザイン（スターライトダイブ移植）

現状の `.site-footer`（index-b.html内）はブランド名＋説明文＋著作表記のみで、ナビや
SNSが無い。デザインは `content.css` にあるシンプルな帯（共有ファイル）。

### 対応
- **見た目の変更はすべて `home-b.css` に書く。** `content.css` の `.site-footer` 定義は
  一切編集しない（home-b.css は content.css の後に読み込まれるページ＝index-b.htmlの中でだけ
  上書きが効く。index.html は home-b.css を読まないので無傷）。
- 星屑・光暈・上端グラデーションラインなどのデザインは以前まとめた仕様のCSSをそのまま
  `home-b.css` に追記してよい（`:root` の変数は重複定義せず、既存の `--hud-cyan` 等の
  トークンを流用する。下記参照）。
- **ナビリンクの色は新しく `--nav-color` を作らず、既存の `--c-home` / `--c-games` /
  `--c-documentary` / `--c-steam` / `--c-school`（`tokens.css` 定義済み）をそのまま使う。**
  ヘッダーの `<nav>` が既に `style="--nc:var(--c-games)"` の形で同じことをやっているので、
  フッターのナビも同じ書式に揃える。
- マークアップ追加（`index-b.html` の `<footer class="site-footer container">` 内）：
  ```html
  <footer class="site-footer container">
    <div class="footer-grid">
      <div class="brand"><span class="mark"><svg class="fi"><use href="#i-bolt"/></svg></span><span>KRC_Games</span></div>

      <nav class="footer-nav">
        <a href="#" data-view="games" style="--nc:var(--c-games)"><svg class="fi"><use href="#i-gamepad"/></svg>ゲームを見る</a>
        <a href="#" data-view="documentary" style="--nc:var(--c-documentary)"><svg class="fi"><use href="#i-film"/></svg>ドキュメンタリー</a>
        <a href="#" data-view="steam" style="--nc:var(--c-steam)"><svg class="fi"><use href="#i-steam"/></svg>Steam公開作品</a>
        <!-- 学校について知る＝外部リンク化（3章参照）。data-view は付けない -->
        <a href="https://www.itc.ac.jp/" target="_blank" rel="noopener" style="--nc:var(--c-school)"><svg class="fi"><use href="#i-school"/></svg>国際理工について知る</a>
      </nav>

      <div class="footer-sns">
        <a class="sns-btn" href="https://instagram.com/..." target="_blank" rel="noopener noreferrer" title="Instagram" aria-label="Instagram"><svg class="fi"><use href="#i-instagram"/></svg></a>
        <!-- 他SNSも同様。アイコンは icon-sprite に <symbol> を追加してから使う -->
      </div>

      <p class="mono" style="margin:.6rem 0 0">専門学校国際理工カレッジ（KRC）｜東京ゲームショウ2026 出展</p>
      <p class="mono" style="margin:.3rem 0 0;opacity:.55">※本サイトはドラフト仕様書に基づく制作物です。日程・内容は確定次第更新します。</p>
    </div>
    <p class="mono">© 2026 KOKUSAI RIKO COLLEGE</p>
  </footer>
  ```
  既存の `icon-sprite`（`index-b.html` 84〜96行目）にはSNSアイコンが無いので、使うSNSの分だけ
  `<symbol>` を追加する（Font Awesomeパスをコピーするか、Simple Icons等から取得）。
- ホバー時の挙動・星屑背景・光暈のCSSは、以前まとめた「スターライトダイブ」仕様の
  `.site-footer::before` `.site-footer::after` `.sns-btn:hover` 等をそのまま `home-b.css` に
  移植すればよい（変数名だけ `--c-*` / `--hud-cyan` に読み替え済みのものを使うこと）。

---

## 3. ゲーム一覧：Steam風「おすすめ5選」

`tpl-games`（index-b.html内）は現在 `.game-filter` ＋ `data-cards="games"` のみ
（`gamesGridHTML` は共有の `main.js` 内・触らない）。

### 対応
- `data-cards="games"` の**手前**に新しい枠を追加：
  ```html
  <template id="tpl-games">
    <section class="sec">
      <div class="container">
        <div class="games-pick" data-b="gamesPick" aria-label="おすすめ作品"></div>
        <div class="game-filter" data-gamefilter></div>
        <div class="grid-tiles" data-cards="games"></div>
      </div>
    </section>
  </template>
  ```
- `home-b.js` の `SLOTS` に `gamesPick` を追加。ランダム5件抽出はシンプルに：
  ```js
  function gamesPickHTML(){
    const all = D.GAMES || [];
    if (!all.length) return '';
    const picked = [...all].sort(() => Math.random() - .5).slice(0, 5);
    return `<div class="games-pick-row">${picked.map((g, i) => `
      <a class="games-pick-card" data-game="${esc(g.id)}">
        <span class="gp-rank">${String(i + 1).padStart(2,'0')}</span>
        <span class="gp-title">${esc(g.title)}</span>
        ${g.playable ? '<span class="gp-badge">試遊可</span>' : ''}
      </a>`).join('')}</div>`;
  }
  ```
  既存の `featuredGames()`（home-b.js 56〜62行目）と役割が重複するが、あちらは
  「ホームの注目作品（`featured`フラグ優先→無ければ試遊可優先の固定順）」、こちらは
  「ゲーム一覧ページの毎回ランダムなピックアップ」で用途が違うため、別関数として残す。
- CSSは `home-b.css` に `.games-pick`〜 を追加。Steamストアのフィーチャー枠のように
  横並び・大きめサムネで見せ、単調なグリッド一覧との落差を作る。
- 表示のたびランダムなので、`fill()` の「一度埋めたら`data-bFilled`で止める」仕組みにより
  ページ内では1回しか抽選されない（毎回タブを開き直すたびに変わる、で十分）。

---

## 4. ドキュメンタリーページ

### 4-1. タイトル・サブタイトル
- タイトル：「ROAD TO TGS2026 学生クリエイターたちの挑戦」
- サブタイトル：「ゲームは、作るほうが面白い！」
- ホームと同様に明朝体。資料④（市谷の杜ポスター）のような、文字を重ねる・傾ける
  組み方でも良い。ファーストビューは圧倒感重視（資料③のような力強い和文フォント候補
  を検討：クラクストン／でらすこゴシック／濃淡ゴシック等）。
- `tpl-documentary`（index-b.html内）の `<div class="grid-tiles" data-cards="documentary">`
  の**手前**に見出しブロックを追加：
  ```html
  <template id="tpl-documentary">
    <section class="sec">
      <div class="container">
        <div class="doc-hero reveal">
          <h1 class="doc-title">ROAD TO TGS2026<br><span class="doc-title-sub">学生クリエイターたちの挑戦</span></h1>
          <p class="doc-lead">ゲームは、作るほうが面白い！</p>
        </div>
        <div class="grid-tiles" data-cards="documentary"></div>
      </div>
    </section>
  </template>
  ```
  スタイル（`.doc-title` の明朝体・重ね組・圧の演出）は `home-b.css` に追加。

### 4-2. 公開話数と coming soon
- 実データは `sample/data/documentary.json`（共有・意図的）。現在01〜05話が
  `"status":"公開"` で登録済み（git log 「ドキュメンタリーEP1〜5を実データに差し替え」）。
  **06話を追加**し、07〜15話を `"status":"coming soon..."` として枠だけ用意する：
  ```json
  {
    "ep": "06",
    "title": "ROAD TO TGS2026",
    "runtime": "…",
    "url": "https://youtu.be/…",
    "thumb": "img/documentary/ep06.jpg",
    "status": "公開",
    "description": "…"
  },
  {
    "ep": "07",
    "title": "ROAD TO TGS2026",
    "status": "coming soon...",
    "thumb": null,
    "description": ""
  }
  ```
  （08〜15も同様に `status: "coming soon..."` で追加。実話数ぶん枠を作っておくと
  情報設計.md の「枠を先に作る」方針＝§7 に合致する。）
- 表示ロジックは `main.js` の `docCardHTML`（241〜249行目、共有・変更不要）が既に
  `status !== '公開'` のとき非リンクのバッジ表示に切り替える仕組みを持っている。
  デフォルトのバッジ文言は `d.status || '近日'` なので、`status` に直接
  `"coming soon..."` という文字列を入れれば、そのままバッジに表示される
  （コード変更ゼロで実現できる）。

---

## 5. 「国際理工について知る」の外部リンク化

- `main.js:553` の `e.target.closest('[data-view]')` により、ビュー遷移は
  `data-view` 属性を持つ要素だけをクリック委譲で拾っている。
- `index-b.html` 内の `<nav id="nav">` にある school 用アンカーから **`data-view="school"`
  を外し**、実URLを直接指定するだけで、共有JSに一切触れずに外部遷移が実現できる：
  ```html
  <!-- before -->
  <a href="#" data-view="school" style="--nc:var(--c-school)">…</a>
  <!-- after -->
  <a href="https://www.itc.ac.jp/" target="_blank" rel="noopener" style="--nc:var(--c-school)">…</a>
  ```
- 同様に `<footer>` 内の「国際理工について知る」リンク（2章参照）も同じ形にする。
- `tpl-school` テンプレート自体は index-b.html に残っていても実害はないが、
  リンクが無くなるので事実上到達不能になる。将来的に完全削除してよい。

---

## 6. 完了チェックリスト

- [ ] `index.html` を開いても見た目・挙動が一切変わっていない（diffで確認）
- [ ] `home-b.css` / `home-b.js` 以外の共有CSS/JSに差分が出ていない
- [ ] チャット風イントロがスクロールに連動し、`prefers-reduced-motion` で静的表示に落ちる
- [ ] フッターのナビ色が `--c-games` 等の既存トークンと一致している（ハードコード色がない）
- [ ] ゲーム一覧のおすすめ5選が再読み込みごとにランダムに変わる
- [ ] ドキュメンタリーが6話まで通常表示、7〜15話が「coming soon...」表示になっている
- [ ] ヘッダー／フッターの「国際理工について知る」が新しいタブで学校公式サイトに飛ぶ
- [ ] 外部リンクすべてに `rel="noopener"` が付いている
