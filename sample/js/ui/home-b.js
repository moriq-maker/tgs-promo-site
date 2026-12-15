/* ==========================================================
   ホーム改稿案B（index-b.html 専用）
   ----------------------------------------------------------
   index.html / main.js / 既存CSS には一切手を入れないための追加スクリプト。
   読み込むのは index-b.html だけ。main.js のあとに置く。

   なぜ MutationObserver で埋めているか
   ----------------------------------------------------------
   カードの生成器（CARD_RENDERERS）は main.js のモジュール内スコープにあり、
   外から差し込めない。かといって main.js に featured を足すと、比較対象の
   index.html 側にも影響が出る。
   そこで「#tpl-home が描かれたあとの DOM を見て、空いている枠を自分で埋める」
   方式にした。main.js の renderInto は #browse-body（ブラウズ）と #panel-body
   （搭乗中）の innerHTML を丸ごと入れ替えるので、その2つを監視すれば
   どちらのモードでも同じものが入る（情報設計.md §6-1）。

   埋める枠は data-b="キー" で指定する:
     facts       … 会期・会場・出展数
     featured    … 注目作品（上位5件・ホーム）
     events      … 説明会・オープンキャンパス日程
     gamesPick   … おすすめ5選（ゲーム一覧ページ・毎回ランダム）

   00.5のチャットイントロ（.b-chat-track）だけは中身が完全な静的マークアップ
   （index-b.html側に直書き）なので data-b は使わず、mountChatIntro() が
   IntersectionObserver を後付けする方式にしてある（index-b拡張仕様.md §1）。
   ========================================================== */
(() => {
  'use strict';

  const D = window.DATA;

  /* 会期・会場は data/eventInfo.json に置く（main.js の DATA_FILES には入って
     いないので、ここで自前に取りに行く）。取れなくてもページは落とさない。 */
  let EVENT = null;
  const eventReady = fetch('data/eventInfo.json')
    .then(r => r.ok ? r.json() : null)
    .then(j => { EVENT = j; })
    .catch(() => { EVENT = null; });

  const esc = s => String(s ?? '').replace(/[&<>"]/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  /* --- 02 ABOUT の事実3つ -------------------------------- */
  function factsHTML(){
    const games = (D.GAMES || []).length;
    const e = EVENT || {};
    const cell = (label, value, note) => `
      <div class="b-fact">
        <dt>${esc(label)}</dt>
        <dd>${esc(value)}${note ? `<small>${esc(note)}</small>` : ''}</dd>
      </div>`;
    return cell('会期', e.period || '2026年9月', e.periodNote || '日程は決まり次第')
         + cell('会場', e.venue  || '幕張メッセ', e.booth || e.venueNote || '')
         + cell('出展', games ? `${games}本` : '調整中', '学生制作ゲーム');
  }

  /* --- 05 注目作品 ---------------------------------------- */
  /* games.json に featured（1〜5の昇順）があればそれを使う。
     まだ無い間は「試遊可を優先して先頭から5件」で埋めておく。
     選定が決まったら games.json に featured を足すだけで切り替わる。 */
  function featuredGames(){
    const all = D.GAMES || [];
    const flagged = all.filter(g => Number.isFinite(Number(g.featured)))
                       .sort((a, b) => Number(a.featured) - Number(b.featured));
    if (flagged.length) return flagged.slice(0, 5);
    return [...all].sort((a, b) => (b.playable === true) - (a.playable === true)).slice(0, 5);
  }
  /* サムネは「あるときだけ」出す。
     画像が未入手のあいだ NO SIGNAL の枠を5つ並べると、注目作品の列が
     ただの空箱の列になって、いちばん見せたいタイトルが目に入らない。
     ここは画像が届いてから絵になるので、それまでは文字だけで出す
     （thumb が入れば自動でサムネ付きに戻る）。 */
  function featuredHTML(){
    const list = featuredGames();
    if (!list.length) return '<p class="mono b-empty">作品情報を準備中です。</p>';
    return list.map((g, i) => {
      const genre = (g.genres || [])[0] || '';
      const thumb = g.thumb
        ? `<span class="b-th"><img src="${esc(g.thumb)}" alt="" loading="lazy" decoding="async"></span>`
        : '';
      return `<a class="b-card${g.thumb ? '' : ' b-card--text'}" data-game="${esc(g.id)}">
        ${thumb}
        <span class="b-in">
          <span class="b-rank">${String(i + 1).padStart(2, '0')}</span>
          <!-- 2026-09-11変更: 学年データが揃わないため、学年表示はいったん非表示（依頼） -->
          <span class="b-meta">${esc(genre)}</span>
          <span class="b-title">${esc(g.title)}</span>
          ${g.playable ? '<span class="b-pl">▸ 試遊可</span>' : ''}
        </span>
      </a>`;
    }).join('');
  }

  /* --- 07 説明会・オープンキャンパス ---------------------- */
  function eventsHTML(){
    const list = D.SCHOOL_EVENTS || [];
    if (!list.length) return '<p class="mono b-empty">日程を準備中です。</p>';
    return list.map(ev => `<div class="b-ev">
      <span class="b-d">${esc(ev.date)}</span>
      <span class="b-evt">${esc(ev.title)}</span>
    </div>`).join('');
  }

  /* --- ゲーム一覧ページ／おすすめ5選（Steamのピックアップ枠相当） ------
     05注目作品の featuredGames() とは別物：あちらは「ホームの固定順（featured
     フラグ優先／無ければ試遊可優先）」、こちらは「一覧ページを開くたびランダム
     に選び直す」なので選定基準が違う（index-b拡張仕様.md §3）。
     選定基準が決まっていない間の暫定仕様として「とりあえずランダム」を採用。 */
  function gamesPickHTML(){
    const all = D.GAMES || [];
    if (!all.length) return '';
    const picked = [...all].sort(() => Math.random() - .5).slice(0, 5);
    return `<div class="games-pick-row">${picked.map((g, i) => {
      const thumb = g.thumb
        ? `<span class="gp-th"><img src="${esc(g.thumb)}" alt="" loading="lazy" decoding="async"></span>`
        : '';
      return `<a class="games-pick-card${g.thumb ? '' : ' games-pick-card--text'}" data-game="${esc(g.id)}">
        ${thumb}
        <span class="gp-in">
          <span class="gp-rank">${String(i + 1).padStart(2,'0')}</span>
          <span class="gp-title">${esc(g.title)}</span>
          ${g.playable ? '<span class="gp-badge">試遊可</span>' : ''}
        </span>
      </a>`;
    }).join('')}</div>`;
  }

  /* 2026-09-01: ヒーロー下の作品プレビュー帯（heroMarqueeHTML）は削除した。
     跡地はロボットの3D背景を見せる余白（home-b.css の .b-hero-space）。
     作品一覧への誘導は 05 注目作品／GAMESビューが受け持つ。 */

  const SLOTS = {
    facts: factsHTML, featured: featuredHTML, events: eventsHTML,
    gamesPick: gamesPickHTML,
  };

  /* --- 04 の動画 ------------------------------------------
     autoplay を HTML に直接書かない。演出を減らす設定の人には
     poster（静止画）のまま見せる（WCAG 2.2.2）。
     画面に入ったときだけ再生し、出たら止める。2分48秒を裏で
     回し続けると、見ていない間もデコードで電池を食う。 */
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* IntersectionObserver は必ず1個を使い回す。mountVideo の中で毎回 new して
     変数に持たないでいると、観測を始めたあとに回収されて二度と発火しない
     ブラウザがある（実際それで再生が始まらなかった）。 */
  const filmIO = new IntersectionObserver(entries => {
    entries.forEach(en => {
      const v = en.target;
      /* 自動再生が拒否されても poster が残るので、失敗は握りつぶしてよい */
      if (en.isIntersecting) v.play().catch(() => {});
      else v.pause();
    });
  }, { threshold: .25 });

  /* ★暫定★ 再生区間の擬似トリム
     いま参照しているのは切り出し前の元素材（2分48秒）なので、頭から流すと
     タイトル画面が出てしまう。data-in / data-out（秒）が付いていれば、その
     区間だけを繰り返す。
     動画ファイル自体を20〜30秒に切り出したら、この関数の呼び出しごと消して
     ふつうの loop に戻すこと（毎フレーム currentTime を見るのは無駄なので）。 */
  function clampRange(v){
    const IN  = Number(v.dataset.in);
    const OUT = Number(v.dataset.out);
    if (!Number.isFinite(IN) || !Number.isFinite(OUT) || OUT <= IN) return;
    const seek = () => { try { v.currentTime = IN; } catch {} };
    if (v.readyState >= 1) seek(); else v.addEventListener('loadedmetadata', seek, { once: true });
    v.addEventListener('timeupdate', () => {
      if (v.currentTime >= OUT || v.currentTime < IN - 1) seek();
    });
  }

  function mountVideo(v){
    if (v.dataset.bMounted) return;
    v.dataset.bMounted = '1';
    clampRange(v);
    if (reduce) return;                       // poster のまま置いておく
    filmIO.observe(v);
  }

  /* --- 00.5 スクロール連動チャットイントロ ------------------
     .b-chat-track の外側に8個並ぶ .b-chat-slot（透明・高さ --chat-slot-h
     ぶんのスクロール量を稼ぐためだけの要素）を基準に、各メッセージの
     登場進捗（0〜1）をスクロール量から直接計算し、スクロールイベントの
     たびに opacity・transform へ反映する。IntersectionObserverでのon/off
     二値切り替え（2026-08-30まで）ではなく、スクロール量に連続追従する
     scrub方式——スクロールを止めた位置でアニメーションも止まる。

     進捗の決め方
     ---------------------------------------------------------
     scrolled = track の上端が画面上端を通過してからのスクロール量(px)。
     スロットiの範囲 [i*slotH, (i+1)*slotH) の中でのscrolledの位置を
     0〜1に正規化し、smoothstep（easeChat）で滑らかにしたものが progress[i]。

     見た目（2026-08-31 変更：積み上げのみ→スライド＋フェードインに変更）
     ---------------------------------------------------------
     data-chat-side="l" は左端から、"r" は右端からスライドしながら
     フェードインする（進捗0=CHAT_SLIDE分だけ端に寄って透明、1=定位置で
     不透明）。積み上げ（LINEのトーク画面のように既存メッセージが新着の
     高さぶんだけ上へ押し上げられる動き）も離散ではなく連続にしてある——
     メッセージiを押し上げる量は、iより新しいメッセージそれぞれの
     (高さ+間隔)×自分自身のprogressの合計。新着がフェードインし切る前から
     少しずつ前のメッセージが押し上がり始める。box は overflow:hidden
     （＋上端のmask-image）なので、積み上がって上端からはみ出た時点で
     そのメッセージは役目を終える（要望「画面外に出たらおしまい」）。

     背景（.b-chat-bg）: 1〜2件目「いよいよTGSだ！」「ブース何があるん？」の
     あいだゲーム作品のサムネイルを重ねて表示し、3件目以降は外して
     3D背景（ロボット）に戻す。
     フェードインはしない（2026-09-01 変更）——セクションに入った時点で
     すでに不透明で置いてあり、CHAT_BG_OUT番目のメッセージの立ち上がりに
     合わせてフェードアウトするだけ（1-progress[CHAT_BG_OUT]）。1件目の
     メッセージだけがスライドインしてきて、背景はもとからそこにある、
     という見え方。
     消えるタイミングを3件目「なにあのロボット！？」に合わせてあるのは、
     その台詞でロボットの3D背景が現れてほしいため（2026-09-01 変更。
     以前は2件目「ブース何があるん？」で消していた）。
     使うサムネイルは GAMES に thumb が入っている先頭の1本。まだ実データが
     無い間は、02 FLAGSHIP セクションと同じ実写素材（img/tekki-poster.webp）
     を仮のサムネイルとして使う。

     高さの計測はresize時にだけ行う
     ---------------------------------------------------------
     offsetHeight の読み取りは強制レイアウト（forced reflow）を伴うため、
     毎スクロールイベントで読むとスクロール中のジャンクの原因になる。
     メッセージの高さとスロットの高さは measureChat() でキャッシュし、
     renderChat() 内ではキャッシュ値だけを使う（読み取りは
     getBoundingClientRect() の1回のみ）。 */
  function firstGameThumb(){
    const withThumb = (D.GAMES || []).find(g => g.thumb);
    return withThumb ? withThumb.thumb : 'img/tekki-poster.webp';
  }

  /* 背景のサムネイルをフェードアウトさせるメッセージ番号（0始まり）。
     2 =「なにあのロボット！？」。この台詞と入れ替わりに3D背景が出る。 */
  const CHAT_BG_OUT = 2;
  const CHAT_GAP   = 14; // px。積み上げ間隔（.b-chat-bubbles の見た目上の行間）
  const CHAT_SLIDE = 42; // px。両端からのスライド量
  const easeChat = p => p * p * (3 - 2 * p); // 線形進捗0〜1を滑らかにするsmoothstep

  function measureChat(track){
    const cache = track.chatCache;
    cache.slotH = track.querySelector('.b-chat-slot').offsetHeight;
    cache.heights = cache.msgs.map(m => m.offsetHeight);
  }

  function renderChat(track){
    const { msgs, heights, sides, bg, slotH } = track.chatCache;
    const scrolled = Math.min(
      Math.max(-track.getBoundingClientRect().top, 0),
      msgs.length * slotH
    );
    const progress = msgs.map((_, i) =>
      easeChat(Math.min(Math.max((scrolled - i * slotH) / slotH, 0), 1))
    );
    let cursor = 0;
    for (let i = msgs.length - 1; i >= 0; i--){
      const p = progress[i];
      const slideX = (1 - p) * CHAT_SLIDE * sides[i];
      msgs[i].style.opacity = p;
      msgs[i].style.transform = `translate(${slideX}px,${-cursor}px)`;
      if (p > 0) cursor += (heights[i] + CHAT_GAP) * p;
    }
    if (bg) bg.style.opacity = 1 - progress[CHAT_BG_OUT];
  }

  function mountChatIntro(track){
    if (track.dataset.chatMounted) return;
    track.dataset.chatMounted = '1';
    if (reduce){
      /* 演出を減らす設定では積み上げ演出をやめ、8件を縦積みでそのまま
         見せる（CSS側は home-b.css の .b-chat-intro--static。背景画像も
         付けない＝.b-chat-bg は display:none）。 */
      const section = track.closest('.b-chat-intro');
      if (section) section.classList.add('b-chat-intro--static');
      track.querySelectorAll('.b-chat-msg').forEach(m => m.classList.add('on'));
      return;
    }
    const msgs = [...track.querySelectorAll('.b-chat-msg')];
    const bg = track.querySelector('.b-chat-bg');
    if (bg) bg.style.backgroundImage = `url(${JSON.stringify(firstGameThumb())})`;
    track.chatCache = {
      msgs,
      sides: msgs.map(m => m.dataset.chatSide === 'r' ? 1 : -1),
      bg,
      heights: [],
      slotH: 0
    };
    measureChat(track);
    renderChat(track);
    /* scrollは高頻度で発火するため、rAFで1フレームに1回へ間引く
       （style書き込みはそのままだが、1スクロールイベントごとに毎回
       同期実行していたのをフレームレートに揃える） */
    let chatRaf = null;
    addEventListener('scroll', () => {
      if (chatRaf) return;
      chatRaf = requestAnimationFrame(() => { chatRaf = null; renderChat(track); });
    }, {passive:true});
    addEventListener('resize', () => { measureChat(track); renderChat(track); }, {passive:true});
  }

  /* --- 枠を埋める -----------------------------------------
     自分の書き込みが MutationObserver を再発火させるので、
     「まだ埋めていない枠だけ」を対象にして自己ループを断つ。
     フラグは data 属性で持つ（observe しているのは childList だけなので、
     属性を書いても観測されない）。renderInto が innerHTML ごと入れ替えれば
     フラグの付いていない新しい枠が現れる、という仕組み。

     ここで真偽値のガードを使ってはいけない。observer のコールバックは
     fill() が返ったあとに走るため、そのときにはもうフラグが下りている。 */
  function fill(root){
    const scope = root || document;
    const slots = [...scope.querySelectorAll('[data-b]')].filter(el => !el.dataset.bFilled);
    const vids  = [...scope.querySelectorAll('video.b-video')].filter(el => !el.dataset.bMounted);
    const chats = [...scope.querySelectorAll('.b-chat-track')].filter(el => !el.dataset.chatMounted);
    if (!slots.length && !vids.length && !chats.length) return;
    slots.forEach(el => {
      const r = SLOTS[el.dataset.b];
      if (r) el.innerHTML = r();
      el.dataset.bFilled = '1';
    });
    /* 枠の中に入れる markup には .reveal を付けない。枠そのもの（data-b を
       持つ要素）が .reveal を持っていて、せり上がりは main.js の renderInto
       が面倒を見る。ここで .on を配ると、その演出を先に潰してしまう。 */
    vids.forEach(mountVideo);
    chats.forEach(mountChatIntro);
  }

  function watch(node){
    if (!node) return;
    new MutationObserver(() => fill(node)).observe(node, { childList: true, subtree: true });
    fill(node);
  }

  function start(){
    watch(document.getElementById('browse-body'));
    watch(document.getElementById('panel-body'));
    fill(document);
  }

  /* data.js は window.DATA を同期的に組み立てる（GAMES・SCHOOL_EVENTS などは
     フェッチを待たず即値が入る）ので、home-b.js の実行時点でもう読める。
     待つ必要があるのは自前で fetch している eventInfo.json（EVENT）だけ。

     ★注意★ 以前はここで window.DATA.__ready と 'data:ready' イベントを
     待っていたが、data.js 側がその仕組みを廃止した（DOCUMENTARY / VOICES
     の非同期反映は 'krc:data-updated' に一本化された）ため、二度と来ない
     イベントを永遠に待ち続けて start() が呼ばれない不具合になっていた。
     facts / featured / events はいずれも同期データ（GAMES・SCHOOL_EVENTS）
     しか使わないので、'krc:data-updated' を待つ必要も無い。 */
  eventReady.then(start);
})();
