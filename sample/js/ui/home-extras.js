/* ==========================================================
   ホーム追加パーツ（index-b.html からの移植分だけを持つ）
   ----------------------------------------------------------
   index-b.html 専用の home-b.js から、依頼のあった2つだけを
   抜き出した小さな追加スクリプト。main.js には一切手を入れず
   （main.js のあとに読み込む）、#browse-body / #panel-body の
   中身が renderInto で丸ごと入れ替わるたびに自分で埋め直す方式は
   home-b.js と同じ考え方をそのまま使っている。

     data-b="facts"   … 会期・会場・出展数（.b-facts、index-b の
                          factsHTML() と同じ）
     .b-chat-track    … スクロール連動チャットイントロ（index-b の
                          mountChatIntro/measureChat/renderChat と同じ）
     [data-doc-list]  … ドキュメンタリー一覧＋埋め込みプレイヤー
     [data-games-root]… ゲーム一覧ページのジャンル選択
                          カルーセル（img/ゲーム一覧1.png・学生作品一覧2.png
                          のイメージ）。main.js側のチップ式フィルタ・
                          グリッドはここでは使わない。
     .voice-stage     … 「開発者の声」：写真・見出しは完全固定、本文だけを
                          専用の箱の中で段落ごとにふわっと入れ替える
                          （意見改善.png のイメージ）。ホイール／上下スワイプ／
                          矢印ボタン／キーボードで送る。ページ自体はこの
                          部品では一切スクロールが伸びない（一画面に収める）。

   home-b.js にあった featured／events／gamesPick／動画トリムは
   このサイトでは使わないので移していない。
   ========================================================== */
(() => {
  'use strict';

  const D = window.DATA;
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  /* 会期・会場は data/eventInfo.json（main.js の DATA_FILES には無いので
     自前で取りに行く）。取れなくてもページは落とさない。 */
  let EVENT = null;
  const eventReady = fetch('data/eventInfo.json')
    .then(r => r.ok ? r.json() : null)
    .then(j => { EVENT = j; })
    .catch(() => { EVENT = null; });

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

  /* --- スクロール連動チャットイントロ（index-b.html と同じロジック） --- */
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const CHAT_GAP   = 14;
  const CHAT_SLIDE = 42;
  const easeChat = p => p * p * (3 - 2 * p);

  function measureChat(track){
    const cache = track.chatCache;
    cache.slotH = track.querySelector('.b-chat-slot').offsetHeight;
  }

  function renderChat(track){
    const { msgs, heights, sides, slotH } = track.chatCache;
    const rect = track.getBoundingClientRect();
    const scrolled = -rect.top;
    const progress = msgs.map((m, i) =>
      easeChat(Math.min(Math.max((scrolled - i * slotH) / slotH, 0), 1))
    );
    let cursor = 0;
    msgs.forEach((m, i) => {
      const p = progress[i];
      const slideX = (1 - p) * CHAT_SLIDE * sides[i];
      m.style.opacity = p;
      /* 依頼で上下を反転：新着は上端(CSS側でtop:0)に現れ、古いものは
         下へ押し下げられる（元は下端に現れて上へ押し上げる向きだった）。 */
      m.style.transform = `translate(${slideX}px, ${cursor}px)`;
      m.classList.toggle('on', p > 0.02);
      if (p > 0) cursor += (heights[i] + CHAT_GAP) * p;
    });
  }

  function mountChatIntro(track){
    if (track.dataset.chatMounted) return;
    track.dataset.chatMounted = '1';
    if (reduce){
      const section = track.closest('.b-chat-intro');
      if (section) section.classList.add('b-chat-intro--static');
      track.querySelectorAll('.b-chat-msg').forEach(m => m.classList.add('on'));
      return;
    }
    /* 背景は作品サムネイルではなく「学生クリエイターの挑戦」と同じ固定背景
       （CSS側の.b-chat-bgに直書き）にした（依頼）ので、ここでの背景URL
       設定・opacityのscrubは不要になった。 */
    const msgs = [...track.querySelectorAll('.b-chat-msg')];
    track.chatCache = {
      msgs,
      heights: msgs.map(m => m.offsetHeight),
      sides: msgs.map(m => m.dataset.chatSide === 'r' ? 1 : -1),
    };
    measureChat(track);
    renderChat(track);
    addEventListener('scroll', () => renderChat(track), {passive:true});
    addEventListener('resize', () => { measureChat(track); renderChat(track); }, {passive:true});
  }

  /* --- 「開発者の声」：写真・ラベル・一言引用（.voice-stage側）は完全に
     固定、本文だけを専用の箱（.voice-cycle）の中で段落ごとに「ふわっ」と
     入れ替える（意見改善.png のイメージ＋言い直し、依頼）。
       ・送りは矢印ボタン／キーボード↑↓に加えて、ホイールとタッチ
         （ポインタ）ドラッグでも切り替えられるようにした（再依頼：以前は
         「両方効くと紛らわしい」との理由でホイール／スワイプを削除したが、
         今回は逆に「スクロールでも切り替えたい、しかも指の動きに文字が
         追従するアニメーションにしたい」という指示のため復活させる）。
         ドラッグ中はCSSのトランジションを切って指の移動量をそのまま
         transform に反映し、離した時点で移動量が閾値を超えていれば
         次／前へコミット、超えなければ元の位置へ戻す。
       ・箱の高さは一番長い段落の実測値に固定する。長文でも箱の中で
         追加スクロールが要らない。 */
  function mountVoiceStage(stage){
    if (stage.dataset.voiceMounted) return;
    stage.dataset.voiceMounted = '1';
    const cycle = stage.querySelector('[data-voice-cycle]');
    const paras = cycle ? [...cycle.querySelectorAll('.voice-para')] : [];
    if (!cycle || !paras.length) return;
    const prevBtn = stage.querySelector('[data-voice-prev]');
    const nextBtn = stage.querySelector('[data-voice-next]');
    const countEl = stage.querySelector('[data-voice-count]');

    let idx = 0, locked = false, boxH = 0;

    function measure(){
      boxH = Math.max(0, ...paras.map(p => p.scrollHeight));
      cycle.style.height = boxH + 'px';
    }
    /* ドラッグ中に直接動かした transform/opacity/transition を必ずここで
       クリアする。これにより、通常送り（ボタン／キーボード）はもちろん
       ドラッグの確定・スナップバックの両方とも、この1関数だけで
       「クラスの切り替え」と「直前のドラッグ位置からの滑らかな復帰」を
       同時に処理できる（transition・transform変更が同フレームで走るので、
       直前の描画位置から新しいクラスの位置へアニメーションする）。 */
    function render(){
      paras.forEach((p, i) => {
        p.classList.toggle('on', i === idx);
        p.classList.toggle('before', i < idx);
        p.style.transform = '';
        p.style.opacity = '';
        p.style.transition = '';
      });
      if (countEl) countEl.textContent = `${idx + 1} / ${paras.length}`;
      if (prevBtn) prevBtn.disabled = idx === 0;
      if (nextBtn) nextBtn.disabled = idx === paras.length - 1;
    }
    /* dir: +1で次へ、-1で前へ。端まで来ていたら何もしない。戻り値は
       実際に移動できたかどうか（ドラッグのコミット判定に使う）。 */
    function go(dir){
      const n = idx + dir;
      if (n < 0 || n >= paras.length || locked) return false;
      idx = n;
      render();
      locked = true;
      setTimeout(() => { locked = false; }, reduce ? 120 : 480);
      return true;
    }

    prevBtn?.addEventListener('click', () => go(-1));
    nextBtn?.addEventListener('click', () => go(1));
    cycle.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown' || e.key === 'PageDown'){ go(1); e.preventDefault(); }
      else if (e.key === 'ArrowUp' || e.key === 'PageUp'){ go(-1); e.preventDefault(); }
    });

    /* ホイール／トラックパッド：1ジェスチャーにつき1段落分だけ進める
       （矢印ボタンと同じ「1回で1つ」の感覚に揃える）。端まで来ていたら
       ページ本体のスクロールへ譲る（preventDefaultしない）。 */
    let wheelLocked = false;
    cycle.addEventListener('wheel', e => {
      const dir = e.deltaY > 0 ? 1 : -1;
      const atEnd = (dir === 1 && idx === paras.length - 1) || (dir === -1 && idx === 0);
      if (atEnd) return;
      e.preventDefault();
      if (wheelLocked || locked) return;
      if (go(dir)){
        wheelLocked = true;
        setTimeout(() => { wheelLocked = false; }, reduce ? 150 : 500);
      }
    }, {passive:false});

    /* タッチ／マウスのドラッグ：指の移動量をそのまま現在の段落に反映し、
       進む先の段落を裏から追従させる。離した時点で移動量が閾値を超えて
       いれば go()、超えなければ元の位置へ戻す。 */
    let dragging = false, startY = 0, dragDy = 0, dragDir = 0, dragNeighbor = null;
    function neighborAt(dir){
      const n = idx + dir;
      return (n >= 0 && n < paras.length) ? paras[n] : null;
    }
    function dragStart(e){
      if (locked || e.pointerType === 'mouse' && e.button !== 0) return;
      dragging = true; startY = e.clientY; dragDy = 0; dragDir = 0; dragNeighbor = null;
      try { cycle.setPointerCapture(e.pointerId); } catch {}
    }
    function dragMove(e){
      if (!dragging) return;
      let dy = e.clientY - startY;
      const dir = dy < 0 ? 1 : -1; // 上へドラッグ＝次へ、下へドラッグ＝前へ
      const atEnd = (dir === 1 && idx === paras.length - 1) || (dir === -1 && idx === 0);
      if (atEnd) dy *= 0.35; // 端はラバーバンドで軽く抵抗をつける
      if (dragDir !== dir){
        if (dragNeighbor){ dragNeighbor.style.transform = ''; dragNeighbor.style.opacity = ''; dragNeighbor.style.transition = ''; }
        dragDir = dir;
        dragNeighbor = atEnd ? null : neighborAt(dir);
      }
      dragDy = dy;
      const curEl = paras[idx];
      const progress = boxH ? Math.min(1, Math.abs(dy) / boxH) : 0;
      curEl.style.transition = 'none';
      curEl.style.transform = `translateY(${dy}px)`;
      curEl.style.opacity = String(1 - progress * 0.85);
      if (dragNeighbor){
        const from = dir === 1 ? boxH : -boxH;
        dragNeighbor.style.transition = 'none';
        dragNeighbor.style.transform = `translateY(${from + dy}px)`;
        dragNeighbor.style.opacity = String(progress);
      }
      e.preventDefault();
    }
    function dragEnd(){
      if (!dragging) return;
      dragging = false;
      const threshold = Math.max(40, Math.min(90, boxH * 0.22));
      const commit = dragDir !== 0 && Math.abs(dragDy) > threshold;
      /* render()がtransform/opacity/transitionを一括でクリアし、直前の
         ドラッグ位置から新しいクラスの位置へ滑らかに戻す／進める。 */
      if (!(commit && go(dragDir))) render();
      dragDir = 0; dragDy = 0; dragNeighbor = null;
    }
    cycle.addEventListener('pointerdown', dragStart);
    cycle.addEventListener('pointermove', dragMove);
    cycle.addEventListener('pointerup', dragEnd);
    cycle.addEventListener('pointercancel', dragEnd);

    measure();
    render();
    addEventListener('resize', () => { measure(); }, {passive:true});
  }

  /* --- ドキュメンタリー：左に話数一覧／右に埋め込みプレイヤー（依頼） ---
     main.js の docCardHTML（グリッドのカード）とは別の見せ方が要るので、
     ドキュメンタリーページ側だけこちらで描き直す（main.js は無改修）。
     選択中／画面中央に来た行を .active にして「前にせり出す」演出をCSSで
     行い、右のプレイヤーはYouTubeへ飛ばさず<iframe>埋め込みで再生する。 */
  function youtubeEmbedSrc(url){
    if (!url) return null;
    const m = String(url).match(/(?:youtu\.be\/|[?&]v=|embed\/)([\w-]{11})/);
    return m ? `https://www.youtube.com/embed/${m[1]}?rel=0` : null;
  }
  function docRowHTML(d){
    return `<button class="doc-row" type="button" data-doc-ep="${esc(d.ep)}">
      <span class="doc-row-no">EP.${esc(d.ep)}</span>
      <span class="doc-row-title">${esc(d.title || 'ROAD TO TGS2026')}</span>
      ${d.runtime ? `<span class="doc-row-run">${esc(d.runtime)}</span>` : ''}
    </button>`;
  }
  /* 中央に来た行を自動でアクティブにする演出（IntersectionObserver）は
     ドキュスマホ.pngの再指示で撤去（依頼：PC・スマホどちらも「勝手に
     黄色くなる」のをやめて、クリックで選んだものだけをアクティブにする）。
     .doc-layoutの2カラム化に合わせたブレークポイントは820pxで揃える。 */
  const DOC_MOBILE_MQ = matchMedia('(max-width:820px)');
  function setDocActive(wrap, ep){
    if (!wrap) return;
    const isNew = wrap.dataset.docActive !== ep;
    wrap.dataset.docActive = ep;
    wrap.querySelectorAll('.doc-row').forEach(r => r.classList.toggle('active', r.dataset.docEp === ep));
    /* スマホ幅では選んだ行のすぐ下に動画を差し込む（依頼：一覧の上や下に
       固定だと、選んだ行から離れて見えなくなるため）。PC幅では元の
       2カラム位置（.doc-layoutの2番目の子）に戻す。 */
    const playerWrap = wrap.querySelector('.doc-player-wrap');
    const row = wrap.querySelector(`.doc-row[data-doc-ep="${CSS.escape(ep)}"]`);
    if (playerWrap && row){
      if (DOC_MOBILE_MQ.matches) row.insertAdjacentElement('afterend', playerWrap);
      else if (playerWrap.parentElement !== wrap) wrap.appendChild(playerWrap);
    }
    if (!isNew) return;
    const player = wrap.querySelector('[data-doc-player]');
    const cap = wrap.querySelector('[data-doc-cap]');
    const d = (D.DOCUMENTARY || []).find(x => x.ep === ep);
    if (!player || !d) return;
    const src = youtubeEmbedSrc(d.url);
    player.innerHTML = src
      ? `<iframe src="${esc(src)}" title="${esc(d.title || '')}" loading="lazy"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
          allowfullscreen></iframe>`
      : `<div class="doc-player-empty"><span>NO SIGNAL</span><p>準備中です</p></div>`;
    if (cap) cap.textContent = d.description || '';
  }
  /* row.scrollIntoView({block:'center'}) は「見えているスクロール可能な
     祖先すべて」を動かしてしまう仕様なので、.doc-list（内側の箱）だけでなく
     ページ自体まで一緒にスクロールし、結果として動画の画面上の位置まで
     動いてしまっていた（依頼：「ページ自体・動画の位置は一切動かしたくない」）。
     .doc-list.scrollTopだけを直接動かせば、外側のページには一切触れない。 */
  function centerRowInList(row){
    const list = row.closest('.doc-list');
    if (!list) return;
    const target = row.offsetTop - (list.clientHeight - row.clientHeight) / 2;
    list.scrollTo({top: Math.max(0, target), behavior: reduce ? 'auto' : 'smooth'});
  }
  function mountDocList(root){
    if (root.dataset.docMounted) return;
    root.dataset.docMounted = '1';
    const list = D.DOCUMENTARY || [];
    if (!list.length) return;              // 未取得ならまだ描かない（データ到着後に再入場して描く）
    root.innerHTML = list.map(docRowHTML).join('');
    const wrap = root.closest('[data-doc-root]');
    setDocActive(wrap, list[0].ep);
    const rows = [...root.querySelectorAll('.doc-row')];
    rows.forEach(r => r.addEventListener('click', () => {
      setDocActive(wrap, r.dataset.docEp);
      /* PCだけ、選んだ行を一覧の箱の中で中央へ（依頼：「左の選択された
         ものが中央にきて動画が出てくるように」）。スマホは動画がその場
         （行の直下）に出るので、わざわざ中央寄せする必要がない。 */
      if (!DOC_MOBILE_MQ.matches) centerRowInList(r);
    }));
    /* 2カラム⇔1カラムの境界をまたいだときだけ、動画の位置を計算し直す */
    DOC_MOBILE_MQ.addEventListener('change', () => setDocActive(wrap, wrap.dataset.docActive));
  }

  /* --- ゲーム一覧：ジャンル選択カルーセル
     （img/ゲーム一覧1.png・img/学生作品一覧2.png のイメージ、依頼）
     main.js 側のチップ式フィルタ・グリッド(gameFilterHTML/gamesGridHTML)は
     このページでは使わず、1枚送りの独自カルーセルに置き換える。 --- */
  /* ジャンルアイコン。カラー絵文字だと浮いて見える＋iPhone等でしか
     大きさが揃わなかったため、白黒の自作線画アイコン（index.htmlの
     #icon-sprite、i-g-*）に差し替えた（依頼）。 */
  const GENRE_ICON = {
    'アクション':'i-g-action','アドベンチャー':'i-g-adventure','RPG':'i-g-rpg','シューティング':'i-g-shooting',
    'パズル':'i-g-puzzle','レース':'i-g-race','ホラー':'i-g-horror','シミュレーション':'i-g-sim',
    '音楽・リズム':'i-g-music','ボード・カードゲーム':'i-g-board',
  };
  const genreIconHTML = genre => `<svg class="fi gicon"><use href="#${GENRE_ICON[genre] || 'i-gamepad'}"/></svg>`;
  /* 依頼：「写真またはプレイ動画」。thumbが無くvideoがあれば埋め込み
     プレイヤーにする（youtubeEmbedSrcはドキュメンタリーで使っているのと
     同じ関数）。 */
  const gcMediaHTML = (thumb, iconHTML, video) => {
    const embed = youtubeEmbedSrc(video);
    if (embed) return `<div class="gc-media gc-media-video"><iframe src="${esc(embed)}" title="" loading="lazy" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe></div>`;
    if (thumb) return `<img src="${esc(thumb)}" alt="" loading="lazy">`;
    return `<div class="gc-media">${iconHTML}</div>`;
  };
  /* 依頼：「開発者の声（ホームのを参考）」。main.js の voiceHTML と同じ
     マークアップ（.voice-stage一式）を作る。別IIFEのvoiceHTMLは直接
     呼べないのでここに同等のものを用意するが、mountVoiceStage は
     このファイル内にすでにあるものをそのまま使い回せる。 */
  function gcVoiceHTML(v){
    if (!v || !(v.quote || []).length) return '';
    const list = v.quote || [];
    const paras = list.map((q, i) => `<p class="voice-para" data-vp="${i}">${esc(q)}</p>`).join('');
    const cite = [v.name, v.affiliation].filter(Boolean).map(esc).join(' ／ ');
    const photo = v.photo ? `<div class="voice-photo">
        <img src="${esc(v.photo)}" alt="${esc(v.label || 'DEVELOPER')}：${esc(v.affiliation || '')}" loading="lazy">
        <span class="corners"></span><span class="brk"></span>
      </div>` : '';
    const nav = list.length > 1 ? `<div class="voice-nav" data-voice-nav>
        <button type="button" class="voice-nav-btn" data-voice-prev aria-label="前の段落">▲</button>
        <span class="voice-count mono" data-voice-count>1 / ${list.length}</span>
        <button type="button" class="voice-nav-btn" data-voice-next aria-label="次の段落">▼</button>
      </div>` : '';
    return `<div class="voice-stage">
      ${photo}
      <div class="voice-body">
        <span class="voice-label mono"><i class="rec-dot"></i>[${esc(v.label || 'DEVELOPER')}]</span>
        ${v.pull ? `<p class="voice-pull">「${esc(v.pull)}」</p>` : ''}
        <div class="voice-cycle" data-voice-cycle tabindex="0">${paras}</div>
        ${nav}
        ${cite ? `<p class="voice-cite mono">${cite}</p>` : ''}
      </div>
    </div>`;
  }
  /* 1枚送りカルーセルの組み立て＋操作。
     依頼：①端まで行ったら矢印を消す（以前はループしていた）
          ②写真/動画→作品名→ジャンル→詳細→開発者の声、の順に並べる。
     .gc-trackをtranslateXで動かして「左右に送っている」のがはっきり見える
     ようにする（枠の外側の大きな三角ボタンで送る、依頼のイメージ通り）。 */
  function mountGc(el, list, toSlide){
    if (!list.length){
      el.innerHTML = `<p class="mono" style="opacity:.7;padding:.4rem 0">該当する作品がありません。</p>`;
      return;
    }
    const hasNav = list.length > 1;
    const prevBtn = hasNav ? `<button class="gc-arrow prev" type="button" aria-label="前の作品">◀</button>` : '';
    const nextBtn = hasNav ? `<button class="gc-arrow next" type="button" aria-label="次の作品">▶</button>` : '';
    el.innerHTML = `<div class="gc-frame-row">
        ${prevBtn}
        <div class="gc-frame">
          <div class="gc-track" data-gc-track>${list.map(it => {
            const s = toSlide(it);
            return `<div class="gc-slide">${gcMediaHTML(s.thumb, s.icon, s.video)}${s.badge || ''}</div>`;
          }).join('')}</div>
        </div>
        ${nextBtn}
      </div>
      <div class="gc-info" data-gc-info></div>`;
    const track = el.querySelector('[data-gc-track]');
    const infoEl = el.querySelector('[data-gc-info]');
    const prevEl = el.querySelector('.gc-arrow.prev');
    const nextEl = el.querySelector('.gc-arrow.next');
    let idx = 0;
    function render(){
      track.style.transform = `translateX(-${idx * 100}%)`;
      /* 依頼：端まで行ったら矢印を消す（ループさせない） */
      if (prevEl) prevEl.hidden = idx === 0;
      if (nextEl) nextEl.hidden = idx === list.length - 1;
      const s = toSlide(list[idx]);
      infoEl.innerHTML = `
        <div class="gc-name-row">
          <p class="gc-name">作品名：${esc(s.name)}</p>
          ${s.action || ''}
        </div>
        <p class="gc-genre">ジャンル：<b>${esc(s.genre)}</b></p>
        ${s.desc ? `<p class="gc-desc">${esc(s.desc)}</p>` : ''}
        ${gcVoiceHTML(s.voice)}`;
      const stage = infoEl.querySelector('.voice-stage');
      if (stage) mountVoiceStage(stage);
    }
    /* 依頼：端では止める（以前は(idx±1+len)%lenでループしていた） */
    prevEl?.addEventListener('click', () => { if (idx > 0){ idx--; render(); } });
    nextEl?.addEventListener('click', () => { if (idx < list.length - 1){ idx++; render(); } });
    render();
  }
  /* 依頼：「すべて」を先頭に入れ直す。GENRE_ICON に無いキー（＝「すべて」）は
     genreIconHTML側の `|| 'i-gamepad'` フォールバックでゲームパッドの
     アイコンになる（特別扱いのコードを足さずに済む）。 */
  const GENRE_ALL = 'すべて';
  /* 依頼：「該当する作品が無いジャンルは消したい（例：4年のRPGが無ければ
     RPGボタンごと消す）」。学年 → ジャンルの順で選ぶ設計にしてあるので、
     「選んでいる学年の中に実在するジャンルだけ」を都度計算して渡す。
     availableを省略したときは全ジャンル（従来どおり）。 */
  function genrePickerHTML(active, available){
    const list = available || (D.GENRES || []);
    return [GENRE_ALL, ...list].map(g =>
      `<button type="button" class="genre-btn${g === active ? ' on' : ''}" data-genre="${esc(g)}"
         title="${esc(g)}" aria-pressed="${g === active}">${genreIconHTML(g)}<span class="g-name">${esc(g)}</span></button>`
    ).join('');
  }
  /* 依頼：学年しぼりこみを復活。「1・2・3・4」だけだと「なんの数字？」に
     なるので「年」を付けた表記にする（YEARSにある「学年混合」は個別
     ボタンにはせず、すべて選択時にだけ含まれる形にする）。
     2026-09-11変更: 学年データが揃わないため、index.html 側の
     data-year-picker をコメントアウトして「いったん非表示」にした（依頼）。
     mountGamesRoot は枠が無ければ学年「すべて」のまま動くので、ここの
     yearPickerHTML は今は呼ばれない。枠を戻せばそのまま復活する。 */
  const YEAR_ALL = 'すべて';
  const YEAR_OPTIONS = [YEAR_ALL, '1年', '2年', '3年', '4年'];
  function yearPickerHTML(active){
    return YEAR_OPTIONS.map(y =>
      `<button type="button" class="genre-btn${y === active ? ' on' : ''}" data-year="${esc(y)}"
         title="${esc(y)}" aria-pressed="${y === active}"><span class="g-name">${esc(y)}</span></button>`
    ).join('');
  }
  /* 依頼：作品が30〜40件に増える見込みなので、ジャンル枠は1枚送り
     カルーセルをやめて、index-b#のドキュメンタリー一覧のような
     「カードがずらっと並ぶ」形にする（横3枚はcontent.css .games-grid）。
     main.js の gameCardHTML と同じ見た目（.hud-card.game-card、
     grid-tiles[data-cards="games"]）だが、main.js側は別IIFEで参照
     できないためこちらに同等のものを用意する。 */
  function gameGridCardHTML(g){
    const genre = (g.genres || []).join('・');
    return `<a class="hud-card game-card" data-game="${esc(g.id)}" href="#game/${esc(g.id)}" style="--cc:var(--c-games)">
      <span class="corners"></span><span class="brk"></span>
      <div class="hud-thumb">${gcMediaHTML(g.thumb, genreIconHTML((g.genres || [])[0]))}${g.playable ? '<span class="badge">出展作品</span>' : ''}</div>
      <h3>${esc(g.title)}</h3>
      <p class="game-genre">${esc(genre)}</p>
    </a>`;
  }
  function gamesGridListHTML(list){
    if (!list.length) return `<p class="mono" style="opacity:.7;padding:1rem 0">該当する作品がありません。</p>`;
    return list.map(gameGridCardHTML).join('');
  }
  /* 依頼：学年・ジャンルのどちらかで絞り込まれているときは、学生
     ピックアップ作品と同じ1枚送りカルーセル表示に戻す（以前削除した
     ものを復元。gameGridCardHTMLとほぼ同じ内容だが、mountGcのtoSlideは
     この形で受け取る）。 */
  function gameToSlide(g){
    const action = `<a class="btn gc-play-btn" data-game="${esc(g.id)}" href="#game/${esc(g.id)}" style="--bc:var(--c-games)"><svg class="fi"><use href="#i-gamepad"/></svg>ゲームを見る</a>`;
    return {
      thumb: g.thumb, video: g.video, icon: genreIconHTML((g.genres || [])[0]),
      badge: g.playable ? '<span class="badge">出展作品</span>' : '',
      name: g.title, genre: (g.genres || []).join('・'), desc: g.description, action,
    };
  }
  function mountGamesRoot(root){
    if (root.dataset.gamesMounted) return;
    root.dataset.gamesMounted = '1';
    const yearPickerEl = root.querySelector('[data-year-picker]');
    const pickerEl = root.querySelector('[data-genre-picker]');
    const genreEl = root.querySelector('[data-gc="genre"]');
    const activeEl = root.querySelector('[data-genre-active]');
    if (!pickerEl || !genreEl) return;
    /* 依頼：表示順は「学年 → ジャンル」。既定はどちらも「すべて」
       （以前はジャンルの先頭を既定で選んでいたが、「すべて」を入れ直す
       依頼にあわせてこちらを既定にする）。 */
    let year = YEAR_ALL;
    let genre = GENRE_ALL;
    function renderList(){
      if (yearPickerEl) yearPickerEl.innerHTML = yearPickerHTML(year);
      /* 依頼：「該当作品が無いジャンルは消す（例：4年にRPGが無ければ
         RPGボタンごと消す）」。選んでいる学年の作品だけを見て、実在する
         ジャンルだけを残す。今のgenre選択がそこに含まれなくなったら
         （＝学年を変えた結果そのジャンルが0件になった）「すべて」へ
         戻す（ボタンごと消えたのに選択状態だけ残る、という食い違いを防ぐ）。 */
      const availableGenres = (D.GENRES || []).filter(gr =>
        (D.GAMES || []).some(g => (year === YEAR_ALL || g.year === year) && (g.genres || []).includes(gr))
      );
      if (genre !== GENRE_ALL && !availableGenres.includes(genre)) genre = GENRE_ALL;
      pickerEl.innerHTML = genrePickerHTML(genre, availableGenres);
      if (activeEl){
        const label = [year !== YEAR_ALL ? year : '', genre !== GENRE_ALL ? genre : '']
          .filter(Boolean).join('・');
        activeEl.textContent = label || GENRE_ALL;
      }
      const list = (D.GAMES || []).filter(g =>
        (year === YEAR_ALL || g.year === year) &&
        (genre === GENRE_ALL || (g.genres || []).includes(genre))
      );
      /* 依頼：「すべて」×「すべて」のときだけ横3枚のカード一覧（30〜40件
         想定のため）。どちらか一方でも絞り込まれていたら、学生ピック
         アップ作品と同じ1枚送りカルーセルに戻す。 */
      const showGrid = year === YEAR_ALL && genre === GENRE_ALL;
      genreEl.classList.toggle('grid-tiles', showGrid);
      genreEl.classList.toggle('games-grid', showGrid);
      genreEl.classList.toggle('game-carousel', !showGrid);
      if (showGrid){
        genreEl.setAttribute('data-cards', 'games');
        genreEl.innerHTML = gamesGridListHTML(list);
      } else {
        genreEl.removeAttribute('data-cards');
        mountGc(genreEl, list, gameToSlide);
      }
    }
    if (yearPickerEl){
      yearPickerEl.addEventListener('click', e => {
        const btn = e.target.closest('[data-year]');
        if (!btn || btn.dataset.year === year) return;
        year = btn.dataset.year;
        renderList();
      });
    }
    pickerEl.addEventListener('click', e => {
      const btn = e.target.closest('[data-genre]');
      if (!btn || btn.dataset.genre === genre) return;
      genre = btn.dataset.genre;
      renderList();
    });
    renderList();
  }

  /* 依頼：「ロボゲームのプレイ動画は最初の30秒を飛ばして」→ タイトル画面が
     入っている冒頭を毎周見せたくないので手動ループにする。data-skip-intro
     (秒) が付いた video だけ対象。ネイティブloop属性のままcurrentTimeを
     シークしても、周回時はブラウザ仕様で0秒に戻ってしまうため、HTML側で
     loop属性は外し、ここで ended → シーク → play() を繰り返す。 */
  function mountSkipIntroVideo(v){
    if (v.dataset.skipMounted) return;
    v.dataset.skipMounted = '1';
    const skip = Number(v.dataset.skipIntro);
    if (!Number.isFinite(skip) || skip <= 0) return;
    const seek = () => { try { v.currentTime = skip; } catch {} };
    if (v.readyState >= 1) seek(); else v.addEventListener('loadedmetadata', seek, { once: true });
    v.addEventListener('ended', () => { seek(); v.play().catch(() => {}); });
  }

  /* --- 枠を埋める（home-b.js と同じ「まだ埋めていない枠だけ」方式） --- */
  function fill(root){
    const scope = root || document;
    const slots  = [...scope.querySelectorAll('[data-b="facts"]')].filter(el => !el.dataset.bFilled);
    const chats  = [...scope.querySelectorAll('.b-chat-track')].filter(el => !el.dataset.chatMounted);
    const docs   = [...scope.querySelectorAll('[data-doc-list]')].filter(el => !el.dataset.docMounted);
    const games  = [...scope.querySelectorAll('[data-games-root]')].filter(el => !el.dataset.gamesMounted);
    const voices = [...scope.querySelectorAll('.voice-stage')].filter(el => !el.dataset.voiceMounted);
    const skipVideos = [...scope.querySelectorAll('video[data-skip-intro]')].filter(el => !el.dataset.skipMounted);
    if (!slots.length && !chats.length && !docs.length && !games.length && !voices.length && !skipVideos.length) return;
    slots.forEach(el => { el.innerHTML = factsHTML(); el.dataset.bFilled = '1'; });
    chats.forEach(mountChatIntro);
    docs.forEach(mountDocList);
    games.forEach(mountGamesRoot);
    voices.forEach(mountVoiceStage);
    skipVideos.forEach(mountSkipIntroVideo);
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

  eventReady.then(start);
})();
