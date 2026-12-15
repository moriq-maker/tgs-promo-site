/* =========================================================
   3Dレイヤー（three.js）
   ・BROWSE  … ロボットが待機。目線がカーソルを追う
   ・BOARDING… カメラが胸部ハッチへ突入する4秒の演出
   ・COCKPIT … 一人称。自機の腕＋メニューゲート＋敵ドローン
   ========================================================= */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

const KRC = window.KRC;
const canvas = document.getElementById('bg3d');

try {
  const c = document.createElement('canvas');
  if (!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')))) throw 0;
} catch { KRC.on3DFail('NO WEBGL'); throw new Error('no webgl'); }

/* --- レンダラ / シーン --------------------------------------
   スマホでは解像度・アンチエイリアス・ポストエフェクトを落として
   フレームレートを優先する（KRC.low はUI側で判定）。 */
const LOW = !!KRC.low;
const renderer = new THREE.WebGLRenderer({canvas, antialias:!LOW, alpha:true, powerPreference:'high-performance'});
renderer.setPixelRatio(Math.min(devicePixelRatio||1, LOW ? 1.5 : 2));
renderer.setSize(innerWidth, innerHeight, false);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
const EXPOSURE_BASE = .82;            // 白飛びを抑えて機体のディテールを残す
renderer.toneMappingExposure = EXPOSURE_BASE;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
/* フォグ濃度はモード（ブラウズ／コックピット）で決まる基準値に、
   ページを開いている間の減光ぶんを毎フレーム掛けて求める。
   scene.fog.density を直接書き換えると減光と競合するため、必ず fogBase を経由する。 */
const FOG_BROWSE = 0.035, FOG_COCKPIT = 0.022;
let fogBase = FOG_BROWSE;
scene.fog = new THREE.FogExp2(0x04060c, fogBase);
const camera = new THREE.PerspectiveCamera(48, innerWidth/innerHeight, 0.02, 300);
camera.position.set(0, 1.7, 6.2);
scene.add(camera);                                   // カメラの子（自機の腕）を描画するため

const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

const themeColor = new THREE.Color(0x2f6fed);
const themeLight = new THREE.PointLight(0x2f6fed, 60, 40);
themeLight.position.set(-3.4, 3.2, 3.2);
const KEY_BASE = 1.05;
const keyLight = new THREE.DirectionalLight(0xffffff, KEY_BASE);
keyLight.position.set(3, 6, 5);
const muzzleLight = new THREE.PointLight(0xffcc88, 0, 16);
/* 逆光（オープニング専用）。機体の真後ろ・低い位置から手前へ差してシルエットを立てる。
   演出中だけ intensity を上げ、それ以外は必ず0に戻すこと（他モードの見た目を変えない）。 */
const rimLight = new THREE.DirectionalLight(0xbcd4ff, 0);
const rimTarget = new THREE.Object3D();
rimLight.target = rimTarget;
scene.add(themeLight, keyLight, muzzleLight, rimLight, rimTarget, new THREE.AmbientLight(0x223355, 1.2));

/* 倉庫の内寸（床の広さ＝half*2、壁の高さ＝h）。床・格子・壁・柱がこれを共有する。
   依頼で2段階縮小している：28→18→16（h:12→9維持）。
   ★12まで詰めようとしたが、シャッター演出のカメラが壁(SPLASH_WALL_Z=2)
   からさらに10m引いた位置（機体から12m）に立つため、half=12だと
   カメラがちょうど倉庫の奥壁に重なってしまう。16にして4mの余裕を
   残してある。これ以上「横幅」だけを狭くしたい場合は、正方形のまま
   縮めるのではなく floor/ceil/壁の PlaneGeometry をX・Z別寸法に分ける
   必要がある（奥行き＝カメラが動く軸は今のまま、左右だけ狭める）。
   コンテナ配置（CONTAINERS）は元々half=28前提の座標なので、HANGAR_SCALE
   （新旧のhalfの比）を掛けて自動的に縮尺を合わせている。 */
const ROOM = {half:16, h:9};
const HANGAR_SCALE = ROOM.half / 28;

/* 格子は「方眼紙の上に立っている」印象が強く出すぎるので、
   マス目を粗く・輝度を落として、床パネルの目地程度の存在にとどめる。
   （テーマカラーが床に乗る唯一の経路でもあるので、消さずに残す） */
const GRID_OPACITY = .07;
const grid = new THREE.GridHelper(ROOM.half*2, ROOM.half/2, 0x2f6fed, 0x16203a);   // 床と同じ広さ・4m間隔
grid.material.transparent = true; grid.material.opacity = GRID_OPACITY;
scene.add(grid);

/* =========================================================
   倉庫（背景）
   ---------------------------------------------------------
   世界観は「基地の倉庫に機体が駐機している」。四方を壁と天井で
   閉じ、床にはハザードラインを引き、壁際にコンテナを積む。

   絵（テクスチャ）はすべて canvas に描いて生成する。gateTexture と
   同じ方式で、画像ファイルを増やさずに済む。
   模様はどれも低コントラスト・低彩度にとどめること。ここが派手だと
   ページの文字の裏でちらついて読みにくくなる（奥行きはフォグに任せる）。
   ========================================================= */
const hangar = new THREE.Group();
const hangarStrips = [];
const STRIP_OPACITY = .5;

function makeCanvas(w, h){
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  return {cv, c: cv.getContext('2d')};
}
/* canvas → テクスチャ。rx/ry は「面の中で何回タイルするか」 */
function toTexture(cv, rx = 1, ry = 1){
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(rx, ry);
  tex.anisotropy = LOW ? 1 : 4;
  return tex;
}
/* 汚れ・錆の染み。同じ模様の繰り返しに見せないための最後のひと手間 */
function stains(c, S, n, color){
  for (let i=0;i<n;i++){
    c.fillStyle = `rgba(${color},${.03 + Math.random()*.05})`;
    c.beginPath();
    c.ellipse(Math.random()*S, Math.random()*S, 6+Math.random()*22, 4+Math.random()*14, Math.random()*3, 0, Math.PI*2);
    c.fill();
  }
}

/* 壁：波板（縦リブ）＋横の継ぎ目＋錆。タイルするので文字は入れない
   （入れると同じ文字が壁中に並んでしまう。看板は別の面で貼る） */
function wallTexture(){
  const S = 256;
  const {cv, c} = makeCanvas(S, S);
  c.fillStyle = '#1a1f27'; c.fillRect(0,0,S,S);
  for (let x = 0; x < S; x += 16){
    const g = c.createLinearGradient(x,0,x+16,0);
    g.addColorStop(0,   'rgba(255,255,255,.05)');
    g.addColorStop(.45, 'rgba(0,0,0,.20)');
    g.addColorStop(1,   'rgba(255,255,255,.03)');
    c.fillStyle = g; c.fillRect(x,0,16,S);
  }
  c.fillStyle = 'rgba(0,0,0,.45)';
  c.fillRect(0, 0, S, 3); c.fillRect(0, S/2, S, 3);
  stains(c, S, 26, '90,60,40');
  return cv;
}

/* 床：コンクリート。細かい粒のムラと、パネルの目地 */
function floorTexture(){
  const S = 256;
  const {cv, c} = makeCanvas(S, S);
  c.fillStyle = '#12151b'; c.fillRect(0,0,S,S);
  for (let i=0;i<900;i++){
    const light = Math.random() > .5;
    c.fillStyle = `rgba(${light?200:0},${light?204:0},${light?214:0},${.02+Math.random()*.05})`;
    c.fillRect(Math.random()*S, Math.random()*S, 1+Math.random()*3, 1+Math.random()*3);
  }
  c.strokeStyle = 'rgba(0,0,0,.5)'; c.lineWidth = 2;
  c.strokeRect(0,0,S,S);
  return cv;
}

/* 駐機枠のハザードライン（黄と黒の斜め縞）。彩度は落として床になじませる */
function hazardTexture(){
  const S = 64;
  const {cv, c} = makeCanvas(S, S);
  c.fillStyle = '#0e1116'; c.fillRect(0,0,S,S);
  c.strokeStyle = 'rgba(186,146,44,.5)'; c.lineWidth = 14;
  for (let i=-S; i<S*2; i+=28){
    c.beginPath(); c.moveTo(i,0); c.lineTo(i+S,S); c.stroke();
  }
  return cv;
}

/* コンテナ側面：波板＋ステンシルの型番。1個ずつ違う番号にする */
function containerSideTexture(base, code){
  const W = 512, H = 256;
  const {cv, c} = makeCanvas(W, H);
  c.fillStyle = base; c.fillRect(0,0,W,H);
  for (let x=0; x<W; x+=24){
    c.fillStyle = 'rgba(0,0,0,.22)';       c.fillRect(x,    0, 12, H);
    c.fillStyle = 'rgba(255,255,255,.05)'; c.fillRect(x+12, 0,  4, H);
  }
  c.fillStyle = 'rgba(0,0,0,.5)';
  c.fillRect(0,0,W,14); c.fillRect(0,H-14,W,14);
  c.textAlign = 'left';
  c.fillStyle = 'rgba(228,236,244,.6)';
  c.font = '700 46px Oswald, sans-serif';
  c.fillText(code, 30, 104);
  c.fillStyle = 'rgba(228,236,244,.3)';
  c.font = '400 22px "Share Tech Mono", monospace';   // Share Tech Mono は400のみ
  c.fillText('KRC LOGISTICS', 30, 140);
  stains(c, W, 14, '70,50,35');
  return cv;
}
/* コンテナ妻面：観音開きの扉。閂とハンドルだけの単純な絵 */
function containerEndTexture(base){
  const S = 256;
  const {cv, c} = makeCanvas(S, S);
  c.fillStyle = base; c.fillRect(0,0,S,S);
  c.fillStyle = 'rgba(0,0,0,.5)';
  c.fillRect(S/2-3, 0, 6, S);                       // 扉の合わせ目
  c.fillRect(0,0,S,12); c.fillRect(0,S-12,S,12);
  c.fillStyle = 'rgba(0,0,0,.3)';
  [40, 84, 172, 216].forEach(x => c.fillRect(x-4, 14, 8, S-28));   // 閂
  c.fillStyle = 'rgba(228,236,244,.28)';
  [40, 84, 172, 216].forEach(x => c.fillRect(x-9, S/2-10, 18, 20)); // ハンドル
  stains(c, S, 10, '70,50,35');
  return cv;
}

function buildHangar(){
  const R = ROOM.half, H = ROOM.h;
  const dark = new THREE.MeshStandardMaterial({color:0x0c1119, roughness:.9, metalness:.25});

  /* --- 床：コンクリート。格子(grid)はこの上に薄く重なる --- */
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(R*2, R*2),
    new THREE.MeshStandardMaterial({map: toTexture(floorTexture(), 18, 18), roughness:.92, metalness:.1})
  );
  floor.rotation.x = -Math.PI/2; floor.position.y = -0.01;
  hangar.add(floor);

  /* --- 壁4面と天井：ここで初めて「屋内」になる ---
     PlaneGeometry は既定で +Z を向くので、内側（原点側）を向くよう回す。 */
  const wallMat = new THREE.MeshStandardMaterial({map: toTexture(wallTexture(), 16, 4), roughness:.92, metalness:.3});
  const wallGeo = new THREE.PlaneGeometry(R*2, H);
  [[0,-R,0], [0,R,Math.PI], [-R,0,Math.PI/2], [R,0,-Math.PI/2]].forEach(([x,z,ry]) => {
    const w = new THREE.Mesh(wallGeo, wallMat);
    w.position.set(x, H/2, z);
    w.rotation.y = ry;
    hangar.add(w);
  });
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(R*2, R*2), new THREE.MeshStandardMaterial({color:0x0a0d13, roughness:1}));
  ceil.rotation.x = Math.PI/2; ceil.position.y = H;
  hangar.add(ceil);

  /* --- 駐機枠：機体を囲む黄黒のハザードライン ---
     床に置く4本の帯。ここだけ色が乗るので、視線が機体に集まる。 */
  const hazMat = new THREE.MeshStandardMaterial({map: toTexture(hazardTexture(), 12, 1), roughness:.95, transparent:true, opacity:.75});
  const BOX = 5.2, BAND = .45;
  [[0,-BOX,0], [0,BOX,0], [-BOX,0,Math.PI/2], [BOX,0,Math.PI/2]].forEach(([x,z,rz]) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(BOX*2 + BAND, BAND), hazMat);
    m.rotation.x = -Math.PI/2; m.rotation.z = rz;
    m.position.set(x, 0.01, z);
    hangar.add(m);
  });

  /* --- コンテナ：壁際に並べ、一部は2段積み ---
     BoxGeometry の面順は [+X,-X,+Y,-Y,+Z,-Z]。±X（＝妻面）だけ扉の絵にする。 */
  const CONTAINERS = [
    {x:-17, z:-21, ry: .06, col:'#243449', code:'KRC 4471', stack:true},
    {x: -9, z:-23, ry:-.04, col:'#2c2f38', code:'KRC 1180', stack:false},
    {x: 13, z:-22, ry: .10, col:'#1f3a34', code:'KRC 8025', stack:true},
    {x: 21, z: -8, ry: 1.55, col:'#2c2f38', code:'KRC 6612', stack:false},
    {x: 22, z:  6, ry: 1.60, col:'#243449', code:'KRC 3308', stack:true},
    {x:-22, z:  9, ry: 1.52, col:'#1f3a34', code:'KRC 9047', stack:false},
    {x:-14, z: 21, ry: 3.10, col:'#2c2f38', code:'KRC 2259', stack:false},
    {x: 10, z: 22, ry: 3.16, col:'#243449', code:'KRC 7734', stack:true},
  ];
  const CW = 6.1, CH = 2.6, CD = 2.44;                 // 20ftコンテナのおおよその実寸
  const contGeo = new THREE.BoxGeometry(CW, CH, CD);
  (LOW ? CONTAINERS.filter((_,i) => i%2 === 0) : CONTAINERS).forEach(t => {
    const side = new THREE.MeshStandardMaterial({map: toTexture(containerSideTexture(t.col, t.code)), roughness:.85, metalness:.35});
    const end  = new THREE.MeshStandardMaterial({map: toTexture(containerEndTexture(t.col)),          roughness:.85, metalness:.35});
    const top  = new THREE.MeshStandardMaterial({color:t.col, roughness:.95, metalness:.2});
    const mats = [end, end, top, top, side, side];
    for (let lv = 0; lv < (t.stack ? 2 : 1); lv++){
      const m = new THREE.Mesh(contGeo, mats);
      /* t.x/t.z は元々 half=28 の壁を前提に置いた座標なので、HANGAR_SCALE
         で新しい壁の内側に収まるよう縮尺だけ合わせる（コンテナ自体の
         大きさ CW/CH/CD は実寸のまま変えない）。 */
      m.position.set(t.x*HANGAR_SCALE + (lv ? .25 : 0), CH/2 + lv*CH, t.z*HANGAR_SCALE);
      m.rotation.y = t.ry;
      hangar.add(m);
    }
  });

  /* --- 柱と壁のラインライト ---
     柱は壁に寄せて立てる。発光するのはラインライトだけで、
     ブルームに拾われるのもここだけ（コンテナや壁は光らせない）。 */
  const n = LOW ? 6 : 12;
  for (let i=0;i<n;i++){
    const a = (i/n)*Math.PI*2 + .12;
    const r = R - 1.4;
    const col = new THREE.Mesh(new THREE.BoxGeometry(1.6, H, 1.6), dark);
    col.position.set(Math.cos(a)*r, H/2, Math.sin(a)*r);
    col.rotation.y = -a;
    hangar.add(col);

    const s = new THREE.Mesh(
      new THREE.BoxGeometry(.08, H*.5, .08),
      new THREE.MeshBasicMaterial({color:0x2f6fed, transparent:true, opacity:STRIP_OPACITY, depthWrite:false})
    );
    s.position.set(Math.cos(a)*(r-1), H*.55, Math.sin(a)*(r-1));
    hangar.add(s);
    hangarStrips.push(s);
  }

  /* --- 頭上の梁：見上げたときだけ「屋内にいる」ことが分かる。
         ブラウズ中の画角には入らないので、読む邪魔にはならない。 --- */
  for (let i=0, m=(LOW?2:3); i<m; i++){
    const beam = new THREE.Mesh(new THREE.BoxGeometry(R*2, .5, 1.1), dark);
    beam.position.set(0, H - 1.5, -9 + i*9);
    hangar.add(beam);
  }
  scene.add(hangar);
}
buildHangar();

/* =========================================================
   スプラッシュの壁＋扉（3D・オープニング専用）
   ---------------------------------------------------------
   以前は#splash-shutterという2DのHTMLオーバーレイで扉を表現していたが、
   「カメラの寄り引きと扉の開閉が噛み合わない」問題があったため、依頼で
   壁と扉を本物の3Dオブジェクトとして作り直した。機体(browseCenter)の
   手前 SPLASH_WALL_Z の位置に置き、その向こう（機体側）が「倉庫」に
   見える構図にする。
   壁は依頼者提供の img/ロボット演出/壁.webp（タイル状の板テクスチャ、
   軽量化のためPNGからWebP化済み）、扉は robo.mov から切り出し済みの
   img/splash/door-left.webp・door-right.webp を使う。
   壁は中央に扉と同じ大きさの穴（THREE.Shapeのholes）を開けてあり、
   扉の板（leftDoor/rightDoor）がその穴を塞ぐ形で重なっている。
   openSplashDoor() で扉の板を左右へスライドさせると、穴を通して
   奥（倉庫・機体）が実際に見える＝本物の「開く」動きになる。 */
const SPLASH_WALL_Z = 2;        // 機体からカメラ側へこの距離[m]に壁を置く
const splashWallGroup = new THREE.Group();
splashWallGroup.visible = false;
scene.add(splashWallGroup);
/* 扉の寸法・扉の板は buildOpeningTimeline からも参照するので外に出しておく */
/* 依頼：「扉の幅は両方合わせて3mに」。1枚あたりの幅を1.5mにして、
   高さは元画像比率(200:570)のまま逆算する（幅を先に決めて高さを
   合わせる。縦横比を保ったまま3m幅を満たすにはこうするしかない）。 */
const SPLASH_DOOR_W = 1.5, SPLASH_DOOR_H = SPLASH_DOOR_W * (570/200);
let splashLeftDoor = null, splashRightDoor = null;
function buildSplashWall(){
  const loader = new THREE.TextureLoader();
  /* 壁：依頼者提供の板テクスチャをタイル張り。中央に扉と同じ大きさの
     穴を開け、その向こうの3D空間（倉庫）が見えるようにする（軽量化の
     ためPNGからWebP化済み）。 */
  const wallTex = loader.load('img/ロボット演出/壁.webp');
  wallTex.wrapS = wallTex.wrapT = THREE.RepeatWrapping;
  wallTex.repeat.set(3, 1.4);
  wallTex.colorSpace = THREE.SRGBColorSpace;
  const wallW = 16, wallH = 10;
  const shape = new THREE.Shape();
  shape.moveTo(-wallW/2, 0);
  shape.lineTo( wallW/2, 0);
  shape.lineTo( wallW/2, wallH);
  shape.lineTo(-wallW/2, wallH);
  shape.lineTo(-wallW/2, 0);
  const hole = new THREE.Path();
  hole.moveTo(-SPLASH_DOOR_W, 0);
  hole.lineTo( SPLASH_DOOR_W, 0);
  hole.lineTo( SPLASH_DOOR_W, SPLASH_DOOR_H);
  hole.lineTo(-SPLASH_DOOR_W, SPLASH_DOOR_H);
  hole.lineTo(-SPLASH_DOOR_W, 0);
  shape.holes.push(hole);
  const wall = new THREE.Mesh(
    new THREE.ShapeGeometry(shape),
    new THREE.MeshStandardMaterial({map:wallTex, roughness:.85, metalness:.2, side:THREE.DoubleSide})
  );
  /* ShapeGeometryはXY平面・shapeの座標そのまま（原点=床面の高さ）で作られる。
     機体は-X方向にカメラを見る（fwdVec()=(-1,0,0)）ので、壁もカメラのいる
     -X側を向かせる。Plane既定の法線+Zを-Xへ向けるには Ry(-90°)。 */
  wall.rotation.y = -Math.PI/2;
  splashWallGroup.add(wall);

  /* 扉：元画像の比率(200:570)を保ったまま高さ4mで配置。壁の穴とちょうど
     同じ大きさ・位置に重ね、閉じた状態では隙間なく塞ぐ。壁からわずかに
     カメラ側（-X）へ逃がしてZファイティングを避ける。 */
  const leftTex  = loader.load('img/splash/door-left.webp');
  const rightTex = loader.load('img/splash/door-right.webp');
  leftTex.colorSpace = rightTex.colorSpace = THREE.SRGBColorSpace;
  splashLeftDoor  = new THREE.Mesh(new THREE.PlaneGeometry(SPLASH_DOOR_W, SPLASH_DOOR_H), new THREE.MeshBasicMaterial({map:leftTex}));
  splashRightDoor = new THREE.Mesh(new THREE.PlaneGeometry(SPLASH_DOOR_W, SPLASH_DOOR_H), new THREE.MeshBasicMaterial({map:rightTex}));
  splashLeftDoor.rotation.y = splashRightDoor.rotation.y = -Math.PI/2;
  splashLeftDoor.position.set(-0.02, SPLASH_DOOR_H/2, -SPLASH_DOOR_W/2);
  splashRightDoor.position.set(-0.02, SPLASH_DOOR_H/2,  SPLASH_DOOR_W/2);
  splashWallGroup.add(splashLeftDoor, splashRightDoor);

  splashWallGroup.position.set(-SPLASH_WALL_Z, 0, 0);
}
buildSplashWall();
function showSplashWall(){ splashWallGroup.visible = true; }

/* =========================================================
   倉庫の床の煙（3D・オープニング専用）
   ---------------------------------------------------------
   依頼者提供の img/ロボット演出/煙.webp（黒地に白い煙のグラデーション、
   軽量化のためPNGからWebP化済み）を
   床にランダムに何枚も寝かせて敷く。黒背景のままだと真四角の板が
   見えてしまうので、AdditiveBlending（黒=何も足さない・白=明るさを足す）
   で使う。アルファ無しの画像でも黒地なら「見えない縁」を作れる定番の
   やり方（煙の動画をscreen合成で使う話と同じ考え方）。
   依頼：「シャッターの時じゃなくて倉庫の床全体に広がってる感じがいい」
   →局所的な演出ではなく倉庫の床全体を覆う一枚の靄として見せたいので、
   枚数を増やし・面積を広げ・1枚あたりの濃さは逆に下げて重なりで
   均される「層」に近づけた。 */
const splashSmokeFloorGroup = new THREE.Group();
splashSmokeFloorGroup.visible = false;
scene.add(splashSmokeFloorGroup);
function buildSplashSmokeFloor(){
  const tex = new THREE.TextureLoader().load('img/ロボット演出/煙.webp');
  tex.colorSpace = THREE.SRGBColorSpace;
  /* 「表示されてない」の原因：板を rotation.x=-90° で床に寝かせていたため、
     目線に近い高さのカメラからはほぼ真横（エッジオン）に見え、事実上
     面積が潰れて見えなくなっていた（真上から見下ろすカメラでないと
     床に寝かせた板は見えない）。地面の靄・霧を作るときの定番どおり、
     板を「立てて」置き、さらに90°ずらしたペアを十字に重ねることで、
     カメラがどの向きを向いていてもどちらか一方は正面に近く見える
     ようにする。 */
  const n = LOW ? 12 : 22;
  for (let i = 0; i < n; i++){
    const w = 8 + Math.random()*9;
    const h = w * (.32 + Math.random()*.18);      // 地面に這うような低く扁平な板
    const r = Math.sqrt(Math.random())*(ROOM.half - 2);
    const a = Math.random()*Math.PI*2;
    const faceY = Math.random()*Math.PI*2;
    [0, Math.PI/2].forEach(offset => {
      const mat = new THREE.MeshBasicMaterial({
        map:tex, transparent:true, opacity:.14 + Math.random()*.12,
        blending:THREE.AdditiveBlending, depthWrite:false, side:THREE.DoubleSide,
      });
      /* 依頼「煙ってどうなったの？」の原因のひとつ：倉庫を暗くした
         (OPEN.exposureを下げた)ぶん、トーンマッピングで一緒に暗く潰れて
         ほぼ見えなくなっていた。toneMapped=falseで露出の影響を受けない
         ようにし、指定した明るさのまま常に見えるようにしてある。
         そのぶん倉庫をさらに暗くしたときに煙だけ相対的に浮いて明るく
         見えるようになった（依頼「煙が暗くなってない」）ので、
         露出に追従させる代わりに素のopacity自体を下げて濃さを合わせた
         （.3〜.52 → .14〜.26）。 */
      mat.toneMapped = false;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
      m.rotation.y = faceY + offset;
      m.position.set(Math.cos(a)*r, h*0.32, Math.sin(a)*r);
      splashSmokeFloorGroup.add(m);
    });
  }
}
buildSplashSmokeFloor();
function showSplashSmokeFloor(){ splashSmokeFloorGroup.visible = true; }
function hideSplashSmokeFloor(){ splashSmokeFloorGroup.visible = false; }
/* 扉を閉じた位置へ即座に戻す（アニメーション無し）。表示のON/OFFとは
   別に、スキップ・中断からの再生でも必ず閉じた状態から始められるように。 */
function closeSplashDoorInstant(){
  if (!splashLeftDoor || !splashRightDoor) return;
  splashLeftDoor.position.z  = -SPLASH_DOOR_W/2;
  splashRightDoor.position.z =  SPLASH_DOOR_W/2;
}
function hideSplashWall(){ splashWallGroup.visible = false; closeSplashDoorInstant(); }
/* 扉を左右へスライドして開く。依頼：「開きすぎ」（限界突破）の指摘を
   受けて、逃がす距離は扉1枚ぶん（＝穴をちょうど抜けきる分）だけに
   絞ってある。これ以上動かしても壁の無地部分に重なるだけで、穴の幅
   （＝開口部の最大3m）より広くは絶対に見えない。
   gsapのtweenを返すので、呼び出し側のタイムラインに合流させて使う。 */
function openSplashDoor(duration){
  const dist = SPLASH_DOOR_W;   // 扉1枚ぶん＝穴をちょうど抜けきる距離
  return gsap.timeline()
    .to(splashLeftDoor.position,  {z: -SPLASH_DOOR_W/2 - dist, duration, ease:'power2.inOut'}, 0)
    .to(splashRightDoor.position, {z:  SPLASH_DOOR_W/2 + dist, duration, ease:'power2.inOut'}, 0);
}
/* 倉庫はダウンロード不要でこの場で描けるので、3.7MBのGLBを待たずに見せる。
   （以前は canvas.classList.add('on') がGLBのコールバックにあり、遅い回線では
   その間ずっと真っ黒だった。オープニングもここから流れ始める） */
canvas.classList.add('on');

/* ブルームは全画面を何度もぼかす重い処理なので、スマホでは使わない。
   その場合は EffectComposer 自体を通さず素の描画にする（コピーパスも省ける）。 */
const useBloom = !KRC.reduce && !LOW;
/* オープニングで強度としきい値を動かすので、パス自体を保持しておく。
   composer が null（reduce／スマホ）のときは bloomPass も null のままなので、
   触る側は必ず存在チェックすること。 */
const BLOOM_BASE = {strength:.42, threshold:.85};
let composer = null, bloomPass = null;
if (useBloom){
  composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  /* threshold を上げ、発光パーツだけがブルームするようにする（機体全体は光らせない）。
     背景を落ち着かせる方針に合わせ、強度を下げしきい値をさらに上げてある。 */
  bloomPass = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), BLOOM_BASE.strength, .8, BLOOM_BASE.threshold);
  composer.addPass(bloomPass);
  composer.setSize(innerWidth, innerHeight);
  /* 2026-09-11: UnrealBloomPassの最終合成は常に alpha=1.0 を書き込む
     （ブラー結果を vec4(color,1.0) で加算blendするため）。renderer側は
     alpha:trueで「何も描かれていない場所」を透明(alpha=0)にしているのに、
     このパスが画面全体を覆う全画面クアッドで一律 alpha を1へ上書きして
     しまい、コックピット中に#bg3dを#panelより手前へ出す変更（core-3d.css
     の body.cockpit #bg3d{z-index:73}）と組み合わさると、canvasが完全な
     不透明の黒として実サイトごと覆い隠してしまっていた（搭乗後に画面が
     真っ黒になる不具合の原因）。blendMaterialのalphaチャンネルだけ
     CustomBlendingで「元のalphaをそのまま残す（このパスのalphaは加算
     しない）」ようにし、RGBの加算ブレンドはそのまま活かす。 */
  /* 2026-09-11追記: 上の blendMaterial だけでは足りなかった。
     UnrealBloomPass は renderToScreen のとき、ブルームを重ねる前に
     「入力をそのまま画面へ写す」全画面クアッドを bloomPass.basic
     （MeshBasicMaterial）で描く。three はこのマテリアルが
     transparent:false ＝不透明だと判断すると、シェーダに OPAQUE を
     定義して gl_FragColor.a を無条件で1.0へ上書きする
     （three/src/renderers/shaders/ShaderChunk/opaque_fragment.glsl）。
     そのため「何も描かれていない領域」も alpha=1 の黒として画面に
     焼かれ、コックピット中に#bg3dを実サイトの手前へ出すと（core-3d.css）
     ページ全体が真っ黒に覆われていた。透過指定にすればOPAQUEが外れ、
     入力のalphaがそのまま残る（クリア直後の合成なので、結果は
     premultipliedAlphaのcanvasが期待する形になる）。 */
  bloomPass.basic.transparent = true;
  bloomPass.blendMaterial.blending = THREE.CustomBlending;
  bloomPass.blendMaterial.blendEquation = THREE.AddEquation;
  bloomPass.blendMaterial.blendSrc = THREE.SrcAlphaFactor;
  bloomPass.blendMaterial.blendDst = THREE.OneFactor;
  bloomPass.blendMaterial.blendEquationAlpha = THREE.AddEquation;
  bloomPass.blendMaterial.blendSrcAlpha = THREE.ZeroFactor;
  bloomPass.blendMaterial.blendDstAlpha = THREE.OneFactor;
}

/* =========================================================
   ページ（#panel）の出し方
   ---------------------------------------------------------
   ページは3D空間には置かない。撃った瞬間、コックピット枠の内側いっぱいに
   等倍のまま正面へ出す（近づいていく動きは持たない）。
   ・DOMは拡大縮小しないので描き直しが起きず、スマホでも引っかからない
   ・スクロール・リンク・×ボタンは素のDOMとして素直に効く
   ・ページを開いたままでも、その外側も面そのものも撃てる
   ========================================================= */
const panelEl = document.getElementById('panel');
panelEl.classList.add('holo');

const panelState = {shatter:0};
const SHATTER_DUR = 0.18;                // 閉じる演出の長さ（破片が散って即終わる）
let panelOn = false;                     // ページを出しているか
let panelGate = null;                    // そのページの元になったゲート

/* コックピット枠の内寸(px)を実測し、パネル要素をそのサイズにする。
   実際の枠要素から測るので、CSS側で --frame-* を変えても追従する。 */
function frameInnerPx(){
  const pil = document.querySelector('#cockpit .pillar');
  const top = document.querySelector('#cockpit .bar.top');
  const bot = document.querySelector('#cockpit .bar.bottom');
  const x = pil ? pil.getBoundingClientRect().width  : innerWidth  * .13;
  const t = top ? top.getBoundingClientRect().height : innerHeight * .09;
  const b = bot ? bot.getBoundingClientRect().height : innerHeight * .13;
  /* ページは画面中央を基準に置くので、上下も「中央から見て狭いほう」に合わせる。
     こうしないと下の計器盤にページが潜り込む（上下のバーは高さが違う）。 */
  return {
    w: Math.max(320, Math.round(innerWidth  - x*2 - 24)),
    h: Math.max(240, Math.round(innerHeight - Math.max(t,b)*2 - 20)),
  };
}
/* ページはコックピット枠の内側いっぱい＝視界いっぱいに広げる */
function sizePanelEl(){
  const {w,h} = frameInnerPx();
  panelEl.style.width  = w + 'px';
  panelEl.style.height = h + 'px';
}

/* ページの元になったゲートを空間へ戻す（別ページへ移るとき／閉じたとき） */
function releasePanelGate(){
  if (!panelGate) return;
  panelGate.userData.alive = true;
  panelGate.visible = (mode === 'cockpit');
  panelGate = null;
}
KRC.setPanelGate = g => { releasePanelGate(); panelGate = g; };

KRC.panel3D = {
  show(){
    sizePanelEl();
    panelOn = true;
    panelState.shatter = 0;
    aimHover = null;
    KRC.onAimHover(false);
    recoil.x = recoil.y = 0;
    if (mode === 'cockpit') play('Idle', .3);
    KRC.onPanelReady && KRC.onPanelReady();     // すぐ出す（寄っていく間はない）
  },
  /* ページを閉じる：破片がぱっと散って、すぐ消える */
  hide(){
    if (!panelOn){ releasePanelGate(); return; }
    if (panelState.shatter > 0) return;
    panelState.shatter = SHATTER_DUR;
    /* 画面のすぐ手前で一度だけ弾けさせる。尾を引かせないよう寿命は短く。 */
    const c = camera.position.clone().addScaledVector(camDir(), 3.2);
    const right = new THREE.Vector3(1,0,0).applyQuaternion(camera.quaternion);
    const up    = new THREE.Vector3(0,1,0).applyQuaternion(camera.quaternion);
    for (let i=0, n=(LOW?2:3); i<n; i++){
      const p = c.clone()
        .addScaledVector(right, (Math.random()-.5)*3.0)
        .addScaledVector(up,    (Math.random()-.5)*1.8);
      spawnSparks(p, themeColor, 12, 6.5, .14, .34);
    }
  },
  resize(){ if (panelOn) sizePanelEl(); },
};

const _dir = new THREE.Vector3();
function camDir(){ return _dir.set(0,0,-1).applyQuaternion(camera.quaternion); }
/* 崩落の後始末だけ。ページ自体の見え方はDOMのアニメーションが受け持つ。 */
function updatePanel3D(dt){
  if (panelState.shatter <= 0) return;
  panelState.shatter -= dt;
  if (panelState.shatter <= 0){
    panelState.shatter = 0;
    panelOn = false;
    releasePanelGate();               // 崩れ終わったらゲートが元の位置へ戻る
  }
}

/* =========================================================
   ページを読んでいる間の背景減光
   ---------------------------------------------------------
   ページはDOMとして画面の手前に貼り付くだけなので、背景がそのままだと
   文字の裏で光り続けてしまう。開いている間だけ露出を落とし、フォグを
   濃くし、格子とラインライトを沈めて、背景をコントラストの低い暗がりに戻す。
   0→1をなめらかに補間するので、開閉のたびに明るさがぱっと切り替わらない。
   ========================================================= */
const dim = {v:0};
const DIM_SPEED = 4;                 // 追従の速さ（1秒でおよそ切り替わる）
function updateDim(dt){
  const target = panelOn ? 1 : 0;
  if (dim.v !== target) dim.v += (target - dim.v) * Math.min(1, dt*DIM_SPEED);
  const k = dim.v;
  /* updateDim は updateCamera より後に毎フレーム走り、露出とフォグを上書きする。
     そのためオープニングの明暗はここに「掛け算」で合流させる。
     OPEN.active が false のときは倍率1＝従来と完全に同じ計算になる。 */
  renderer.toneMappingExposure = EXPOSURE_BASE * (1 - .52*k) * (OPEN.active ? OPEN.exposure : 1);
  scene.fog.density = fogBase * (1 + 1.4*k) * (OPEN.active ? OPEN.fogK : 1);
  grid.material.opacity = GRID_OPACITY * (1 - .7*k);
  hangarStrips.forEach(s => s.material.opacity = STRIP_OPACITY * (1 - .75*k));
  themeLight.intensity = 60 * (1 - .55*k);
}

/* =========================================================
   ロボット（GLB）
   ========================================================= */
const robot = {root:null, mixer:null, actions:{}, current:null, head:null, chestY:1.45, groundY:0, ready:false};
const clock = new THREE.Clock();

/* ---------------------------------------------------------
   実寸の計測
   Box3.setFromObject() は SkinnedMesh をバインドポーズのジオメトリで測るため、
   実際に表示されているポーズとずれる（＝脚が地面に埋まる）。ボーン座標も
   関節位置でしかなく、足のメッシュは関節より下まで伸びている。
   そこで「スキニングを適用した頂点」をサンプリングして上下端を実測する。
   --------------------------------------------------------- */
const _pv = new THREE.Vector3();
function poseBoundsY(root){
  let minY = Infinity, maxY = -Infinity;
  root.updateMatrixWorld(true);
  root.traverse(o => {
    const pos = o.geometry && o.geometry.attributes && o.geometry.attributes.position;
    if (!o.isMesh && !o.isSkinnedMesh) return;
    if (!pos) return;
    // 頂点が多いモデルでも一瞬で終わるよう最大4000点に間引く
    const step = Math.max(1, Math.floor(pos.count / 4000));
    const skinFn = o.isSkinnedMesh
      ? (o.applyBoneTransform ? 'applyBoneTransform' : (o.boneTransform ? 'boneTransform' : null))
      : null;
    for (let i = 0; i < pos.count; i += step){
      _pv.fromBufferAttribute(pos, i);
      if (skinFn) o[skinFn](i, _pv);      // 現在のポーズへ変形
      _pv.applyMatrix4(o.matrixWorld);
      if (_pv.y < minY) minY = _pv.y;
      if (_pv.y > maxY) maxY = _pv.y;
    }
  });
  return (minY === Infinity) ? null : {minY, maxY, height: maxY - minY};
}
const _bv = new THREE.Vector3();
/* ---------------------------------------------------------
   ボーンの取得は必ずここを通すこと
   ---------------------------------------------------------
   GLTFLoader は読み込んだノード名を PropertyBinding.sanitizeNodeName() に
   通し、予約文字 [ ] . : / を削除する（GLTFLoader.js の createUniqueName）。
   そのため Mixamo の 'mixamorig:Hips' はシーングラフ上では
   'mixamorigHips' になり、GLBに書かれたままの名前で getObjectByName を
   呼ぶと必ず null が返る。

   これを見落とすと bonePos() が常に null を返し、updateOpening() が
   カメラを置かないまま return して「カメラが固定されたまま演出だけ進む」
   という壊れ方をする（実際にそうなっていた）。頭の追従・胸の高さの実測・
   Hipsの原点合わせも同じ理由で黙って効かなくなる。
   --------------------------------------------------------- */
const _boneCache = new Map();
function findBone(root, name){
  if (!root) return null;
  const hit = _boneCache.get(name);
  if (hit) return hit;
  const b = root.getObjectByName(name)
         || root.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(name))
         || null;
  if (b) _boneCache.set(name, b);      // 見つからなかった間は覚えない（読込前に呼ばれても壊れない）
  return b;
}
function boneY(root, name){
  const b = findBone(root, name);
  return b ? b.getWorldPosition(_bv).y : null;
}
/* 足の裏が y=0 に接地するよう機体を持ち上げ、その高さを groundY として保持する */
function groundRobot(){
  const root = robot.root;
  if (!root) return;
  const b = poseBoundsY(root);
  if (b){
    root.position.y -= b.minY;
    root.updateMatrixWorld(true);
  }
  robot.groundY = root.position.y;
}

new GLTFLoader().load(KRC.modelUrl, gltf => {
  const root = gltf.scene;
  root.traverse(o => { if (o.isMesh || o.isSkinnedMesh){ o.frustumCulled = false; } });
  scene.add(root);
  robot.root = root;
  robot.head = findBone(root, 'mixamorig:Head');

  /* 右目の発光ギミック。頭部骨にぶら下げているので、待機中のカーソル追従
     （このすぐ下の browse 中の首振り）にもそのまま追従する。
     座標はブラウズのカメラから実際に見えている顔まわりへレイキャストして
     採った実測値（頭部骨ローカル）。ここだけの見た目の追加要素で、
     当たり判定・アニメーション・搭乗まわりのロジックには触れていない。 */
  if (robot.head){
    /* 右目の発光ギミック（当たり判定なしの見た目だけの追加要素）。
       依頼：「右目にも赤い素材（球）を使ってないか確認して、使ってたら
       左目と同じく球を無くして光源だけにして」→ 確認の通り、以前は
       小さい赤い球（eyeBulb、MeshBasicMaterial）を光源にぶら下げて
       「発光する点」そのものを見せていた。
       ★注意：これは一度試して戻した経緯がある機能（すぐ上のコメント
       参照）。distance=0.2だと球を無くした瞬間「ただの暗い点」になり
       かっこよさが半減する、という理由で当時は球を残す方向に決めていた。
       今回は依頼どおり球を無くすが、その分だけ光が実際に顔の表面を
       照らして見えるよう distance/decay を緩め、暗い点に戻らないよう
       にしてある。もし見た目が弱く感じたら真っ先にここを疑うこと。 */
    const eyeGlow = new THREE.PointLight(0xff1a1a, 3.6, 0.4, 1.5);
    /* 依頼：ドアップのスクリーンショットで確認したところ、実際に「目」に
       見える白〜オレンジの横長のパーツは、今光っている位置より少し前
       （+Z）・少し下（-Y）にあるとのこと。逆算して前へ・下へ動かした
       （0.589→0.64、-0.156→-0.24）。実機での見え方はまだ未確認なので、
       ズレていたらここの数字をさらに追い込むこと。 */
    eyeGlow.position.set(0.098, -0.24, 0.64);
    robot.head.add(eyeGlow);
    robot.eyeGlow = eyeGlow;   // スプラッシュの目フラッシュ（buildOpeningTimeline）から参照する
  }

  /* --- 水平方向は Hips を原点に合わせる --- */
  root.updateMatrixWorld(true);
  const hips = findBone(root, 'mixamorig:Hips');
  if (hips){
    const hp = hips.getWorldPosition(new THREE.Vector3());
    root.position.x -= hp.x;
    root.position.z -= hp.z;
  }

  robot.mixer = new THREE.AnimationMixer(root);
  gltf.animations.forEach(c => robot.actions[c.name] = robot.mixer.clipAction(c));
  ['Guard','Jump','Punch','Kick','Damage','Down'].forEach(n=>{
    const a = robot.actions[n];
    if (a){ a.setLoop(THREE.LoopOnce,1); a.clampWhenFinished = true; }
  });
  robot.mixer.addEventListener('finished', ()=>{ if (KRC.mode === 'browse') play('Idle', .3); });

  /* Idleのポーズを反映させてから、実際のメッシュで身長を測り→正規化→接地 */
  play('Idle');
  robot.mixer.update(0);
  const b0 = poseBoundsY(root);
  if (b0 && b0.height > 0.001) root.scale.multiplyScalar(2.2 / b0.height);
  /* スケール変更で水平位置もずれるので取り直す */
  root.updateMatrixWorld(true);
  if (hips){
    const hp2 = hips.getWorldPosition(new THREE.Vector3());
    root.position.x -= hp2.x;
    root.position.z -= hp2.z;
  }
  groundRobot();

  /* 胸の高さ（搭乗時にカメラが向かう的） */
  const chest = boneY(root, 'mixamorig:Spine2') ?? boneY(root, 'mixamorig:Spine1');
  if (chest !== null) robot.chestY = chest;

  robot.ready = true;
  buildHatch();                                            // 胸の高さ(chestY)が確定してから作る
  /* オープニングが機体の到着を待っていたなら、ここでカット割りを始める */
  if (OPEN.active && OPEN.waiting){ buildOpeningTimeline(); return; }
  if (OPEN.active) return;                                 // 再生中なら自律行動には入らせない
  act.name = 'Kick'; act.timer = 1.8; play('Kick', .15);   // 読み込み直後に必ず一発キックする
}, undefined, err => {
  console.warn('[KRC] GLB load failed', err);
  KRC.on3DFail('GLB LOAD FAILED');
});

function play(name, fade = .22){
  const a = robot.actions[name];
  if (!a) return;
  if (robot.current === a){ a.reset().play(); return; }
  a.reset().setEffectiveWeight(1).fadeIn(fade).play();
  if (robot.current) robot.current.fadeOut(fade);
  robot.current = a;
}

/* =========================================================
   胸部ハッチ（搭乗演出）
   ---------------------------------------------------------
   GLBにハッチは含まれないので、六角形の観音扉とリングを自前で作って
   胸の高さに浮かせる。搭乗中以外は visible=false なので描画には乗らない。
   ========================================================= */
const hatch = new THREE.Group();
function buildHatch(){
  const mat = new THREE.MeshStandardMaterial({
    color:0x0b111c, metalness:.9, roughness:.25,
    emissive:themeColor.clone(), emissiveIntensity:.6,
  });
  const shape = new THREE.Shape();
  const r = .34;
  for (let i=0;i<6;i++){
    const a = Math.PI/6 + i*Math.PI/3;
    const x = Math.cos(a)*r, y = Math.sin(a)*r;
    i ? shape.lineTo(x,y) : shape.moveTo(x,y);
  }
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {depth:.06, bevelEnabled:false});
  geo.translate(0,0,-.03);

  const left = new THREE.Mesh(geo, mat), right = new THREE.Mesh(geo, mat.clone());
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(.42, .015, 8, 6),
    new THREE.MeshBasicMaterial({color:themeColor.clone()})
  );
  ring.rotation.z = Math.PI/6;
  hatch.add(left, right, ring);
  hatch.visible = false;
  hatch.userData = {left, right, ring};
  scene.add(hatch);
}
/* v: 0=閉じている 1=開ききっている */
function setHatchOpen(v){
  if (!hatch.userData.ring) return;
  const {left, right, ring} = hatch.userData;
  left.position.x  = -v * .42;
  right.position.x =  v * .42;
  left.rotation.y  = -v * .7;
  right.rotation.y =  v * .7;
  ring.scale.setScalar(1 + v*.25);
}
/* ハッチを置く位置＝機体の胸の少し前 */
function chestPos(){
  const b = basePos();
  return new THREE.Vector3(b.x, robot.chestY, b.z).addScaledVector(fwdVec(), .30);
}

/* =========================================================
   メニューゲート（コックピットで撃つと遷移）
   ========================================================= */
const gates = [];
/* index.html のSVGスプライトからアイコンを1つ取り出して canvas に塗る。
   旧実装は Font Awesome の webfont を fillText していたが、webfont を
   やめたのでパスを直接塗る（webfont の読み込み待ちも要らなくなった）。
   スプライトに無いidなら false を返し、板はラベルだけになる。 */
function drawSpriteIcon(c, id, cx, cy, size){
  const sym = document.getElementById(id);
  const path = sym && sym.querySelector('path');
  if (!path) return false;
  const vb = (sym.getAttribute('viewBox') || '0 0 512 512').split(/\s+/).map(Number);
  const s = size / Math.max(vb[2], vb[3]);   // 縦横の大きい方を size に合わせる
  c.save();
  c.translate(cx - vb[2]*s/2, cy - vb[3]*s/2);
  c.scale(s, s);
  c.fill(new Path2D(path.getAttribute('d')));
  c.restore();
  return true;
}
function gateTexture(t){
  const cv = document.createElement('canvas');
  cv.width = 384; cv.height = 448;
  const c = cv.getContext('2d');
  c.clearRect(0,0,cv.width,cv.height);
  c.fillStyle = 'rgba(6,10,18,.82)';
  c.fillRect(0,0,cv.width,cv.height);
  c.strokeStyle = t.color; c.lineWidth = 8;
  c.strokeRect(10,10,cv.width-20,cv.height-20);
  c.fillStyle = t.color;
  [[10,10],[cv.width-70,10],[10,cv.height-70],[cv.width-70,cv.height-70]].forEach(([x,y])=>c.fillRect(x,y,60,10));
  // アイコン（SVGスプライトの symbol id。THEMES 側が空なら描かずラベルだけ）
  c.textAlign = 'center'; c.fillStyle = t.color;
  if (t.icon) drawSpriteIcon(c, t.icon, cv.width/2, 170, 150);
  c.fillStyle = '#fff';
  c.font = '700 46px Oswald, sans-serif';
  c.fillText(t.label, cv.width/2, 320);
  c.fillStyle = t.color;
  c.font = '400 26px "Noto Sans JP", sans-serif';     // 500 は配信していない
  c.fillText(t.title, cv.width/2, 372);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
function buildGates(){
  if (gates.length) return;
  KRC.gateOrder.forEach((key,i)=>{
    const t = KRC.themes[key];
    const mat = new THREE.MeshBasicMaterial({map:gateTexture(t), transparent:true, side:THREE.DoubleSide});
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 2.2), mat);
    m.userData = {gate:true, key, color:new THREE.Color(t.color), base:new THREE.Vector3(), phase:i*1.3, alive:true};
    scene.add(m);
    gates.push(m);
    // 枠
    const edge = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.PlaneGeometry(2.05, 2.35)),
      new THREE.LineBasicMaterial({color:t.color})
    );
    m.add(edge);
  });
}
/* ---------------------------------------------------------
   メニューゲートの配置
   ---------------------------------------------------------
   搭乗した時点の正面に一度だけ並べ、そのあとは一切動かさない。
   機体も向きを変えないので、巡航中はいつでもメニュー全体が正面にそろう。
   --------------------------------------------------------- */
function positionGatesForBoard(){
  const base = basePos(), yaw = pilot.yaw + FACE_OFFSET;
  const right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
  const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
  const n = gates.length;
  gates.forEach((m, i) => {
    const ang = -0.62 + (i/(n-1))*1.24;                   // 前方 ±35°の弧
    const lx = Math.sin(ang)*9.5, lz = 6 + Math.cos(ang)*4.5;
    const pos = base.clone().addScaledVector(right, lx).addScaledVector(fwd, lz);
    pos.y = base.y + 2.0 + (i%2?0.55:0);
    m.position.copy(pos);
    m.userData.base.copy(pos);
    m.userData.alive = true;
    m.visible = false;            // 搭乗が終わってから（enterCockpit）出す
  });
}
function setGatesVisible(v){ gates.forEach(g => g.visible = v && g.userData.alive); }

/* =========================================================
   敵ドローン
   ========================================================= */
const drones = [];
const droneGeo = new THREE.OctahedronGeometry(0.3, 0);
/* 見た目は全機同じなのでマテリアルは1つを共有する（描画切替を減らす） */
const droneMat = new THREE.MeshStandardMaterial({
  color:0x1a0d0d, emissive:0xff4422, emissiveIntensity:1.8, metalness:.7, roughness:.3
});
for (let i=0, n=(LOW?4:8); i<n; i++){
  const m = new THREE.Mesh(droneGeo, droneMat);
  m.userData = {drone:true, alive:true, a:Math.random()*Math.PI*2, r:5+Math.random()*5, y:1.2+Math.random()*3, spd:.3+Math.random()*.35, z:4+Math.random()*8};
  m.visible = false;
  scene.add(m);
  drones.push(m);
}
function setDronesVisible(v){ drones.forEach(d => d.visible = v && d.userData.alive); }

/* =========================================================
   自機の腕（カメラに追従する一人称ウェポン）
   ========================================================= */
const arms = new THREE.Group();
const armParts = [];
const BLADE_LEN = 1.95;
function buildArms(){
  const metal = new THREE.MeshStandardMaterial({color:0x2a3038, metalness:.9, roughness:.4});
  const steel = new THREE.MeshStandardMaterial({color:0xc4cad2, metalness:.95, roughness:.3});
  [-1, 1].forEach(side => {
    const g = new THREE.Group();
    /* 肩／肘まわりの関節。ここは常に固定（振り上げアニメーションでも動かさない）。
       画像参考：丸い球体ジョイント＋その下に小さな四角いブラケット。 */
    const joint = new THREE.Mesh(new THREE.SphereGeometry(.19,16,14), metal);
    joint.position.set(0,0,.55);
    const bracket = new THREE.Mesh(new THREE.BoxGeometry(.22,.2,.16), metal);
    bracket.position.set(0,-.02,.36);
    const bolt = new THREE.Mesh(new THREE.CylinderGeometry(.05,.05,.05,10), steel);
    bolt.rotation.x = Math.PI/2; bolt.position.set(.09,-.02,.4);
    g.add(joint, bracket, bolt);

    /* 「腕以降」＝刃の部分。ここだけが肩を支点に振り上がる。
       画像参考：発光ラインなし、マットな金属一枚だけの細長い刃。 */
    const swing = new THREE.Group();
    const blade = new THREE.Mesh(new THREE.ConeGeometry(.085,BLADE_LEN,28), steel);
    blade.rotation.x = -Math.PI/2;     // 先端(頂点)を前方(-Z)へ
    blade.position.set(0,0,-.7);
    swing.add(blade);
    swing.position.set(0,0,0);         // 支点＝関節の中心（gの原点）
    /* パンチ時、刃先の位置を追うための目印（白いエフェクトをここから出す） */
    const tip = new THREE.Object3D();
    tip.position.set(0,0,-.7-BLADE_LEN/2);
    swing.add(tip);
    g.add(swing);

    g.position.set(side*.62, -.46, -.5);
    g.rotation.set(-.06, side*.10, side*-.05);
    g.userData = {home:g.position.clone(), rot:g.rotation.clone(), side, swing, tip};
    arms.add(g);
    armParts.push(g);
  });
  arms.visible = false;
  camera.add(arms);
}
buildArms();

/* =========================================================
   パンチ / キック（PC：クリックで発火／スマホ：タップで発火）
   ========================================================= */
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const sparks = [];
const recoil = {x:0, y:0};
let aimHover = null;                 // 現在照準が重なっている対象（PCのホバー判定用）

/* 一人称視点でのパンチ演出（コックピット中は機体本体を隠しているため、
   カメラに追従する腕オブジェクト側でモーションを再生する） */
const strikeAnim = {type:null, t:0, armIdx:0, swingHigh:-2.0};
const PUNCH_DUR = 0.22;
/* 振り上げ角度（最高点）を、角度を少しずつ振りながら実際にカメラへ投影して自動決定する。
   固定値だと画面端で切れたり、視線軸に近づいて縮んで見えたりするため、
   ①NDCが画面端(x/y)を超える ②カメラの裏へ回り込む(project().z>1)
   ③投影上の見かけの長さ（支点→刃先の画面ピクセル距離）が縮み始める
   のいずれか直前で止まる角度を都度計算する。 */
function computeSwingHigh(g){
  const swing = g.userData.swing, tip = g.userData.tip;
  const savedRot = swing.rotation.x;
  const pivotWorld = g.getWorldPosition(new THREE.Vector3());
  const pivotNdc = pivotWorld.clone().project(camera);
  const pivotPx = {x:(pivotNdc.x*.5+.5)*innerWidth, y:(-pivotNdc.y*.5+.5)*innerHeight};

  let best = 0, bestLen = 0;
  for (let a = 0; a > -Math.PI*0.95; a -= 0.02){
    swing.rotation.x = a;
    swing.updateMatrixWorld(true);
    const tipWorld = tip.getWorldPosition(new THREE.Vector3());
    const ndc = tipWorld.clone().project(camera);
    if (ndc.z > 1) break;                                          // カメラの裏側に回り込んだ
    if (Math.abs(ndc.y) > 0.92) break;                              // 画面上端／下端に到達（X軸回転ではX位置は変化しないためY方向のみ判定）
    const px = (ndc.x*.5+.5)*innerWidth, py = (-ndc.y*.5+.5)*innerHeight;
    const len = Math.hypot(px-pivotPx.x, py-pivotPx.y);
    if (bestLen > 0 && len < bestLen*0.97) break;                  // 見かけの長さが縮み始めた
    bestLen = Math.max(bestLen, len);
    best = a;
  }
  swing.rotation.x = savedRot;
  swing.updateMatrixWorld(true);
  return best;
}
/* 探索は約150回のマトリクス更新＋投影になるので、撃つたびには回さない。
   結果は画面サイズ（＝画角と縦横比）が変わらない限り同じなので、
   腕ごとにキャッシュし、リサイズ時だけ捨てる。 */
const swingHighCache = [null, null];
function invalidateSwingHigh(){ swingHighCache[0] = swingHighCache[1] = null; }
function triggerStrikeAnim(){
  strikeAnim.type = 'Punch';
  strikeAnim.t = 0;
  strikeAnim.armIdx = strikeAnim.armIdx ? 0 : 1;   // 左右交互に突き出す
  const i = strikeAnim.armIdx;
  if (swingHighCache[i] === null) swingHighCache[i] = computeSwingHigh(armParts[i]);
  strikeAnim.swingHigh = swingHighCache[i];
}
/* 機体の向き（降機してもそのまま保持する）。移動はしないので yaw だけ持つ */
const pilot = {yaw:0};
/* GLBモデルの正面がワールドの+Z軸と一致していないための補正。
   ロボットが横を向いて見える場合はここの符号/値を調整する
   （+Math.PI/2 で反対に見える場合は -Math.PI/2 を試す）。 */
const FACE_OFFSET = -Math.PI/2;

/* grav は1粒あたりの重力加速度。火花は既定の9で素早く落ち、
   粉塵は1.2程度にして横へ広がりながらゆっくり沈む。 */
function spawnSparks(pos, color, n=16, spread=4, size=.09, life=.55, grav=9){
  if (LOW) n = Math.max(4, Math.round(n * .5));   // スマホでは粒を減らす
  const p = new Float32Array(n*3), v = [];
  for (let i=0;i<n;i++){
    p[i*3]=pos.x; p[i*3+1]=pos.y; p[i*3+2]=pos.z;
    v.push(new THREE.Vector3((Math.random()-.5)*spread,(Math.random()-.2)*spread,(Math.random()-.5)*spread));
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(p,3));
  const pts = new THREE.Points(geo, new THREE.PointsMaterial({color, size, transparent:true, opacity:1, depthWrite:false}));
  scene.add(pts);
  sparks.push({pts, v, life, max:life, grav});
}

/* =========================================================
   発光エフェクト共通部品（マズルフラッシュ・着弾グロー・光条）
   色は現在のページテーマ(themeColor)に追従。
   ========================================================= */
const fx = [];   // {obj, life, max} 汎用フェード管理（グロー/光条スプライト）
function softGlowTexture(size, soft){
  const c = document.createElement('canvas'); c.width = c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size/2,size/2,0, size/2,size/2,size/2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(soft, 'rgba(255,255,255,.4)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g; ctx.fillRect(0,0,size,size);
  return new THREE.CanvasTexture(c);
}
function streakTexture(){
  const w=128, h=16;
  const c = document.createElement('canvas'); c.width=w; c.height=h;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0,0,w,0);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(.5, 'rgba(255,255,255,.9)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g; ctx.fillRect(0,0,w,h);
  return new THREE.CanvasTexture(c);
}
const glowTex = softGlowTexture(64, .35);
const rayTex = streakTexture();

/* opts.op0 … 初期の不透明度（既定1）
   opts.from/to … 寿命いっぱいで from→to へ拡大する（霧の輪など） */
function addFx(obj, life, opts){
  scene.add(obj);
  fx.push({obj, life, max:life, op0:(opts && opts.op0) ?? 1, from:opts && opts.from, to:opts && opts.to});
}
function spawnGlowSprite(pos, color, scale, life){
  const mat = new THREE.SpriteMaterial({map:glowTex, color, transparent:true, opacity:1, depthWrite:false, blending:THREE.AdditiveBlending});
  const spr = new THREE.Sprite(mat);
  spr.position.copy(pos);
  spr.scale.setScalar(scale);
  addFx(spr, life);
}
function spawnRays(pos, color, n, len, life){
  if (LOW) n = Math.max(2, Math.round(n * .5));
  for (let i=0;i<n;i++){
    const mat = new THREE.SpriteMaterial({map:rayTex, color, transparent:true, opacity:1, depthWrite:false, blending:THREE.AdditiveBlending, rotation:Math.random()*Math.PI});
    const spr = new THREE.Sprite(mat);
    spr.position.copy(pos);
    spr.scale.set(len*(.7+Math.random()*.6), len*.14, 1);
    addFx(spr, life);
  }
}
const beamGeo = new THREE.CylinderGeometry(1,1,1,8,1,true);
beamGeo.translate(0,.5,0);
/* トレイル用：付け根(先端側)は太く、末端は0へ先細りする「彗星の尾」形状。
   幅が一定の線ではなく、飛んでいる方向がひと目でわかる光の尾を引かせる。 */
const laserTrailGeo = new THREE.CylinderGeometry(1,0,1,8,1,true);
laserTrailGeo.translate(0,.5,0);

/* =========================================================
   レーザー飛翔体
   ---------------------------------------------------------
   マズル（アーム先端）から発射され、実際に空間を飛んで着弾する
   独立した飛翔体として管理する（毎フレーム引き直す線描画ではない）。
   ミサイルのように「細く・尾を引きながら・見えるスピードで」飛ばす。
   ========================================================= */
const LASER = {
  speed: 60,          // 飛翔速度（m/s相当）：着弾まで数フレームかけて見えるよう抑えめに
  headLen: 0.4,        // 先端（弾体）の長さ：細い光線の先端
  trailLen: 3.6,        // 末尾（トレイル）の長さ：長めに引いて飛翔感を出す
  thickness: 0.022,     // 太さ（旧実装より大幅に細く）
  maxLife: 1.4,          // タイムアウト（秒）：目標に届かなくても消す
  missDist: 6,            // 外れた場合に飛ばす距離
};
const activeLasers = [];
const _laserV = new THREE.Vector3();

/* 発射：muzzlePos→targetPos の単位ベクトルを求め、頭部＋トレイルのメッシュを生成して
   activeLasers で管理する。targetPos は常にカーソルが狙っている3D座標（命中点、
   または外れた場合はカーソル方向へ飛ばした先の点）で、impact=false は外れ弾
   （着弾エフェクトなしでそのまま飛び去る）を表す。 */
function shootLaser(muzzlePos, targetPos, color, impact, sparkOpts = {}){
  const dir = _laserV.subVectors(targetPos, muzzlePos);
  const dist = dir.length();
  const hasDir = dist > 1e-4;
  const finalDir = hasDir ? dir.clone().normalize() : new THREE.Vector3(0,0,-1).applyQuaternion(camera.quaternion);
  const finalTarget = targetPos.clone();
  const totalDist = hasDir ? dist : LASER.missDist;

  spawnGlowSprite(muzzlePos, color, .5, .12);   // マズルフラッシュ

  const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0), finalDir);

  const head = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({color, transparent:true, opacity:1, depthWrite:false, blending:THREE.AdditiveBlending}));
  head.scale.set(LASER.thickness, LASER.headLen, LASER.thickness);
  head.quaternion.copy(quat);
  scene.add(head);

  /* 付け根＝先端と同じ太さ、末端＝0（先細り）の彗星の尾 */
  const trail = new THREE.Mesh(laserTrailGeo, new THREE.MeshBasicMaterial({color, transparent:true, opacity:.65, depthWrite:false, blending:THREE.AdditiveBlending}));
  trail.scale.set(LASER.thickness, 0.001, LASER.thickness);
  trail.quaternion.copy(quat);
  scene.add(trail);

  activeLasers.push({
    head, trail, dir: finalDir,
    origin: muzzlePos.clone(), pos: muzzlePos.clone(), target: finalTarget,
    color: new THREE.Color(color),
    speed: LASER.speed,
    distanceToTarget: totalDist,
    life: LASER.maxLife,
    impact: !!impact,
    sparkColor: new THREE.Color(sparkOpts.color !== undefined ? sparkOpts.color : color),
    sparkN: sparkOpts.n ?? 26,
    sparkSpread: sparkOpts.spread ?? 5,
  });
}

/* 着弾エフェクト：命中点の閃光・火花・光条をまとめて出す */
function createHitEffect(pos, color, sparkColor, sparkN, sparkSpread){
  muzzleLight.color.copy(color);
  muzzleLight.position.copy(pos);
  muzzleLight.intensity = 24;
  spawnSparks(pos, sparkColor, sparkN, sparkSpread);
  spawnGlowSprite(pos, color, 1.6, .28);
  spawnRays(pos, color, 6, 2.4, .3);
}

/* 毎フレーム：飛翔中のレーザーを進行方向へ前進させ、先端・トレイルの位置を更新する。
   目標到達／タイムアウトで着弾処理をしてメッシュを破棄する（逆順ループで安全にsplice）。 */
function updateLasers(dt){
  for (let i = activeLasers.length - 1; i >= 0; i--){
    const l = activeLasers[i];
    const moveDist = l.speed * dt;
    l.pos.addScaledVector(l.dir, moveDist);
    l.distanceToTarget -= moveDist;
    l.life -= dt;

    const traveled = l.origin.distanceTo(l.pos);
    const trailLen = Math.min(LASER.trailLen, Math.max(0, traveled - LASER.headLen));
    l.head.position.copy(l.pos).addScaledVector(l.dir, -LASER.headLen);
    l.trail.position.copy(l.pos).addScaledVector(l.dir, -(LASER.headLen + trailLen));
    l.trail.scale.y = Math.max(0.001, trailLen);
    l.trail.visible = trailLen > 0.001;

    if (l.distanceToTarget <= 0 || l.life <= 0){
      if (l.impact && l.distanceToTarget <= 0){
        createHitEffect(l.target, l.color, l.sparkColor, l.sparkN, l.sparkSpread);
      }
      scene.remove(l.head, l.trail);
      l.head.material.dispose();
      l.trail.material.dispose();
      activeLasers.splice(i, 1);
    }
  }
}

const _dv = new THREE.Vector3();
/* ドローンは的が小さく素早いので、見た目のサイズより明確に大きい円形の当たり判定にする */
function droneAt(px, py, radiusPx = 46){
  let best = null, bestD = Infinity;
  drones.forEach(d => {
    if (!d.userData.alive || !d.visible) return;   // 非表示中（2026-09-10：ドローン撤去）は撃てない
    _dv.copy(d.position).project(camera);
    if (_dv.z > 1) return;                                  // カメラの後ろ
    const sx = (_dv.x*.5+.5)*innerWidth, sy = (-_dv.y*.5+.5)*innerHeight;
    const dist = Math.hypot(sx-px, sy-py);
    if (dist <= radiusPx && dist < bestD){ bestD = dist; best = d; }
  });
  return best;
}

/* ページ面への着弾判定。
   ページは画面に貼り付いた矩形なので、画面座標のまま当たりを見ればよい。 */
function overPanelPx(px, py){
  if (!panelOn || panelState.shatter > 0) return false;
  const r = panelEl.getBoundingClientRect();
  return px >= r.left && px <= r.right && py >= r.top && py <= r.bottom;
}
/* ワールド座標 → 画面座標（DOM側でエフェクトを描くため） */
const _sv = new THREE.Vector3();
function toScreen(v){
  _sv.copy(v).project(camera);
  return {x:(_sv.x*.5+.5)*innerWidth, y:(-_sv.y*.5+.5)*innerHeight};
}

KRC.fire = (px, py) => {
  ndc.x = (px/innerWidth)*2 - 1;
  ndc.y = -(py/innerHeight)*2 + 1;

  play('Punch');
  triggerStrikeAnim();
  recoil.x += (Math.random()-.5)*.005;
  recoil.y += .008;

  /* アーム先端からのビーム発射。発射点は今まさに突き出す腕の刃先。
     色は固定せず、現在のページテーマ(themeColor)に追従させる。 */
  const beamOrigin = armParts[strikeAnim.armIdx].userData.tip.getWorldPosition(new THREE.Vector3());

  const drone = droneAt(px, py);
  if (drone){
    const u = drone.userData;
    u.alive = false; drone.visible = false;
    shootLaser(beamOrigin, drone.position.clone(), themeColor, true, {color:0xff6633, n:26, spread:5});
    setTimeout(()=>{ u.alive = true; if (KRC.mode==='cockpit') drone.visible = true; }, 4000);
    return {kind:'drone', score:50};
  }

  raycaster.setFromCamera(ndc, camera);
  const hit = raycaster.intersectObjects(gates.filter(g => g.userData.alive), false)[0];
  if (!hit){
    /* 開いているページの面を撃った場合。
       ページは素のDOMとして画面の手前にあり、WebGLの光は裏に隠れてしまうので、
       弾道と着弾はUI側にDOMで描いてもらう（発射点の画面座標を渡す）。 */
    if (overPanelPx(px, py)) return {kind:'panel', from:toScreen(beamOrigin), to:{x:px, y:py}};
    shootLaser(beamOrigin, raycaster.ray.at(6, new THREE.Vector3()), themeColor, false);
    return null;
  }

  const u = hit.object.userData;
  u.alive = false; hit.object.visible = false;
  shootLaser(beamOrigin, hit.point.clone(), themeColor, true, {n:40, spread:7});
  /* 撃ち抜いたゲートはページを閉じるまで伏せておき、閉じたら元の位置へ戻る */
  KRC.setPanelGate(hit.object);
  KRC.onGateSelect(u.key);
  return {kind:'gate', key:u.key};
};

/* 毎フレーム：PCではカーソルが対象に重なった瞬間に照準を拡大するだけ。
   遷移・撃墜はクリック（strike）で別途行う */
function updateAimHover(){
  /* ページの上では、リンクやボタンのホバーをDOM側が見ているのでそちらに任せる
     （照準そのものは出したままにする）。
     KRC.overPanel は「指／カーソルがページの上にあるか」なので、照準が指と
     一致しないスマホでは使えない（ページをスクロールした指の位置が残り続ける）。
     照準の座標そのもので判定する。 */
  const aimOnPanel = KRC.touch ? overPanelPx(KRC.aim.x, KRC.aim.y) : KRC.overPanel;
  if (KRC.mode !== 'cockpit' || aimOnPanel){
    if (aimHover){ aimHover = null; if (!aimOnPanel) KRC.onAimHover(false); }
    return;
  }
  /* 狙っている点は KRC.aim（PC＝カーソル／スマホ＝画面中央の照準）。
     視界の向き(view)とは別物なので、ここで KRC.pointer を見てはいけない。 */
  ndc.x = (KRC.aim.x/innerWidth)*2 - 1;
  ndc.y = -(KRC.aim.y/innerHeight)*2 + 1;
  raycaster.setFromCamera(ndc, camera);
  const gateHit = raycaster.intersectObjects(gates.filter(g => g.userData.alive), false)[0];
  const obj = gateHit ? gateHit.object : droneAt(KRC.aim.x, KRC.aim.y);

  if (obj === aimHover) return;
  aimHover = obj;
  if (!obj){ KRC.onAimHover(false); return; }
  /* ホバーは照準拡大・対象の浮き上がりだけ。遷移／撃墜はクリックで行う */
  KRC.onAimHover(true, obj.userData.gate ? KRC.themes[obj.userData.key].label : 'DRONE');
}

/* =========================================================
   モード制御（カメラ）
   ========================================================= */
let mode = 'browse';                 // opening | browse | boarding | cockpit | ejecting
let seqT = 0;                        // 演出経過秒
/* 搭乗カットだけは経過秒をフレーム差分ではなく実時間で測る（KRC.board()で
   基準時刻を控える）。UI側(main.js)の暗転・搭乗完了はsetTimeoutの実時間で
   進むのに対し、こちらを dt の積算にすると、dtが Math.min(...,.05) で
   頭打ちになる都合上、フレームが落ちた端末では3D側だけが遅れて
   enterCockpit()に届かない。倉庫を映したままの#bg3dが実サイトの手前に
   出て「搭乗すると画面が真っ黒」になる原因だったため実時間に変更した。 */
let boardStartMs = 0;
/* 搭乗は4秒の一続きのカット。段取りは updateCamera の boarding 節を参照。
   UI側(main.js)が突入の瞬間に暗転をかぶせるので、秒数を変えるときは
   両方そろえること（片方だけ変えると暗転がずれて演出が見えなくなる）。 */
const BOARD_DUR = KRC.reduce ? 0.4 : 4.0;
const EJECT_DUR = KRC.reduce ? 0.2 : 1.0;

KRC.board = () => {
  if (!robot.ready) return;
  mode = 'boarding'; seqT = 0; boardStartMs = performance.now();
  play('Idle', .25);
  hatch.visible = true;
  setHatchOpen(0);
  resetView();                 // 前回の搭乗で振り向いた向きは持ち越さない
  /* 2026-09-10: メニューゲート（撃って各ページへ遷移する浮遊パネル）を
     搭乗演出から撤去（依頼：プロモサイトを裂いて壊す演出だけを残し、
     3D空間側で「HOMEなどを撃つ」ナビゲーションは消してほしいとのこと）。
     buildGates()/positionGatesForBoard()を呼ばなければ gates 配列が
     空のまま＝ヒットテスト(strike()・updateAimHover()のraycaster)も
     何もヒットしなくなるので、他の分岐に手を入れる必要はない。
     ページ遷移は既存どおり .site-header のナビ（搭乗中も見えたまま）
     から行える。元に戻すときはこの2行のコメントアウトを外すだけでよい。
  buildGates();
  positionGatesForBoard();     // 搭乗するたびに、その時点の向きの正面へ並べ直す
  */
};
KRC.skipBoard = () => enterCockpit();
KRC.eject = () => { mode = 'ejecting'; seqT = 0; };
/* UI側(main.js)の搭乗完了と3D側の状態を必ず一致させるための入口。
   3Dがまだ搭乗カットの途中でも（フレーム落ち・タブが裏・GLB未着で
   KRC.board()自体が空振り、など）、UIがコックピットへ移る瞬間にここで
   追いつかせる。何度呼んでも二重には効かない。 */
KRC.enterCockpit = () => enterCockpit();

function enterCockpit(){
  if (mode === 'cockpit') return;
  mode = 'cockpit';
  /* 「3D側も確かにコックピットに入った」印。#bg3dを実サイトより手前へ
     出すCSS（core-3d.css）はこのクラスとの複合で効かせてあり、倉庫が
     映ったままのcanvasがページを覆うことを防いでいる。 */
  document.body.classList.add('cockpit3d');
  if (robot.root) robot.root.visible = false;   // 中に入ったので機体外観は消す
  hatch.visible = false;
  arms.visible = true;
  /* 2026-09-11: 背後の倉庫（壁・床・グリッド）は実サイトの上に重ねる邪魔に
     なるので隠すが、以前のように自機の腕とレーザーは#bg3d上に見せたい
     （依頼）。#bg3dごとCSSで消すと腕もレーザーも道連れで消えてしまうため、
     canvas自体は表示したまま、環境オブジェクトだけをここでvisible=falseに
     する（renderer alpha:true なので、何も描かれない部分は透過して
     実サイトが透ける）。core-3d.css側の#bg3d非表示ルールは撤去済み。 */
  hangar.visible = false;
  grid.visible = false;
  // 2026-09-10: ゲートは撤去（上のKRC.board参照）。gates配列は常に空なので
  // setGatesVisible(true)を呼んでも何も出ない実質no-opだが、意図を明示する
  // ため呼び出し自体を消してある。
  // 2026-09-10: 敵ドローン（横から飛んでくるオレンジの多面体）も依頼により
  // 撤去。見えないのに撃てる当たり判定が残ってしまうため、ここで出さない
  // （drones配列自体は初期化済みで存在するが、visible=falseのまま）。
  // droneAt()側もd.visibleを見て弾くようにしてあるので二重に安全。
  fogBase = FOG_COCKPIT;
}
function leaveCockpit(){
  mode = 'browse';
  document.body.classList.remove('cockpit3d');
  releasePanelGate();
  if (robot.root) browseCenter.copy(robot.root.position);   // 降りた場所を新しいうろつき中心にする
  act.timer = 0;
  if (robot.root) robot.root.visible = true;
  arms.visible = false;
  hangar.visible = true;
  grid.visible = true;
  setGatesVisible(false);
  setDronesVisible(false);
  fogBase = FOG_BROWSE;
  /* オープニング明けと同じく、フェードなしで即Idleの1コマ目に固定する。
     browse中はmixerの更新自体を止めるので、フェードを指定してもここでしか
     反映されない＝そのフレームの表情のまま静止する。 */
  play('Idle', 0);
  if (robot.mixer) robot.mixer.update(0);
}

const easeIO = x => x < .5 ? 2*x*x : 1 - Math.pow(-2*x+2, 2)/2;
const easeOut = x => 1 - Math.pow(1-x, 3);

/* =========================================================
   オープニング（GSAPで組んだカット割り／全6.10秒）
   ---------------------------------------------------------
   狙いは「実寸2.2mの機体を、カメラと光と2Dの線だけで巨大に見せる」こと。
   モデルは全高2.2mのまま拡大しない。

   迫力を作る7規則（カット割りより先に、これが設計の前提）：
     1. カット尺を加速させる  1.95 → 0.67 → 0.63 → 0.48 → 0.22 秒
        等間隔だと、いくつ切っても1本の長回しに見える。
        頭の1.95秒だけが長いのは、そこが「切らずに寄せきる」1本のカットだから。
        中でカメラが加速し続けるので尺の長さは目立たない（規則5を参照）
     2. 露出をカットごとに一段ずつ上げる  .45→.58 → .70 → .84 → .96 → 解放
        「だんだん全貌が見えていく」を明るさそのもので表現する。
        頭のカットだけは境界の段差ではなく2.6秒かけた連続の上げにする
     3. 機体の見た目の大きさを毎カット変える（遠景→足元→脚→腕→全身）
     4. 決めのカットの最後で0.45秒、カメラ・機体・光・強調線をすべて止める
     5. カメラと機体で速度が違うこと。同じ速度で動くとスケール感が消える。
        機体は等速で歩き、カメラだけが expo.out で急接近して追い越す。
        ただしカット内でカメラが完全に止まる形にはしないこと（下記の注意を参照）
     6. 出す前に必ず「タメ」を置く。跳ぶ直前に mixer.timeScale を 0.30 まで
        落として沈み込みを見せ、放つ瞬間に 2.0 へ跳ね上げる
     7. 衝撃は光より前に見せること。着地と同時に画面を白く埋めると、
        最大の揺れも粉塵も観客には届かず「地味だが最後だけ光る」映像になる。
        見せる → 光を乗せる、の順を崩さない（強さ0.40まで。埋めない）
   補則：隣り合うカットは「被写体の大きさ・カメラ高・明るさ」のうち
         最低2つが変わっていること。でないと切替として認識されない。

   　0.0–1.95 APPROACH 霧だけの暗い床。歩いてくる機体へ、切らずに足元まで
   　                 寄せきる1本のカット。9.97m→1.98m。ここを途中で
   　                 切らないこと（寄りかけで場面が変わるのが最悪の繋ぎ）
   　1.95–2.62 FOOT_R  足元を機体の「右」から（方位70°＝ほぼ真横）。霧が足首に絡む
   　2.62–3.25 ARM_L   腕を機体の「左」から（方位-59°）。機体を挟んだ切り返し。
   　                 金属のエッジが光り出す。後半2.85–3.25で減速して停止し、
   　                 最後の接地(3.15)が歩行区間で最大の衝撃
   　3.25–3.73 CHARGE 床すれすれの煽りへ切替。Jumpをスロー(0.30倍)で沈み込ませる＝タメ。
   　                 カメラだけ expo.out で急接近し、回り込みは等速で回し続ける
   　3.73–3.95 KICK   timeScale 2.0 で解放。OPEN.hop で実際に1.18m浮かせ、
   　                 空中でKickを伸ばす。カメラは expo.in で加速しながら突っ込む
   　3.95–4.11 IMPACT 着地。最大の揺れ(.062)＋粉塵＋強調線が最深まで食い込む。
   　                 0.05秒のヒットストップ（mixer停止）を頭に置く。
   　                 繋ぎの手前＝実際に見える区間。0.20秒とること
   　3.98–4.33 　　   着地の発光（強さ0.40まで）。幕ではないので白で埋めない
   　4.15–4.65 繋ぎ  床すれすれの煽りから真正面・全身の決めまで、カットを挟まず
   　                 カメラだけで繋ぐ0.50秒。距離1.53→4.60m・高さ0.42→1.30m・
   　                 方位45.8°→0°・fov52→40 を同じイーズで同時に振り抜く。
   　                 機体は4.15から等速でGuardに入り4.55で構え終わる
   　4.65–5.60 決め  カメラが止まった瞬間にロゴを開き（0.50秒）、
   　                 5.15–5.60は完全静止＝これが決め絵
   　5.60–6.10 LAND   ロゴと強調線をフェード、ブラウズのカメラ値へ収束して引き渡す

   ■ 触ってはいけないところ
   ・歩行区間(0.0–3.25)の walk tween は必ず ease:'none'。実測の歩行速度1.15m/sと
     接地0.5秒周期にクリップ再生速度を噛ませてあるので、イーズを付けると足が滑る。
     速度差（規則5）はカメラ側の dolly / orbit だけで作ること。
   ・カット内で dolly と orbit の両方にイーズを付けないこと。両方が終わり際で
     止まると、カメラが動いている感じが消えて全部が定点映像に見える
     （最初の実装がこれで失敗した）。片方を expo.out で急接近させるなら、
     もう片方は ease:'none' で回し続ける。
   ・冒頭のAPPROACHは足元まで dolly を落としきる（1→0.11）。途中で次のカットへ
     逃げないこと。「寄りかけたところで場面が変わる」のがいちばん締まらない。
   ・FOOT_R と ARM_L は機体を挟んで左右反対側に置くこと。同じ側から撮ると
     カットが変わったと認識されず、ただ寄っただけに見える。
   ・決めへはカットで切らず、カメラを繋いで移動させる（4.15–4.65の0.50秒）。
     以前は閃光で切ってワープさせていたが、4つ目のカットから決めへ飛ぶのが
     不自然だったので繋ぎに変えた。尺は0.50秒。長く取ると床すれすれ(0.42m)から
     全身の位置(1.30m)へ上がる動きが間延びして着地の勢いが抜け、短すぎると
     繋いだことが読めない（1.30秒と0.10秒の両方を実際に組んで確かめた）。
     5チャンネルは同じ power1.out で揃えること（詳細は繋ぎのコメント）。
   ・着地(3.95)から繋ぎの開始(4.15)までの0.20秒を詰めないこと。ここが衝撃を
     見せている唯一の区間で、すぐカメラを動かすと当たった重さが流れる。
   ・決めの画面に文字は出さない。以前あった #opening-title（KRC-01 // SYS: ALL
     GREEN ／ TGS2026.）は削除した。同じコピーは演出明けのヒーローに出るので、
     決め絵はロゴ1枚に絞ってある。増やすなら機体の足元ではなく、まずロゴとの
     関係を決めること。
   ・ロゴ(#opening-logo)を置いてよいのは機体の頭上に残る余白だけ。決めで注視点を
     0.32m持ち上げたあとの機体の上端は画面の縦29.1%、Guardの構えで肩が上がるぶんを
     引いて27.6%が下限。大きさはCSS側の --op-mark で決めている。FINALEの画角
     （fov40・被写体距離4.60m）・OPEN.aim・決めのポーズのどれを変えても機体の位置は
     変わるので、必ず一緒に見直すこと。
     出すのは4.65（カメラが止まりきったあと）。前倒しすると、構えの途中の
     背の高いシルエットに大きいロゴが触れる。
   ・閃光は演出中に1回だけ。色を足したくなっても発光の回数は増やさないこと
     （光過敏への配慮。詳細は buildFlashOverlay のコメント）。

   ・GLB(3.7MB)の到着前でも画が持つよう、待っている間は倉庫の中を
     ゆっくり流す。到着した時点でカット割りが始まる
   ・カメラは updateCamera の通常経路を通さず直接置く。カットの切り替えを
     はっきり見せたいので、ブラウズ用の追従補間を挟まない
   ・機体の位置はここでだけ動かす。updateBrowseAct は mode==='browse' の
     ときしか走らないので、位置の取り合いは起きない
   GSAPが読めなかった場合（vendor/gsap.min.js の取得失敗）・reduced-motion・
   当日すでに再生済みのときは startOpening が false を返し、UI側がそのまま
   本編へ進む。
   ========================================================= */
const gsap = window.gsap;
const OPEN_WALK_FROM = -3.497;       // 歩き始める距離（機体の正面ベクトル上で測る。負＝後方）
/* GLB実測：歩幅0.59m／2歩per秒 → 等速1.18m/s。接地はクリップ時刻 0.00 と 0.50。
   実測に基づく制約なので変更しないこと（速度上限1.15m/s・接地間隔0.5秒）。 */
const OPEN_SPEED_BASE = 1.18;
const OPEN_STEP_SEC = 0.5;
const OPEN_SPEED_MAX = 1.15;
const DUST_COLOR = new THREE.Color(0x8d98a6);   // 粉塵は灰色系（テーマカラーは使わない）

const OPEN = {
  active:false, waiting:false, shot:0, dolly:1, fov:54, walk:OPEN_WALK_FROM, drift:0, tl:null,
  shake:0,        // カメラ揺れの強さ[rad]。接地で瞬間的に入れ、毎フレーム指数減衰させる
  exposure:.28,   // 露出の倍率。updateDim の基準値に掛かる
  fogK:1.9,       // フォグ濃度の倍率。updateDim の基準値に掛かる
  rim:0,          // 逆光(rimLight)の強さ
  key:.10,        // keyLight の倍率（KEY_BASE に掛かる）
  bloom:0,        // ブルーム強度の加算量（0〜OPEN_BLOOM_ADD）
  orbit:0,        // 機体を軸にした回り込み[rad]。0で正面基準のまま
  /* カメラ高への加算[m]。CUTS の pos[1] はカット内で固定なので、
     カットの途中で「引きながら持ち上げる」にはこれを別に動かす。
     dolly（水平距離）・orbit（回り込み）と同じ役割の高さ版。
     0 のときは従来と完全に同じ計算になる。 */
  rise:0,
  /* 注視点の高さへの加算[m]。カメラ位置と画角はそのままに、カメラの向きだけを
     上げ下げする＝被写体が画面の中で上下に動く（+で機体が下へ寄る）。
     決めのカットで機体を画面の下へ寄せ、頭上にロゴの居場所を作るために使う。
     rise（カメラを持ち上げる）とは別物。rise は見る位置が変わるので煽り／俯瞰が
     変わってしまい、決め絵の角度が崩れる。ここで欲しいのは構図だけの移動。 */
  aim:0,
  land:0,         // 1でブラウズのカメラ値へ完全に収束した状態
  step:0,         // 接地1回あたりの揺れの強さ。0のカットでは接地演出を出さない
  lines:0,        // 強調線の不透明度 0〜1
  linesR:.30,     // 強調線が画面中央側に残す余白の率。小さいほど画面枠から深く食い込む
  mist:0,         // 霧板の濃度 0〜1
  /* 閃光の強さ 0〜1。画面全面の白オーバーレイ（#opening-flash）の不透明度。
     露出(OPEN.exposure)を上げる方法では代用できない。ブルームを足しても
     画面全体が真っ白まで飛ばないので、カメラのワープを隠す幕にならない。 */
  flash:0,
  /* keyLight を機体の正面側へ寄せる率 0〜1。
     keyLight はワールド固定(3,6,5)で、機体は -X を向いているので既定では逆光気味。
     正面側から見せる CHARGE / KICK / FINALE で上げて正面から当てる。 */
  keyFront:0,
  /* 接地面からの浮き[m]。GLBのクリップはどれもその場再生で root motion を
     持たないので、「跳んだ」は robot.root.position.y をここで足して作る。
     Jump/Kick のクリップと合わせて使う。0以外のまま演出を抜けると機体が
     宙に浮いたままになるので、reset で必ず0へ戻すこと。 */
  hop:0,
};
const OPEN_BLOOM_ADD = .68;          // 0.42 → 1.10
/* カメラ揺れの縦移動[m/rad]と減衰率[1/s]。
   減衰を上げるほど「ガッ」と一撃で収まる。9だと尾を引いて船酔いの動きになり、
   衝撃ではなく揺れっぱなしに見えたので 13 まで上げてある。 */
const SHAKE_POS = 1.0;
const SHAKE_DECAY = 13;

/* ---------------------------------------------------------
   機体を基準にした基底ベクトル
   ---------------------------------------------------------
   カメラ位置・注視点・逆光の位置は、すべてワールドXYZではなく
   「機体から見た向き」＝ [右, 上, 前] で書き、ここで展開する。
   ワールド軸で決め打ちすると FACE_OFFSET の符号に依存して破綻する。

   FACE_OFFSET は現状の -Math.PI/2 で正しい（GLBのつま先方向から実測した
   ワールド正面 (-0.99,-0.15) が fwdVec() の返す (-1.00, 0.00) と一致する）。
   したがって pos[2]（前）が正の値でカメラは機体の正面側に来る。
   ここを負にしたり、track:true のまま後方へ置いたりしないこと。 */
const _ob = new THREE.Vector3(), _ol = new THREE.Vector3();
const _ofwd = new THREE.Vector3(), _oright = new THREE.Vector3();
const _ocp = new THREE.Vector3(), _obl = new THREE.Vector3();
/* keyLight の既定位置の控え。OPEN.keyFront で動かすので、戻す先をここに持つ */
const KEY_POS = keyLight.position.clone();
const _okey = new THREE.Vector3();
function openBasis(){
  _ofwd.copy(fwdVec());                  // 機体の正面
  _oright.set(_ofwd.z, 0, -_ofwd.x);     // その右手
}
function bonePos(name){
  const b = findBone(robot.root, name);
  return b ? b.getWorldPosition(_ob) : null;
}

/* 接地を0としたボーン高さの実測値。ボーンが引けなかったときの代用に使う。 */
const CUT_BONE_Y = {
  'mixamorig:RightFoot':.44, 'mixamorig:LeftFoot':.44,
  'mixamorig:RightHand':1.16, 'mixamorig:LeftHand':1.16,
  'mixamorig:Hips':1.38, 'mixamorig:Spine1':1.71, 'mixamorig:Spine2':1.86, 'mixamorig:Head':2.14,
};
let openBoneWarned = false;

/* 各カットの画作り。
   track=true  … 対象ボーンに追従する（機体が動いても画角が保たれる＝寄りの画）
   track=false … カメラを空間に固定する（機体が近づいてくる＝迫ってくる画）
   pos / look は [右, 上, 前]。前(+)はカメラが機体の正面側に回り込むこと。
   pos の水平成分だけが dolly 倍される（dollyを上げる＝引く）。高さは倍しない
   ―― 倍すると寄り引きのたびにカメラが上下し、大きいdollyでは床下へ潜る。
   水平成分はさらに OPEN.orbit ぶん機体の周りに回る（＝回り込み）。

   （旧演出＝霧の中を歩いてくる機体を5カットで見せる版は、シャッター演出への
   全面差し替え（依頼）で廃止した。歩行・接地・カット割りの仕組み自体
   （footfall / buildMist / buildSpeedLines 等）は他に害が無いのでそのまま
   残してあるが、いま実際に呼ばれるのは下の1カットだけ。） */
const CUTS = [
  /* シャッターが開いて機体が現れて以降、目のドアップまでを1本で見せる
     ズームカット。頭部ボーン追従(track:true)にしてあるので、機体が完全に
     静止していても常に顔へ向く。
     pos[0](右)は0＝真正面固定にしてある。以前は.42（3/4アングル）を
     付けていたが、このカットは「壁から10m」の大きいdolly値（4台）から
     使うようになったため、水平成分も比例して縮む pos[0]の効きが
     dolly=4台の時点で1.8m近い横ズレになり、「カメラが扉の正面を
     向いていない／寄っていく途中で横に振れて行き過ぎたように見える」
     原因になっていた（依頼で指摘・修正）。0にすれば dolly の大小に
     関わらず常に真正面のまま寄れる。
     pos[2]=2.8m は dolly=1 のときの基準距離。
     pos[1](-1.3) は頭部ボーンの1.3m下＝見上げる低い位置。OPEN.rise を
     0→1.3 まで足すと頭の高さ（目線）まで持ち上がる。これが「下から
     徐々にドアップにしていく」の実体（タイムライン側で駆動）。 */
  {name:'REVEAL', bone:'mixamorig:Head', track:true, pos:[0, -1.3, 2.8], look:[0, 0, 0], fov:42},
  /* 素材撮り専用（一時的・OPEN_CAPTURE_MODE参照）。「下から」をやめて
     正面・全身が入るニュートラルな高さの引きの画。track:falseでカメラを
     空間に固定し、Hips基準・高さ1.30m・水平距離4.60m・fov40（旧FINALE
     カットと同じ考え方の数値。全高2.2mの機体が画面縦の66%に収まる）。
     pos[0]=0で真正面。低い位置に持ち上げる rise は使わない。 */
  {name:'CAPTURE', bone:'mixamorig:Hips', track:false, pos:[0, 1.30, 4.60], look:[0, -.20, 0], fov:40},
];

/* =========================================================
   足元の霧（オープニング専用）
   ---------------------------------------------------------
   scene.fog(FogExp2) は空間全体に均一にかかるので足元の霧には使えない。
   床の上に薄い板を重ね、別々の速度で回してUVを流す。
   濃度は OPEN.mist で一括制御し、ブラウズ以降は必ず消す。
   ブレンドは通常（Additiveにすると白く飛んで霧に見えない）。
   ========================================================= */
const mist = new THREE.Group();
mist.visible = false;
scene.add(mist);
/* y=板の高さ／op=基準の不透明度／rot=回転速度[rad/s]／sc=UVスクロール速度 */
const MIST_LAYERS = [
  {y:.05, op:.22, rot: .050, sc: .010},
  {y:.15, op:.18, rot:-.038, sc:-.008},
  {y:.28, op:.14, rot: .030, sc: .006},
  {y:.45, op:.10, rot:-.022, sc:-.005},
];
let mistBuilt = false;
/* 柔らかいムラのアルファ。画像ファイルは増やさず canvas で描く */
function mistTexture(){
  const S = 256;
  const {cv, c} = makeCanvas(S, S);
  for (let i=0;i<30;i++){
    const x = Math.random()*S, y = Math.random()*S, r = 24 + Math.random()*56;
    const g = c.createRadialGradient(x,y,0, x,y,r);
    g.addColorStop(0, 'rgba(255,255,255,.34)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g;
    c.beginPath(); c.arc(x,y,r,0,Math.PI*2); c.fill();
  }
  return cv;
}
function buildMist(){
  if (mistBuilt) return;
  mistBuilt = true;
  const geo = new THREE.PlaneGeometry(16, 16);      // 歩行経路(4.7m)を余裕で覆う
  for (let i=0, n=(LOW?2:4); i<n; i++){
    const L = MIST_LAYERS[i];
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
      map: toTexture(mistTexture(), 2, 2), color:0x8fa4c0,
      transparent:true, opacity:0, depthWrite:false, blending:THREE.NormalBlending,
    }));
    m.rotation.x = -Math.PI/2;                      // 床に寝かせる（rotation.zは面内の回転になる）
    m.position.y = L.y;
    m.userData = L;
    mist.add(m);
  }
}
function updateMist(dt){
  mist.visible = OPEN.active && OPEN.mist > .002;
  if (!mist.visible) return;
  mist.position.set(browseCenter.x, 0, browseCenter.z);
  mist.children.forEach(m => {
    const L = m.userData;
    m.rotation.z += L.rot * dt;
    const t = m.material.map;
    t.offset.x += L.sc * dt;
    t.offset.y += L.sc * .6 * dt;
    m.material.opacity = L.op * OPEN.mist;
  });
}

/* 接地で外へ吹き飛ぶ霧。床に寝かせた輪を0.4秒で広げながら消す */
const ringGeo = new THREE.PlaneGeometry(1, 1);
function ringTexture(){
  const S = 128;
  const {cv, c} = makeCanvas(S, S);
  const g = c.createRadialGradient(S/2,S/2,0, S/2,S/2,S/2);
  g.addColorStop(0,   'rgba(255,255,255,0)');
  g.addColorStop(.62, 'rgba(255,255,255,0)');
  g.addColorStop(.78, 'rgba(255,255,255,.85)');
  g.addColorStop(1,   'rgba(255,255,255,0)');
  c.fillStyle = g; c.fillRect(0,0,S,S);
  return cv;
}
let ringTex = null;
function spawnMistRing(pos, to){
  if (!ringTex) ringTex = toTexture(ringTexture());
  const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({
    map:ringTex, color:0x9fb2cc, transparent:true, opacity:.5, depthWrite:false,
  }));
  m.rotation.x = -Math.PI/2;
  m.position.set(pos.x, .06, pos.z);
  const from = to * .3;
  m.scale.setScalar(from);
  addFx(m, .4, {op0:.5, from, to});
}

/* =========================================================
   強調線（集中線）
   ---------------------------------------------------------
   アニメOPのあの質感はカメラワークではなく、画面に貼る2Dの線が作っている。
   three.js のシーンには入れず、WebGLキャンバスの手前に重ねた別canvasへ2Dで描く。
   z-index は #bg3d(0) より上、#cockpit(70) より下。
   位置・太さ・長さは最初に1回だけ乱数で決めて保持する
   （毎フレーム振り直すとチラついて汚くなる）。

   画面の縁だけに出す：以前は機体の胸を焦点にした放射だったが、
   焦点＝機体位置は端末の画角によって動くので、線の中心と機体がずれて見えた。
   いまは画面外周に沿って線を並べ、縁から内側へ少しだけ食い込ませる。
   向きだけ画面中心へ向けているので「集まっていく」感じは残る。
   ========================================================= */
const OPEN_LINES_MARGIN = .34;  // OPEN.linesR をこの値から引いたぶんが食い込みの深さ（短辺比）
const OPEN_LINES_SCALE  = .84;  // 上の差(.04〜.12)を実際の深さへ縮める係数
const OPEN_LINES_MAX    = .10;  // 食い込みの上限。画面短辺の10%を絶対に超えない
const OPEN_LINES_OVER   = 24;   // 縁の外へはみ出させる量[px]。切り口が見えないように
let linesCv = null, linesCtx = null, linesGeom = null;
function linesDpr(){ return Math.min(devicePixelRatio || 1, 2); }
function buildSpeedLines(){
  if (linesCv || KRC.reduce) return;
  linesCv = document.createElement('canvas');
  linesCv.id = 'speedlines';
  linesCv.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:5;pointer-events:none';
  document.body.appendChild(linesCv);
  linesCtx = linesCv.getContext('2d');
  const n = LOW ? 30 : 70;
  linesGeom = [];
  for (let i=0;i<n;i++){
    linesGeom.push({
      t: (i/n) + (Math.random()-.5)/n,  // 外周上の位置0〜1。等間隔に寄せつつ不均一に
      w: 1.5 + Math.random()*5,         // 縁側の太さ[px]（内側の先端は0＝細い三角形）
      len: .45 + Math.random()*.55,     // 食い込みの深さの個体差。1を超えないので上限を破らない
    });
  }
  sizeSpeedLines();
}
/* 外周パラメータ t(0〜1) → 画面枠上の座標。左上から時計回り */
function edgePoint(t){
  const W = innerWidth, H = innerHeight;
  let s = (t - Math.floor(t)) * (W + H) * 2;
  if (s < W)       return {x:s,       y:0};
  s -= W;
  if (s < H)       return {x:W,       y:s};
  s -= H;
  if (s < W)       return {x:W - s,   y:H};
  return             {x:0,            y:H - (s - W)};
}
/* devicePixelRatio を掛けて描く。等倍だと高解像度端末で線がぼやけて鋭さが出ない */
function sizeSpeedLines(){
  if (!linesCtx) return;
  const dpr = linesDpr();
  linesCv.width  = Math.round(innerWidth  * dpr);
  linesCv.height = Math.round(innerHeight * dpr);
}
function drawSpeedLines(){
  if (!linesCtx) return;
  const c = linesCtx, dpr = linesDpr();
  c.setTransform(1,0,0,1,0,0);
  c.clearRect(0,0,linesCv.width,linesCv.height);
  if (OPEN.lines <= .002) return;
  c.setTransform(dpr,0,0,dpr,0,0);
  const cx = innerWidth/2, cy = innerHeight/2;
  /* OPEN.linesR は「画面中央側に残す余白の率」。小さいほど縁から深く食い込む。
     .30→短辺の3.4%、.26→6.7%、.22→10%。個体差 len は1以下なので、
     どの線も画面短辺の10%より内側には入らない */
  const pen = Math.min(innerWidth, innerHeight)
            * Math.min(OPEN_LINES_MAX,
                       Math.max(0, (OPEN_LINES_MARGIN - OPEN.linesR) * OPEN_LINES_SCALE));
  c.globalAlpha = OPEN.lines;
  c.fillStyle = '#fff';
  linesGeom.forEach(l => {
    const p = edgePoint(l.t);
    /* 向きは画面中心へ。枠のどの辺にいても内向きになる */
    let dx = cx - p.x, dy = cy - p.y;
    const d = Math.hypot(dx, dy) || 1;
    dx /= d; dy /= d;
    const nx = -dy, ny = dx;                       // 線に直交する向き
    const hw = l.w / 2;
    const ox = p.x - dx*OPEN_LINES_OVER, oy = p.y - dy*OPEN_LINES_OVER; // 縁の外へ少し逃がす
    c.beginPath();
    c.moveTo(p.x + dx*pen*l.len, p.y + dy*pen*l.len);  // 先端＝1点（細い）
    c.lineTo(ox + nx*hw, oy + ny*hw);
    c.lineTo(ox - nx*hw, oy - ny*hw);
    c.closePath();
    c.fill();
  });
  c.globalAlpha = 1;
}
function destroySpeedLines(){
  if (!linesCv) return;
  linesCv.remove();
  linesCv = null; linesCtx = null; linesGeom = null;
}

/* =========================================================
   閃光オーバーレイ（オープニング専用）
   ---------------------------------------------------------
   両目がピカーンと光る瞬間（buildOpeningTimeline の6.0秒）に画面を赤く
   飛ばす。参考画像（img/ロボット演出/4.png）は目のドアップの瞬間、
   画面全体が真っ赤な発光に包まれる絵だったので、単色の白ではなく
   赤の放射グラデーションにしてある。
   #speedlines と同じく、必要になってから作って演出が終わったら必ず捨てる
   （CSSファイルは増やさない）。
   z-index は #speedlines(5)・#bg3d より上、#opening-skip(9600) より下。
   閃光の最中もスキップは押せるままにしておくこと。

   光過敏への配慮：閃光は演出中に1回だけ、立ち上がり0.08秒／減衰0.5秒。
   点滅させないこと（毎秒3回以上の明滅が危険域）。reduced-motion の環境では
   startOpening が false を返して演出ごと再生されないので、ここには到達しない。
   ＝色を足すときも「もう1発足す」のは禁止。回数を増やさずに見栄えを上げること。

   中心は白熱（発光の芯）、そこから赤へ落ちて外周は暗い赤茶に沈める。
   中心位置(50% 38%)は寄りきったときの顔の位置に合わせてある
   （カメラが少し見上げの構図で顔が画面のやや上寄りに来るため）。 */
let flashEl = null, flashApplied = -1;
function buildFlashOverlay(){
  if (flashEl) return;
  flashEl = document.createElement('div');
  flashEl.id = 'opening-flash';
  flashEl.setAttribute('aria-hidden', 'true');
  flashEl.style.cssText = 'position:fixed;inset:0;z-index:9400;pointer-events:none;opacity:0;'
    + 'background:radial-gradient(circle at 50% 38%,#fff 0%,#ffd9cf 16%,#ff4a2e 42%,#a01206 74%,#3a0402 100%)';
  document.body.appendChild(flashEl);
  flashApplied = 0;
}
function drawFlashOverlay(){
  if (!flashEl || flashApplied === OPEN.flash) return;
  flashApplied = OPEN.flash;
  flashEl.style.opacity = OPEN.flash;
}
function destroyFlashOverlay(){
  if (!flashEl) return;
  flashEl.remove();
  flashEl = null; flashApplied = -1;
}

/* 決めカットのロゴ（#opening-logo）。ヘッダーと同じ画像を機体の頭上に置く。
   決めの画面に出るのはこれだけ。出すのはカメラが止まりきったあと（4.65）。
   狙いは「一点から開く」動きそのものを見せることなので、カメラや機体が
   動いている最中に出さないこと（構えの途中はシルエットの高さが変わる）。
   大きさと位置（機体に重ねないための帯）は ui-fx.css 側で決めている。
   要素が無くても演出は成立するので、見つからないときは黙って何もしない。 */
const openLogoEl = document.getElementById('opening-logo');
function showOpeningLogo(){
  if (!openLogoEl) return;
  openLogoEl.classList.remove('out');
  openLogoEl.classList.add('on');
}
/* fade=true … LANDに合わせて0.45秒で消す／fade=false … 即座に片付ける。
   スキップ・中断からは必ず false で呼ぶこと（true だと本編にロゴが残る）。 */
function hideOpeningLogo(fade){
  if (!openLogoEl) return;
  if (fade) openLogoEl.classList.add('out');
  else openLogoEl.classList.remove('on', 'out');
}

/* =========================================================
   スプラッシュのシャッター（#splash-shutter・オープニング専用）
   ---------------------------------------------------------
   HTML側に静的に置いた左右2枚の扉（.ss-panel、中の絵柄は.ss-art）を
   開閉するだけ。CSS側のtransitionが実際の動きを持っているので、JSは
   クラスを付け外しするだけでよい（#opening-logo と同じ「要素が無ければ
   何もしない」設計）。
   ・openSplashShutter … 実際に左右へ引いて開く（唯一の操作。閉じた状態で
     寄っていく演出は、依頼者の参考動画robo.movに実際には無かったので撤去した）
   煙は扉が開き始める瞬間に、画面下寄りから左右へばら撒く使い捨てのdiv。
   3D側（world座標）にしないのは、扉自体が2DのHTMLオーバーレイで、
   演出中カメラが動いてもドア・煙の見え方（画面上の位置）は変えたくないため。 */
const shutterEl = document.getElementById('splash-shutter');
/* シャッターの子ではなく独立した要素（index.html参照）。表示・非表示は
   シャッター本体と無関係に動く。 */
const shutterSmokeEl = document.getElementById('splash-smoke-2d');
function openSplashShutter(){ if (shutterEl) shutterEl.classList.add('open'); }
/* 演出「開始前」の準備。閉じた状態（.open無し）・表示ありに戻すだけ。
   buildOpeningTimeline/buildCaptureTimeline の冒頭専用。 */
function prepareSplashShutter(){
  if (!shutterEl) return;
  shutterEl.classList.remove('open');
  shutterEl.style.display = '';
  if (shutterSmokeEl) shutterSmokeEl.innerHTML = '';
}
/* 演出「終了後」の後始末。resetOpeningState経由で完走・スキップ・中断
   どの経路からも必ず呼ばれる。ここは display:'' ではなく display:none に
   すること。'' だと .open を外した瞬間にCSSのtransitionが働いて扉が
   閉まるアニメーションごと再生されてしまい、終わった瞬間に扉が画面に
   戻ってきたように見える（依頼者の言う「扉が最後に出てくる」はこれ）。 */
function resetSplashShutter(){
  if (!shutterEl) return;
  shutterEl.classList.remove('open');
  shutterEl.style.display = 'none';
  if (shutterSmokeEl) shutterSmokeEl.innerHTML = '';
}
function spawnSplashSmoke(){
  if (!shutterSmokeEl || KRC.reduce) return;
  /* 依頼者の参考動画（robo.mov）で確認：煙は画面の左右端からではなく、
     開いた扉の中央寄りの隙間の左右2箇所（機体の少し外側）から、下から
     上へ・互い違いに交差するように立ちのぼり、一時的に機体全体を覆い
     隠すほど濃く育つ（左は右へ、右は左へ流れながら昇っていく＝画面上で
     Xを描く）。そのため個数・粒サイズとも従来より増やしてある。 */
  const n = LOW ? 6 : 11;
  const bands = [
    {min:20, max:36, dxMin: 14, dxMax: 34},   // 左の煙 → 右へ流れながら昇る
    {min:64, max:80, dxMin:-34, dxMax:-14},   // 右の煙 → 左へ流れながら昇る
  ];
  bands.forEach(band => {
    for (let i = 0; i < n; i++){
      const p = document.createElement('div');
      p.className = 'ss-puff';
      const size = 30 + Math.random()*26;
      const dx = band.dxMin + Math.random()*(band.dxMax - band.dxMin);
      p.style.left = (band.min + Math.random()*(band.max - band.min)) + '%';
      p.style.width = p.style.height = size + 'vmax';
      p.style.animationDelay = (Math.random()*.5) + 's';
      p.style.setProperty('--ss-dx', dx + 'vw');
      shutterSmokeEl.appendChild(p);
    }
  });
}

/* =========================================================
   両目の閃光（#eye-flare・オープニング専用）
   ---------------------------------------------------------
   参考画像（img/ロボット演出/7.png）は画面全体が飛ぶのではなく、両目の
   位置にだけ赤い光点＋横一文字のフレアが乗る絵だったので、3Dの目の
   ワールド座標を毎フレーム画面座標へ投影し、この2Dの要素をそこへ動かす。
   右目(robot.eyeGlow)は常設、左目(openEyeL)は演出専用（buildEyeFlashL参照）。
   要素が無ければ何もしない設計。 */
const eyeFlareEl = document.getElementById('eye-flare');
const efR = eyeFlareEl ? eyeFlareEl.querySelector('.ef-r') : null;
const efL = eyeFlareEl ? eyeFlareEl.querySelector('.ef-l') : null;
let eyeFlareOn = false;
function showEyeFlare(){
  eyeFlareOn = true;
  [efR, efL].forEach(el => { if (el){ el.classList.remove('off'); el.classList.add('on'); } });
}
/* fade=true … .6秒かけて消す（本編の演出どおり）／false … 即座に片付ける
   （スキップ・中断から）。 */
function hideEyeFlare(fade){
  eyeFlareOn = false;
  [efR, efL].forEach(el => {
    if (!el) return;
    el.classList.remove('on');
    if (fade) el.classList.add('off');
    else { el.classList.remove('off'); el.style.opacity = 0; }
  });
}
const _efv = new THREE.Vector3();
/* 3Dのライトのワールド座標をスクリーン座標(px)へ投影してelを動かす。
   カメラの後ろに回った（_efv.z>1）ときはフレアごと隠す。 */
function projectEyeFlare(light, el){
  if (!light || !el) return;
  light.getWorldPosition(_efv);
  _efv.project(camera);
  if (_efv.z > 1){ el.style.opacity = 0; return; }
  const x = (_efv.x * .5 + .5) * innerWidth;
  const y = (1 - (_efv.y * .5 + .5)) * innerHeight;
  el.style.transform = `translate(${x}px,${y}px)`;
}
function updateEyeFlare(){
  if (!eyeFlareOn) return;
  /* この関数は camera.position/lookAt を今フレーム分に更新した直後に呼ぶが、
     matrixWorldInverse は通常render()の中でしか更新されない＝1フレーム前の
     値のまま投影してしまう。ここだけは明示的に更新して今の位置に合わせる。 */
  camera.updateMatrixWorld();
  projectEyeFlare(robot.eyeGlow, efR);
  projectEyeFlare(openEyeL && openEyeL.light, efL);
}

/* =========================================================
   左目（オープニング専用に生成・以後は常設）
   ---------------------------------------------------------
   常設の右目（robot.eyeGlow、GLB読み込み時に生成）は普段どおり光ったまま
   にしておき、決めの瞬間に「両目」に見せるための左目をここで作る。
   依頼：「変な位置に赤目がある」の原因は、右目の位置(0.098,-0.156,0.589)
   （実測でとった、メッシュ表面の1点）のX符号をただ反転しただけの推定値
   に、光る球（bulb）を置いていたこと。モデルが厳密に左右対称でないと
   面から浮いた/めり込んだ位置に球が来て、宙に浮く赤い玉に見えてしまう。
   見た目のマーカーになる球を無くし、光源（PointLight）だけにした。
   多少ずれていても「その側がぼんやり赤く照らされる」だけで済み、
   球ほど位置ズレが目立たない。
   依頼：「作る情熱を。に繋がったときも両目を光らせて」→ 以前は演出後に
   0へ戻して消していたが、フラッシュ後は右目と同じ明るさ(EYE_BASE)まで
   上げたまま常設にする（destroyEyeFlashLはもう呼ばない。関数自体は
   保険として残してある）。
   robot.head が無い（GLB未読込）ときは何も作らない＝呼び出し側は
   openEyeL の null チェックを必ず入れること。 */
let openEyeL = null;
/* 演出終了時に右目を戻す先の明るさ。buildOpeningTimeline が開始時に
   robot.eyeGlow.intensity の現在値へ更新する（3.6はGLB未読込時の保険）。 */
let EYE_BASE = 3.6;
function buildEyeFlashL(){
  if (openEyeL || !robot.head) return;
  const light = new THREE.PointLight(0xff1a1a, 0, 0.4, 1.5);   // distance/decayは右目と揃える
  light.position.set(-0.098, -0.24, 0.64);   // 右目のX符号を反転しただけの対称位置（推定・左右対称なリグ前提）
  robot.head.add(light);
  openEyeL = {light};
}
/* 保険用（今の設計では通常呼ばれない）。左目ごと完全に無かったことにする。 */
function destroyEyeFlashL(){
  if (!openEyeL) return;
  if (robot.head) robot.head.remove(openEyeL.light);
  openEyeL = null;
}

/* 接地1回ぶんの演出。カメラ揺れ・粉塵・霧の飛散リングの3つを同時に出す。
   左右の足を交互に使う。
   big=見せ場の接地（歩行の最後の一歩4.20と、キックの着地5.00）。粉塵の粒数と
   飛散速度・リング半径をまとめて上げる。この2回は画面に映っている時間が
   長いので、通常の一歩と同じ量だと接地したことが伝わらない。 */
let openFoot = 0;
function footfall(k, big){
  OPEN.shake = Math.max(OPEN.shake, k);
  openFoot ^= 1;
  const b = bonePos(openFoot ? 'mixamorig:LeftFoot' : 'mixamorig:RightFoot');
  const p = (b ? b.clone() : (robot.root ? robot.root.position.clone() : browseCenter.clone()));
  p.y = 0.03;                       // 足首ボーンではなく床面から立ち上げる
  /* 粉塵：横に広がってゆっくり沈む（重力1.2）。粒は大きめ・寿命は長め。
     粒数はスマホでは spawnSparks 側が半分に落とす。 */
  spawnSparks(p, DUST_COLOR, big ? 28 : 14, big ? 2.6 : 1.6, .16, .9 + Math.random()*.3, 1.2);
  spawnMistRing(p, big ? 3.6 : 2.0);
}

/* 露出・フォグは updateDim に合流させる（OPEN.exposure / OPEN.fogK）。
   ここで扱うのは光とブルームだけ。 */
function applyOpenLook(){
  keyLight.intensity = KEY_BASE * OPEN.key;
  rimLight.intensity = OPEN.rim;
  /* 逆光は機体の真後ろ・低い位置（正面ベクトルの逆へ6m、高さ1.2m）から差す */
  const b = robot.root ? robot.root.position : browseCenter;
  /* keyLight の位置。既定はワールド固定(3,6,5)。OPEN.keyFront を上げるぶんだけ
     機体の正面前方6m・高さ5.5mへ寄せて、正面から見せるカットで顔が潰れないようにする。
     位置まで触るので resetOpeningState で必ず KEY_POS へ戻すこと。 */
  if (OPEN.keyFront > 0){
    _okey.copy(b).addScaledVector(_ofwd, 6).setY(5.5);
    keyLight.position.lerpVectors(KEY_POS, _okey, OPEN.keyFront);
  } else {
    keyLight.position.copy(KEY_POS);
  }
  rimTarget.position.set(b.x, 1.1, b.z);
  rimLight.position.copy(b).addScaledVector(_ofwd, -6);
  rimLight.position.y = 1.2;
  rimTarget.updateMatrixWorld();
  if (bloomPass){
    bloomPass.strength  = BLOOM_BASE.strength + OPEN.bloom;
    bloomPass.threshold = BLOOM_BASE.threshold - .30 * Math.min(1, OPEN.bloom / OPEN_BLOOM_ADD);
  }
}

let openPrevWalk = OPEN_WALK_FROM;   // 前フレームの位置（歩行速度の算出に使う）
let openPhase = 0;                   // Walkクリップの接地位相（0→1で1回接地）

function updateOpening(dt){
  openBasis();
  applyOpenLook();
  drawFlashOverlay();

  /* GLB待ち：機体がまだ居ないので倉庫の中だけをゆっくり流す。
     この区間も OPEN.exposure が効いた暗さのままにして、本編との落差を作る */
  if (OPEN.waiting){
    OPEN.drift += dt * 0.12;
    const a = OPEN.drift;
    camera.position.set(Math.cos(a)*7.5, 1.5 + Math.sin(a*1.7)*0.25, Math.sin(a)*7.5);
    camera.lookAt(Math.cos(a+2.2)*2.5, 1.15, Math.sin(a+2.2)*2.5);
    camera.fov = 52; camera.updateProjectionMatrix();
    return;
  }

  /* 機体を歩かせる。歩行クリップ(Walk)は足踏みだけなので、前進はここで与える。
     進む向きは必ず見た目の正面ベクトル。ワールド軸で決め打ちにすると横歩きになる。 */
  if (robot.root){
    robot.root.rotation.y = pilot.yaw + FACE_OFFSET;
    /* 高さは接地(groundY)＋OPEN.hop。hop はクリップに root motion が無いぶんを
       こちらで足す「実際に浮いている量」で、跳躍と着地はこの値で作る。 */
    robot.root.position.copy(browseCenter)
      .addScaledVector(_ofwd, OPEN.walk)
      .setY(robot.groundY + OPEN.hop);
  }
  updateMist(dt);

  /* 足の滑りを抑える：クリップの再生速度を実際の移動速度に比例させる。
     これで減速すると歩調も自動で落ちる（上限1.2m/s＝timeScale 1.02）。 */
  const speed = Math.abs(OPEN.walk - openPrevWalk) / Math.max(dt, 1e-4);
  openPrevWalk = OPEN.walk;
  const wa = robot.actions.Walk;
  if (wa){
    wa.timeScale = Math.min(OPEN_SPEED_MAX, speed) / OPEN_SPEED_BASE;
    /* 接地検出：クリップ時刻 0.00 / 0.50 が接地なので、0.5秒周期の位相が
       前フレームより小さくなった瞬間＝着地。 */
    const ph = (wa.time % OPEN_STEP_SEC) / OPEN_STEP_SEC;
    if (OPEN.step > 0 && ph < openPhase) footfall(OPEN.step);
    openPhase = ph;
  }

  const c = CUTS[OPEN.shot];
  /* ボーンが引けなくてもカメラだけは必ず置く。ここで return すると
     待機ドリフトの位置に据え置かれ、「定点カメラのまま演出だけ進む」
     という一番わかりにくい壊れ方になる（findBone のコメント参照）。 */
  let bp = bonePos(c.bone);
  if (!bp){
    if (!openBoneWarned){ openBoneWarned = true; console.warn('[KRC] ボーンが見つかりません: ' + c.bone); }
    bp = _ob.copy(robot.root ? robot.root.position : browseCenter);
    bp.y += CUT_BONE_Y[c.bone] || 1.38;      // 実測値で代用して画角を保つ
  }
  /* 注視点・カメラ位置とも [右, 上, 前] を機体の向きに合わせて展開する。
     水平成分は OPEN.orbit ぶん機体の周りに回してから使う（＝回り込み）。 */
  const co = Math.cos(OPEN.orbit), so = Math.sin(OPEN.orbit);
  const lr = c.look[0]*co - c.look[2]*so, lf = c.look[0]*so + c.look[2]*co;
  _ol.copy(bp).addScaledVector(_oright, lr).addScaledVector(_ofwd, lf);
  /* 注視点だけを持ち上げる（OPEN.aim）。カメラ位置は動かさないので、
     被写体が画面の中で下へ寄る＝決めの構図づくり。CUTS の look[1] とは別に
     持たせてあるのは、カット定義を触らずにカットの途中で動かしたいため。 */
  _ol.y = bp.y + c.look[1] + OPEN.aim;
  /* dolly は「被写体との水平距離」だけを倍する。高さまで倍すると、
     寄り引きのたびにカメラが上下し、大きい dolly では床下へ潜る。 */
  const d = OPEN.dolly;
  const pr = (c.pos[0]*co - c.pos[2]*so) * d, pf = (c.pos[0]*so + c.pos[2]*co) * d;
  _ocp.copy(c.track ? bp : browseCenter)
    .addScaledVector(_oright, pr)
    .addScaledVector(_ofwd,   pf);
  _ocp.y = (c.track ? bp.y : 0) + c.pos[1] + OPEN.rise;

  let fov = OPEN.fov;
  /* LAND：CUTS（カット）の仕組みではなく、browseモードが使うのと同じ計算へ補間する。
     こうしないと終了の瞬間にカメラが飛ぶ（座標のハードコードは禁止）。

     RELEASEの正面ショット（≒-98°）とブラウズのカメラ方位（PC:-68°）はどちらも
     機体の正面側だが、縦長画面では -115° 側へ寄るため方位差が開く。直線で補間すると
     機体の脇を突っ切ってしまうので、browseCenter を中心にした極座標（方位角・半径・高さ）
     で分けて補間し、最短回りの円弧で回り込ませる。 */
  if (OPEN.land > 0){
    const bc = browseCamParams();
    const k = OPEN.land;
    const ax = _ocp.x - browseCenter.x, az = _ocp.z - browseCenter.z;
    const a0 = Math.atan2(ax, az), r0 = Math.hypot(ax, az);
    const da = (bc.angle - a0 + Math.PI*3) % (Math.PI*2) - Math.PI;   // -π〜π の最短回り
    const a = a0 + da*k, r = r0 + (bc.dist - r0)*k;
    _ocp.set(
      browseCenter.x + Math.sin(a)*r,
      _ocp.y + (bc.camY - _ocp.y)*k,
      browseCenter.z + Math.cos(a)*r
    );
    _obl.set(browseCenter.x, bc.lookY, browseCenter.z);
    _ol.lerp(_obl, k);
    fov += (bc.fov - fov) * k;
  }

  camera.position.copy(_ocp);
  camera.lookAt(_ol);
  /* ブラウズは機体を画面右寄りに置くため lookAt のあと横へずらす。
     LANDでは同じぶんを徐々に足しておかないと引き渡しで横に飛ぶ。
     ずらした量は browse と同じ camShift に控える。これを引き継がないと、
     browse の初回フレームがずらし済みの位置から補間を始めてしまい、
     切り替わったあと3秒ほどかけて横へ滑る。 */
  camShift.copy(camera.position);
  if (OPEN.land > 0 && innerWidth > 900) camera.translateX(-BROWSE_CAM_SHIFT_X * OPEN.land);
  camShift.subVectors(camera.position, camShift);
  camera.fov = fov; camera.updateProjectionMatrix();

  /* 揺れは必ず lookAt のあとで足す（前に足すと lookAt に上書きされて消える）。

     回転だけだと「カメラが首を振っている」に見えて重さが出ない。
     縦方向の平行移動（position.y）を必ず一緒に足すこと。これが接地の衝撃が
     床から伝わってくる感じの正体で、ハンディカメラが叩かれた動きになる。
     位置は lookAt のあとに足すので画角の向きは変わらない＝フレームだけが跳ねる。
     周波数を回転(46/37)とずらした61にしてあるのは、同じ波形で動くと
     単純な上下運動に見えてしまうため。
     SHAKE_POS は rad→m の換算係数。最大の接地＝キックの着地(shake=.062)で
     6.2cm跳ね、回転は約3.6°振れる。減衰が速い(SHAKE_DECAY=13)ので0.16秒後には
     1/8まで落ちる。着地を見せる区間(5.00–5.16)はこの減衰が効いている最中。 */
  if (OPEN.shake > 1e-5){
    const t = clock.elapsedTime;
    camera.rotation.x += Math.sin(t*46) * OPEN.shake;
    camera.rotation.y += Math.cos(t*37) * OPEN.shake * .7;
    camera.position.y += Math.sin(t*61) * OPEN.shake * SHAKE_POS;
    OPEN.shake *= Math.exp(-dt * SHAKE_DECAY);
  }
  updateEyeFlare();
}

/* ===========================================================
   一時的な検証モード（依頼：素材撮り用）
   ------------------------------------------------------------
   「ロボットだけの素材が欲しいから、一旦シャッター消してカメラは正面
   向いてるロボットにゆっくり近づいていく感じに（近づきすぎないで）」
   →「下からやめて。正面から全体映して」で、見上げる低い角度をやめて
   全身が入るニュートラルな高さに変更（CUTS[1]='CAPTURE' 参照）。
   スマホで画面録画して編集素材にするための、飾り無しの映像が目的。
   本番のシャッター演出（下の buildOpeningTimeline 本体）は壊さず、
   このフラグで丸ごと迂回できるようにしてある。
   ★素材撮りが済んだら false に戻すこと★ true のままだと本番のシャッター
   演出が一切出ない。 */
const OPEN_CAPTURE_MODE = false;
function buildCaptureTimeline(){
  /* 検証モードでは扉そのものを使わない。resetSplashShutter は
     display:none にする（=非表示）実装なので、これ一発で足りる。 */
  resetSplashShutter();
  hideEyeFlare(false);
  /* 明るさは寄せずブラウズ相当のニュートラルな値のまま（演出用に暗く
     落とすと素材として使いにくいため）。CUTS[1]='CAPTURE' は track:false・
     高さ1.30m・正面(pos[0]=0)・fov40の引きの画（全高2.2mの機体が画面縦の
     66%に収まる、旧FINALEカットと同じ考え方）。rise/aimは使わない＝
     見上げの角度を作らない。 */
  Object.assign(OPEN, {
    shot:1, dolly:1, fov:CUTS[1].fov, walk:0, hop:0, step:0, shake:0, aim:0, orbit:0, rise:0,
    exposure:1, fogK:1, rim:0, key:1, bloom:0, land:0, lines:0, mist:0, flash:0, keyFront:0,
  });
  if (robot.mixer) robot.mixer.timeScale = 1;
  play('Idle', .2);
  const tl = gsap.timeline({onComplete: finishOpening});
  /* dolly は 1(4.60m)→.75(3.45m)までしか詰めない＝全身が入ったまま
     「近づきすぎない」。9秒かけてゆっくり。 */
  tl.to(OPEN, {dolly:.75, duration:9, ease:'power1.inOut'}, 0);
  OPEN.tl = tl;
}

/* シャッター演出本体（全長6.6秒）。
   依頼：「ドア開いたらカメラが進むんじゃなくて最初から少しずつ進んで
   いい」→ 扉が開ききる(2.8秒)までカメラを完全に静止させていたのをやめ、
   寄り続ける1本の連続したdollyに作り直した（扉の開閉(1.3〜2.8秒)は
   その途中で並行して起きる）。ただし「いきなり動き出すのは急すぎる」
   とのことで、最初の1.0秒だけは静止させ、1.0秒から寄り始める。
   依頼：「目が光ってからすぐ作る情熱を。に移動するのが好きじゃない。
   1秒くらい止まってから移動して」→ 閃光のあとに新しく1秒の静止区間を
   追加した。その分どこかを削らないと際限なく伸びるので、上記の
   「最初から寄る」変更で浮いた時間を充てている。
   機体が揃ってから組む（ボーンが無いと画角を決められない）。
   0.0–1.0  カメラ完全静止（間・開始直後の「いきなり動く」感を消す）
   1.0–4.2  カメラは1本の連続したdollyで寄り続ける（壁の引き→顔のドアップまで）
   1.3      扉が開き始める（1.5秒かけて）
   1.3–2.8  ドア手前の明るさ（依頼の参考画像くらい）まで持ち上げる
   2.8–4.2  ドアの先（倉庫の奥）だけ暗くなるようフォグを一気に強める
   4.2–4.6  カメラ完全静止（間・閃光の前）
   4.6      両目が閃光（右目は常設、左目は演出専用に一瞬だけ足す）
   4.6–5.6  閃光後も1秒間そのまま静止（間・依頼で追加）
   5.6–6.6  ブラウズのカメラ値（browseCamParams）へ着地。6.6でfinishOpening */
function buildOpeningTimeline(){
  OPEN.waiting = false;
  if (OPEN_CAPTURE_MODE){ buildCaptureTimeline(); return; }
  /* 扉は2DのHTMLオーバーレイ（#splash-shutter）から3Dの壁（splashWallGroup）
     へ置き換えた（依頼）。2D側は完全に隠しておく。 */
  resetSplashShutter();
  showSplashWall();
  showSplashSmokeFloor();
  hideEyeFlare(false);
  buildFlashOverlay();
  buildEyeFlashL();
  /* 右目は常設ライトなので、いま実際に付いている明るさをそのまま「戻す先」
     にする。3.6決め打ちにすると、GLB側の初期値（作成時の第2引数）を
     変えたときにここだけ古い値のまま取り残される。
     依頼：「最初光ってない。近づいて7.pngあたりの位置まで来たら両目を
     光らせて」。EYE_BASEを控えたあと、右目もここで一旦0にして消しておく
     （ブラウズ中は常時点灯の演出だが、このシャッター演出中は6.6秒の
     閃光まで完全に消灯させる）。スキップ・中断時は resetOpeningState が
     必ずEYE_BASEへ戻すので消えたままにはならない。 */
  EYE_BASE = robot.eyeGlow ? robot.eyeGlow.intensity : 3.6;
  if (robot.eyeGlow) robot.eyeGlow.intensity = 0;
  /* 依頼：「ロボットもっと青黒くしてみて。少しだけ」。機体側の色（GLBの
     マテリアル）は変えず、keyLightの色をわずかに寒色へ寄せるだけにして
     ある（ブラウズ他モードには影響させたくないため）。resetOpeningState
     で必ず白へ戻すこと。 */
  keyLight.color.setHex(0xb9c8ff);

  /* 機体は歩かせない（walk/hop 常に0）。壁の向こうに最初から立っている
     だけなので、位置はブラウズと同じ browseCenter に据え置く。
     dolly は「壁からさらに10m」に相当する値からスタートする
     （依頼：カメラから10m先に壁）。CUTS[0]の基準距離2.8mに対して、
     カメラ〜機体の距離を SPLASH_WALL_Z(壁の位置) + 10 にしたいので
     dolly = (SPLASH_WALL_Z+10)/2.8 ≈ 4.29。 */
  Object.assign(OPEN, {
    shot:0, dolly:(SPLASH_WALL_Z+10)/CUTS[0].pos[2], fov:CUTS[0].fov,
    walk:0, hop:0, step:0, shake:0, aim:0, orbit:0, rise:.4,
    exposure:.42, fogK:1.55, rim:.7, key:.22, bloom:0, land:0,
    lines:0, linesR:.30, mist:0, flash:0, keyFront:0,
  });
  if (robot.mixer) robot.mixer.timeScale = 1;
  play('Idle', .2);

  const tl = gsap.timeline({onComplete: finishOpening});

  /* --- 0.0–1.0s：静止（間） --------------------------------------
     依頼：「最初からカメラが動いてるけど1秒だけ止まってからスタートして
     ほしい」。0秒からいきなり動き出すのは急すぎるとのことなので、
     1秒だけ何もしない間を置く。 */

  /* --- 1.0–4.2s（3.2s）：寄りを1本に連続させる ---------------------
     依頼：「ドア開いたらカメラが進むんじゃなくて最初から少しずつ進んで
     いい」。壁の引き(dolly≈4.29)から顔のドアップまで、途中で止めずに
     1本のtweenで寄り続ける（開始を0→1.0にずらしたぶん、終わりの4.2は
     変えずに尺を4.2s→3.2sへ詰めて帳尻を合わせてある）。
     CUTS[0](REVEAL) は track:true・bone:Head。dolly を絞ると水平距離が
     比例して縮む。
     依頼：「ロボットに寄って止まるとき、カメラが上目線になっていて
     もったいない。もう少し近づけて、並行目線にしてほしい」→ dollyを
     1.0→0.85（もう一段だけ寄せる）、riseを1.0→1.3（pos[1]の-1.3を
     ちょうど打ち消す＝頭部ボーンと同じ高さ）にした。
     その後「カメラが上に行きすぎて頭しか映らない、もう少し下げて」との
     指摘を受けriseを1.1へ下げたが、「高さを下げるというより視点を
     下げてほしい」と訂正が入った＝カメラの位置(高さ)ではなく、
     見ている先（注視点）を下げたい、ということなのでriseは1.3へ戻し、
     代わりにOPEN.aimを負の値にして注視点だけを頭部ボーンより下（胸の
     あたり）へ下げた。aimはカメラ位置・画角は変えずに向きだけ上下する
     ためのチャンネル（FINALEカットで機体を画面下へ寄せるのに使っていた
     ものと同じ仕組み。あちらは+方向、今回は見せたい先が下なので-方向）。
     fovは42→30まで絞る（望遠になりすぎない範囲で寄って見せる。24まで
     絞ると「近すぎ」の原因になったため戻した経緯あり）。 */
  tl.to(OPEN, {
    dolly:.85, rise:1.3, fov:30, aim:-.35,
    duration:3.2, ease:'power1.inOut',
  }, 1.0);

  /* --- 1.3s：扉を1.5秒かけて開く -------------------------------
     壁自体は残したまま（穴の向こうに倉庫が見える構図はそのまま活かす）、
     扉の板だけを左右へスライドさせる。上のカメラ移動とは独立して
     並行に進む。
     依頼：「煙はシャッターの時じゃなくて倉庫の床全体に広がってる感じが
     いい」→ 扉のタイミングに合わせて2D画面上に煙を吹く演出
     （spawnSplashSmoke）はやめ、buildSplashSmokeFloor()（3D・床全体に
     敷く煙）の方だけを使う。呼び出しは削除したが関数自体は残してある
     （また使うかもしれないため）。 */
  tl.add(openSplashDoor(1.5), 1.3);
  /* 1.3–2.8：扉が開ききるまでの間、ドア手前の明るさを持ち上げる。
     依頼：「明るさ.png入れてある。このくらい明るくしていいよ」→ この
     手前側（扉のところまで）はその参考画像くらいの明るさまで上げてよい。 */
  tl.to(OPEN, {exposure:.58, fogK:1.15, rim:1.2, key:.42, keyFront:.3, duration:1.5, ease:'none'}, 1.3);

  /* --- 2.8–4.2s（1.4s）：扉の先（倉庫の奥）だけ暗くする -------------
     依頼：「ドア開けた先の倉庫だけめっちゃ暗くしてほしい。ドア手前は
     そのままでいい」→「もう少し」（さらに暗く）。露出そのものを上げ
     続けるのはやめ、fogK（距離フォグの濃さ）を1.15→4.5まで上げた。
     フォグはカメラからの距離で効くので、数m先の機体はまだ見えるが、
     その先の壁やコンテナは暗闇に沈む＝「扉の先だけ暗い」がカメラが
     動いても破綻しにくい（露出を下げると機体自体まで暗くなって
     しまうため）。exposure/keyも一段絞った。keyFrontは1のまま維持
     して機体の顔だけは正面からの光で見えるようにし、rim（背景側の
     逆光）は逆に落として暗闇に馴染ませる。 */
  tl.to(OPEN, {
    exposure:.26, key:.24, keyFront:1, rim:.4, bloom:.16, fogK:4.5,
    duration:1.4, ease:'power1.inOut',
  }, 2.8);

  /* --- 4.2–4.6s：完全静止（間） ---------------------------------
     依頼：「赤目も止まってから現れるように」。カメラが寄りきった瞬間に
     即座に光らせていたのをやめ、0.4秒何もしない静止区間を挟んでから
     次の閃光へ入る。ここに tween は一切置かないこと（置くと静止が
     緩んで「寄り終わった感」が消える）。 */

  /* --- 4.6s：両目がピカーン ------------------------------------
     #opening-flash の全画面フラッシュは、あくまで光源の存在感を
     底上げする程度の「わずかな滲み」に留める。
     右目（常設）と左目（buildEyeFlashLで作った演出専用ライト。球は
     持たない＝位置が多少ズレても浮いた玉に見えない）を同時に強く
     光らせる。閃光そのものは1回だけ・立ち上がり0.08秒／減衰0.6秒
     （光過敏への配慮。点滅はさせない）。
     依頼：「作る情熱を。に繋がったときも両目を光らせて」→ フラッシュの
     あと右目と同じ EYE_BASE まで持ち上げたまま、この先ずっと点灯させて
     おく（0へは戻さない。着地後＝ブラウズに入ってからも両目点灯のまま）。 */
  /* bloom は下の「着地」区間でも exposure 等と一緒に0へ戻すが、同じ
     プロパティを重なる時間で2本走らせると、後から足したtweenに毎フレーム
     上書きされて閃光そのものが埋もれてしまう（実際に組んで確認した）。
     そのため bloom だけはここで .68秒かけて0まで下ろし切り、着地側の
     tween からは外してある（時間を重ねないのがコツ）。 */
  tl.call(() => { OPEN.shake = .014; }, null, 4.6)
    .to(OPEN, {flash:.16, bloom:.46, duration:.08, ease:'power2.in'}, 4.6)
    .to(OPEN, {flash:0, bloom:.18, duration:.6, ease:'power2.out'}, 4.68)
    .to(OPEN, {bloom:0, duration:.32, ease:'power1.inOut'}, 5.28);
  if (robot.eyeGlow){
    tl.to(robot.eyeGlow, {intensity:28, duration:.08, ease:'power2.in'}, 4.6)
      .to(robot.eyeGlow, {intensity:EYE_BASE, duration:.7, ease:'power2.out'}, 4.68);
  }
  if (openEyeL){
    tl.to(openEyeL.light, {intensity:28, duration:.08, ease:'power2.in'}, 4.6)
      .to(openEyeL.light, {intensity:EYE_BASE, duration:.7, ease:'power2.out'}, 4.68);
  }

  /* --- 4.6–5.6s：閃光後も1秒間そのまま静止（間） --------------------
     依頼：「目が光ってからすぐ作る情熱を。に移動するのが好きじゃない。
     1秒くらい止まってから移動して」。閃光の減衰（5.28に完了）を見せ
     きったあとも、5.6まで tween を一切置かず完全に静止させる。 */

  /* --- 5.6–6.6s：ヒーローショットへ着地 --------------------------
     OPEN.land は「いま計算済みのカメラ位置・注視点・画角」を browseCamParams()
     の値へ極座標で最短回りに寄せる既存の仕組み（updateOpening 参照）。
     どのカット・どの dolly/rise から始めても破綻しないので、REVEALの
     どの状態からでもそのまま使える。 */
  tl.to(OPEN, {land:1, duration:1.0, ease:'power2.inOut'}, 5.6)
    .to(OPEN, {exposure:1, fogK:1, key:1, keyFront:0, rim:0, duration:1.0, ease:'power1.inOut'}, 5.6);

  OPEN.tl = tl;
}

/* 演出で触った状態をすべて元に戻す。
   完走・スキップ・GLB待ちのまま中断、どの経路からも必ずここを通すこと。
   OPEN.active=false にするだけでは露出とフォグしか戻らない。
   逆光・ブルーム・keyLight（強さと位置の両方）・霧板・強調線・閃光オーバーレイ・
   浮き(hop)・WalkのtimeScale・mixerのtimeScale・決めのタイトルとロゴ は個別に戻す
   必要がある（怠ると、スキップした瞬間にサイト全体が暗いままになる／画面が
   真っ白のまま操作不能になる／機体が宙に浮いたままになる／強調線と霧が本編に
   残る／機体が止まったままになる／タイトルとロゴがヒーローに重なったまま残る）。
   タイトルとロゴはフェードではなく即座に消すこと。中断からの復帰でゆっくり消えると、
   本編が出てくるのと重なって「消し忘れ」に見える。 */
function resetOpeningState(){
  OPEN.shake = 0; OPEN.land = 0; OPEN.step = 0; OPEN.lines = 0; OPEN.mist = 0; OPEN.rise = 0;
  OPEN.exposure = 1; OPEN.fogK = 1; OPEN.bloom = 0; OPEN.key = 1; OPEN.rim = 0;
  OPEN.flash = 0; OPEN.keyFront = 0; OPEN.hop = 0; OPEN.aim = 0;
  keyLight.intensity = KEY_BASE;
  keyLight.color.setHex(0xffffff);
  keyLight.position.copy(KEY_POS);
  rimLight.intensity = 0;
  mist.visible = false;
  destroySpeedLines();
  destroyFlashOverlay();
  hideOpeningLogo(false);
  resetSplashShutter();
  hideSplashWall();
  hideSplashSmokeFloor();
  hideEyeFlare(false);
  /* destroyEyeFlashL() はもう呼ばない。依頼で左目は演出後も常設で点灯
     させたままにする（「作る情熱を。に繋がったときも両目を光らせて」）。
     右目だけは念のためEYE_BASEへ戻す（スキップ等でtween途中で切られても
     常設側は必ず正しい明るさに戻る保証）。左目はスキップされた場合は
     素の0（未点灯）のままで構わない＝スキップは演出の途中経過なので、
     まだ光っていない状態で終わるのは自然。 */
  if (robot.eyeGlow) robot.eyeGlow.intensity = EYE_BASE;
  if (bloomPass){
    bloomPass.strength  = BLOOM_BASE.strength;
    bloomPass.threshold = BLOOM_BASE.threshold;
  }
  if (robot.actions.Walk) robot.actions.Walk.timeScale = 1;
  if (robot.mixer) robot.mixer.timeScale = 1;
}

function finishOpening(){
  if (!OPEN.active) return;
  OPEN.active = false;
  OPEN.waiting = false;
  if (OPEN.tl){ OPEN.tl.kill(); OPEN.tl = null; }
  resetOpeningState();
  mode = 'browse';
  if (robot.root){
    robot.root.position.set(browseCenter.x, robot.groundY, browseCenter.z);
    /* フェードなしで即Idleの1コマ目に合わせてから、browse中はmixerの更新自体を
       止める（animate()内）。フェードで合わせると「止まっている」つもりが
       止まる直前の数フレームだけ揺れて見えるため、最初から動かさない。 */
    play('Idle', 0);
    if (robot.mixer) robot.mixer.update(0);
  }
  act.name = 'Idle'; act.timer = 1.4;      // 自律行動をここから始めさせる
  KRC.onOpeningEnd && KRC.onOpeningEnd();
}

/* ---------------------------------------------------------
   1日1回、その日の初回訪問時だけ再生する
   ---------------------------------------------------------
   localStorage が使えない環境（プライベートブラウジング等）では例外を
   握りつぶし、「再生する」側に倒す。演出が出るほうが害が小さい。 */
const OPENING_DAY_KEY = 'krc.openingDay';
function openingToday(){
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth()+1}-${d.getDate()}`;
}
function openingPlayedToday(){
  try{ return localStorage.getItem(OPENING_DAY_KEY) === openingToday(); }
  catch{ return false; }
}
function markOpeningPlayed(){
  try{ localStorage.setItem(OPENING_DAY_KEY, openingToday()); }catch{}
}

/* UI側から呼ぶ。再生できたら true、できなければ false（UIはそのまま本編へ）。
   reduced-motion の抑止は当日判定より優先する。 */
KRC.startOpening = () => {
  if (!gsap || KRC.reduce || OPEN.active) return false;
  /* KRC.openingAlways は制作中だけ立てる一時フラグ（main.js 側で管理）。
     立っている間は当日判定を素通しし、再生済みの記録も残さない
     （記録すると、フラグを false に戻した日に演出が出なくなる）。 */
  if (!KRC.openingAlways){
    if (openingPlayedToday()) return false;
    markOpeningPlayed();
  }
  mode = 'opening';
  OPEN.active = true;
  OPEN.waiting = !robot.ready;
  OPEN.drift = 0;
  /* 待っている間も暗いままにする（本編との明るさの落差を作る）。
     霧と強調線はカット割りが始まってから出す。 */
  OPEN.exposure = .28; OPEN.fogK = 1.9; OPEN.key = .10; OPEN.rim = 0;
  OPEN.shake = 0; OPEN.land = 0; OPEN.step = 0; OPEN.bloom = 0;
  OPEN.lines = 0; OPEN.linesR = .30; OPEN.mist = 0; OPEN.rise = 0;
  OPEN.flash = 0; OPEN.keyFront = 0; OPEN.hop = 0; OPEN.aim = 0;
  if (robot.ready) buildOpeningTimeline();
  return true;
};
KRC.skipOpening = () => finishOpening();

const camPos = new THREE.Vector3(0, 1.7, 6.2);
const camLook = new THREE.Vector3(0, 1.1, 0);
/* ブラウズの「画面右寄せ」で足した横ずらしの量。
   これを覚えておいて次のフレームの頭で引き戻さないと、ずらした位置が
   そのまま次の補間の出発点になって毎フレーム積み上がる。
   補間が22%しか戻さないので、収束先は狙いの1.6mではなく1.6/0.22≒7.3m
   相当まで振れ、機体の斜め横・距離3.8mへ回り込んでしまう（実測値）。 */
const camShift = new THREE.Vector3();
const vA = new THREE.Vector3(), vB = new THREE.Vector3(), qA = new THREE.Quaternion();
const UP = new THREE.Vector3(0,1,0), RIGHT = new THREE.Vector3(1,0,0);

function headPos(){
  return robot.head ? robot.head.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3(0, 1.95, 0);
}

/* 見回しの幅。ページを読んでいる間はこれを絞って振る。
   （PCの見回しは下の EDGE_* 方式に変わったので、いまは腕の揺れの
     正規化にだけ使う基準値） */
const LOOK_YAW = 1.15, LOOK_PITCH = 4.2;

/* ---------------------------------------------------------
   見回しの状態
   ---------------------------------------------------------
   もともとは「照準の画面座標(KRC.pointer)」ひとつで視界の向きも照準も
   兼ねていた。スマホでは照準を画面中央に固定したいが、それをそのまま
   やると視界まで正面に固定されてしまうため、ここで両者を分ける。

   - view          : 正面(pilot.yaw)からの相対的な見回し量。カメラだけが使う
   - KRC.aim       : 実際に狙っている画面座標。レイキャストはこちらを使う
                     （PC＝カーソル位置／スマホ＝画面中央）

   PCはカーソル位置から毎フレーム算出するので挙動は従来どおり。
   タッチ端末はスティック入力を積算するので、指を離しても向きが残る。
   --------------------------------------------------------- */
const view = {yaw:0, pitchU:0};
const VIEW_YAW_LIMIT   = Math.PI*2/3;   // 正面から左右120°で止める（背後は見せない）
const VIEW_PITCH_LIMIT = 3.2;           // 注視点の上下オフセット（距離9での世界単位）
/* ---------------------------------------------------------
   PCの見回し（カーソル端寄せ）
   ---------------------------------------------------------
   以前はカーソル位置をそのまま角度にしていた（view.yaw = -mx*LOOK_YAW）。
   これだとカーソルを動かすたびに視界が同じだけ回るので、狙った的が
   カーソルから逃げ続け、「照準がカーソルに付いてこない」状態になる。

   いまは画面の中央 EDGE_DEAD ぶんを不感帯にして、その中では視界を
   まったく動かさない＝カーソルが指した先がそのまま狙う先になる。
   端に寄せている間だけ、その方向へ首を振る（画角の外にあるゲートへ
   届かせるため）。スティックと同じ「速さを積算する」方式なので、
   カーソルを中央へ戻しても向きはその場に残る。
   --------------------------------------------------------- */
const EDGE_DEAD = .72;                  // -1〜1に正規化したカーソル位置。これ以下は完全固定
const EDGE_YAW_SPEED   = 1.5;           // 画面のいちばん端での回転速度[rad/秒]
const EDGE_PITCH_SPEED = 2.8;
const clamp = (v,a,b) => v < a ? a : v > b ? b : v;
/* -1〜1 の位置を「不感帯の外へどれだけ出たか」0〜1（符号つき）に直す */
function edgePan(v){
  const a = Math.abs(v);
  return a <= EDGE_DEAD ? 0 : Math.sign(v) * Math.min(1, (a - EDGE_DEAD) / (1 - EDGE_DEAD));
}
function resetView(){
  view.yaw = 0; view.pitchU = 0;
  /* 降機の瞬間に動かしていたぶんが残っていると、次の搭乗の1フレーム目で飛ぶ */
  KRC.lookNudge.yaw = KRC.lookNudge.pitchU = 0;
}

/* 機体の現在位置と正面ベクトル（降機後もその場に残るので毎回参照する） */
function basePos(){ return robot.root ? robot.root.position.clone() : new THREE.Vector3(); }
function fwdVec(){ return new THREE.Vector3(Math.sin(pilot.yaw+FACE_OFFSET), 0, Math.cos(pilot.yaw+FACE_OFFSET)); }

function updateCamera(dt){
  /* オープニングはカット割りをはっきり見せたいので、下の追従補間を通さず
     カメラを直接置く。ここで抜けること。 */
  if (mode === 'opening'){ updateOpening(dt); return; }

  /* 前フレームで足した横ずらしを戻し、素の追従位置に復元してから補間する */
  camera.position.sub(camShift);
  camShift.set(0,0,0);

  const mx = (KRC.pointer.x/innerWidth  - .5);
  const my = (KRC.pointer.y/innerHeight - .5);
  const base = basePos(), fwd = fwdVec();
  let targetFov = 48;

  if (mode === 'browse'){
    /* 搭乗前はカーソルでカメラを動かさない（普通のWebページと同じ）。
       ロボットの位置自体を固定したので、カメラも位置・向きとも完全固定でよい。
       オープニングの全身ショットから、頭〜肩のドアップへ寄せてある
       （browseCamParamsのdist/fov/lookY/camYを参照）。 */
    const bc = browseCamParams();
    camPos.set(
      browseCenter.x + Math.sin(bc.angle)*bc.dist,
      bc.camY,
      browseCenter.z + Math.cos(bc.angle)*bc.dist
    );
    camLook.set(browseCenter.x, bc.lookY, browseCenter.z);
    targetFov = bc.fov;

  } else if (mode === 'boarding'){
    /* ---- 胸部ハッチから乗り込む4秒のカット ----
         0.0-0.8  機体の正面へ回り込む
         0.8-2.0  ハッチが観音開き、胸元へ寄る（画角も絞る）
         2.0-2.6  ハッチの中へ突入。ここだけUI側が暗転をかぶせる
         2.6-4.0  起動。機体外観を消し、自機の腕を出す
       秒数を変えるときは main.js の board() の暗転タイミングも直すこと。
       経過秒は実時間（boardStartMs、宣言部のコメント参照）。 */
    seqT = (performance.now() - boardStartMs) / 1000;
    const bc = browseCamParams();
    const chest = chestPos();
    const front = base.clone().addScaledVector(fwd, 3.6).setY(1.65);
    const near  = base.clone().addScaledVector(fwd, .95).setY(robot.chestY);

    if (seqT >= BOARD_DUR){                            // スキップ／reduced-motion
      enterCockpit();
      const hp = headPos();
      camPos.copy(hp).addScaledVector(fwd, .12).add(new THREE.Vector3(0,.05,0));
      camLook.copy(camPos).addScaledVector(fwd, 9);
      targetFov = 62;

    } else if (seqT < 0.8){
      const k = easeIO(seqT/0.8);
      camPos.lerpVectors(
        new THREE.Vector3(browseCenter.x + Math.sin(bc.angle)*bc.dist, bc.camY, browseCenter.z + Math.cos(bc.angle)*bc.dist),
        front, k);
      camLook.lerpVectors(new THREE.Vector3(browseCenter.x, bc.lookY, browseCenter.z), chest, k);
      targetFov = bc.fov;
      setHatchOpen(0);

    } else if (seqT < 2.0){
      const k = easeIO((seqT-0.8)/1.2);
      camPos.lerpVectors(front, near, k);
      camLook.copy(chest);
      targetFov = 48 + k*16;
      setHatchOpen(easeOut(Math.min(1, (seqT-0.9)/0.7)));

    } else if (seqT < 2.6){
      const k = easeIO((seqT-2.0)/0.6);
      camPos.lerpVectors(near, headPos().addScaledVector(fwd, .12), k);
      camLook.copy(chest).addScaledVector(fwd, 3);
      targetFov = 64;
      setHatchOpen(1-k);
      /* 胸の中へ入りきった瞬間に、機体外観と一緒に六角ハッチも消す。
         ハッチは胸の高さ（カメラのすぐ下・前方0.3m）に浮いたままなので、
         残しておくとUI側の暗転が明けた3.3〜4.0秒の間、視界の下端に
         六角形が映り込む（＝搭乗直後に一瞬だけ見えていた原因）。 */
      const inside = k >= .5;
      if (robot.root) robot.root.visible = !inside;
      hatch.visible = !inside;

    } else {
      if (robot.current !== robot.actions.Jump && seqT < 2.9) play('Jump', .1);
      const hp = headPos();
      camPos.copy(hp).addScaledVector(fwd, .12).add(new THREE.Vector3(0,.05,0));
      camLook.copy(camPos).addScaledVector(fwd, 9).add(new THREE.Vector3(0, .3 - my*3, 0));
      targetFov = 62;
      if (robot.root) robot.root.visible = false;
      hatch.visible = false;
      arms.visible = seqT > 3.0;
      if (seqT >= BOARD_DUR) enterCockpit();
    }

  } else if (mode === 'cockpit'){
    /* ---- 一人称：機体はその場に立ったまま、カーソルで見回すだけ ----
       前後移動もページへの接近もない。ページは画面に貼り付いたスクリーンなので、
       見回しても文字は動かず、まわりの景色だけが流れる。
       読んでいる間は振り幅を絞って、視界の端がうるさくならないようにする。 */
    if (robot.root){
      robot.root.rotation.y = pilot.yaw + FACE_OFFSET;
      robot.root.position.y = robot.groundY;
      play('Idle', .28);
    }
    /* 見回し量の決め方だけが入力装置ごとに違う。どちらも「回る速さ」を
       積算する方式なので、入力をやめてもその向きに留まり、狙いを定めてから撃てる。
       　PC   … カーソルが画面の端に寄っている間だけ、その方向へ首を振る。
       　　　　 中央の不感帯では視界が止まる＝カーソルがそのまま照準になる。
       　スマホ… スティックの倒し量／画面ドラッグの移動量。 */
    if (KRC.touch){
      /* 2026-09-17修正:「スティックの操作と照準の動きがあっていない」
         （依頼）。以前はスティックの倒し量をそのまま視界の回転速度に
         していたため、照準(KRC.aim、main.jsのaimTick)が画面内をまだ
         中央付近で動いているうちから視界も一緒に回ってしまい、上のPC版と
         同じ「狙った的が照準から逃げ続ける」不具合が起きていた（このすぐ上の
         コメント参照）。PCと同じ考え方に統一する：照準が画面中央の不感帯
         (EDGE_DEAD)を出るまでは視界を固定し、照準が画面端に寄っている間
         だけ首を振る。KRC.aimはmain.js側でスティックの倒し量に応じて
         画面内を動く「触れないカーソル」なので、cursorの代わりにこれの
         画面座標をedgePan()に渡せば、PC版と完全に同じ計算・符号になる。 */
      const nudge = KRC.lookNudge;
      const amx = KRC.aim.x/innerWidth  - .5;
      const amy = KRC.aim.y/innerHeight - .5;
      view.yaw    = clamp(view.yaw    - edgePan(amx*2)*EDGE_YAW_SPEED   * dt + nudge.yaw,    -VIEW_YAW_LIMIT,   VIEW_YAW_LIMIT);
      view.pitchU = clamp(view.pitchU - edgePan(amy*2)*EDGE_PITCH_SPEED * dt + nudge.pitchU, -VIEW_PITCH_LIMIT, VIEW_PITCH_LIMIT);
      nudge.yaw = nudge.pitchU = 0;
    } else if (!panelOn){
      /* PCは「カーソル＝照準」。中央の不感帯では視界を止めたままにして、
         カーソルが指した先をそのまま狙わせる。端に寄せている間だけ回る。
         ページを開いている間は回さない（読んでいる最中にカーソルが端へ
         行くたび、背景が流れ続けてしまうため）。 */
      view.yaw    = clamp(view.yaw    - edgePan(mx*2)*EDGE_YAW_SPEED   * dt, -VIEW_YAW_LIMIT,   VIEW_YAW_LIMIT);
      view.pitchU = clamp(view.pitchU - edgePan(my*2)*EDGE_PITCH_SPEED * dt, -VIEW_PITCH_LIMIT, VIEW_PITCH_LIMIT);
    }
    const amp = panelOn ? .26 : 1;
    const hp = headPos();
    const lookYaw = pilot.yaw + FACE_OFFSET + view.yaw*amp;
    camPos.copy(hp).addScaledVector(fwd, .12).add(new THREE.Vector3(0,.05,0));
    camLook.set(
      camPos.x + Math.sin(lookYaw)*9,
      camPos.y + (view.pitchU*amp + .35),
      camPos.z + Math.cos(lookYaw)*9
    );
    targetFov = 62;
    if (panelOn) recoil.x = recoil.y = 0;      // 読む間は反動で揺らさない

  } else if (mode === 'ejecting'){
    seqT += dt;
    const k = easeIO(Math.min(1, seqT/EJECT_DUR));
    if (seqT > EJECT_DUR*.35 && robot.root && !robot.root.visible) leaveCockpitVisuals();
    const hp = headPos();
    const out = base.clone().addScaledVector(fwd, 6.2).setY(1.78);
    camPos.lerpVectors(hp.clone().addScaledVector(fwd,.12), out, k);
    camLook.lerpVectors(hp.clone().addScaledVector(fwd,9), new THREE.Vector3(base.x, browseCamParams().lookY, base.z), k);
    targetFov = 62 - k*14;
    if (seqT >= EJECT_DUR) leaveCockpit();
  }

  camera.position.lerp(camPos, mode === 'cockpit' ? .5 : .22);
  camera.lookAt(camLook);
  /* ブラウズ中は機体を画面右寄りに置き、左のコピーと重ならないようにする。
     機体へ向けたあとにずらすので構図だけが動く（注視方向は変えない）。
     ずらした量は camShift に控え、次のフレームの頭で引き戻す。 */
  if (mode === 'browse' && innerWidth > 900){
    camShift.copy(camera.position);
    camera.translateX(-BROWSE_CAM_SHIFT_X);
    camShift.subVectors(camera.position, camShift);
  }
  camera.fov += (targetFov - camera.fov) * .12;
  camera.updateProjectionMatrix();

  // 反動＋搭乗中の微振動（ページに着いたあとは完全に静止させる）
  recoil.x *= .82; recoil.y *= .82;
  const shake = (mode === 'cockpit' || mode === 'boarding') ? Math.sin(clock.elapsedTime*11)*.0018 : 0;
  camera.rotation.x += recoil.y + shake;
  camera.rotation.y += recoil.x;
}
function leaveCockpitVisuals(){
  if (robot.root) robot.root.visible = true;
  hatch.visible = false;
  arms.visible = false;
  setGatesVisible(false);
  setDronesVisible(false);
}

/* =========================================================
   テーマカラー
   ========================================================= */
/* =========================================================
   ブラウズ中の自律行動
   位置は画面上の1点に固定したまま（歩く・走るはしない）、
   2〜3秒ごとに 待機／ガード／パンチ／キック／ジャンプ をランダムに切り替える。
   固定カメラに向かって歩いてくる、といった事故が起きない設計。
   ========================================================= */
const browseCenter = new THREE.Vector3(0, 0, 0);   // ロボットの固定位置＝ブラウズ時のカメラ注視点
/* ブラウズ中のカメラ角度・距離・画角（PC基準：-68°・5.4・48）。

   angle は camPos = center + (sin(angle), ·, cos(angle)) * dist の角度。
   ロボットは pilot.yaw=0 + FACE_OFFSET(-90°) で固定なので、
   　・見た目の正面ベクトル fwdVec() = (-1, 0, 0)  ＝ ワールド -X
   　・ロボットの右手側                = (0, 0, -1) ＝ ワールド -Z
   となる。したがって
   　angle = -90°  … ロボットの真正面（＝完全に正対）
   　angle = -90°+φ … 正面からロボットの左手側へφ回り込む（画面上ではロボットが左を向く）
   　angle = -90°-φ … 正面からロボットの右手側へφ回り込む（画面上ではロボットが右を向く）
   PCの旧値 30° はここから120°ずれた「左後ろ」で、ロボットの左半身しか映らなかった。

   PCは -68°（正面から左へ22°）。ロボットは正面を向きつつ画面のやや左を向く。
   画面が縦長（アスペクト比が小さい）になるほど水平方向の実効画角が狭くなるため、
   縦長になるほど：
   　・角度をスマホ実機で確認済みの -115° 側へ振る
   　・画角(FOV)を広げて全身を画面内に収める
   　・カメラ距離はほとんど動かさない（＝文字と近い距離感のまま、ロボットを遠ざけて逃げない）
   幅の3段階ではなく実際のアスペクト比から連続的に計算し、途中のサイズでも破綻しないようにする。 */
const BROWSE_CAM_ANGLE = (22 - 90) * Math.PI/180;          // PC：-68°（正面からロボットの左手側へ22°）
const BROWSE_CAM_ANGLE_MOBILE = (65 - 180) * Math.PI/180;  // 縦長スマホ：-115°（正面からロボットの右手側へ25°）
const BROWSE_ASPECT_WIDE = 16/9;    // このアスペクト比以上はPC基準そのまま
const BROWSE_ASPECT_TALL = 9/19.5;  // 縦長スマホの目安（これ以下は頭打ち）
/* ブラウズ中に機体を画面右寄りへ寄せる量（カメラをその場で左へ平行移動する距離）。
   updateCamera と updateOpening の LAND で同じ値を使うこと。
   ドアップ化でカメラ距離を4.2〜5.6→1.6〜2.1へ詰めたぶん、同じ1.6のままだと
   距離に対してずらし量が大きすぎて画角の外まで振れてしまうため、距離に
   比例させて縮めた（元の 1.6/4.2 の比率を維持）。 */
const BROWSE_CAM_SHIFT_X = 0.49;                // 0.6 → dist短縮ぶんに合わせて比例で縮小
function browseCamParams(){
  const aspect = innerWidth / innerHeight;
  const t = Math.min(1, Math.max(0, (BROWSE_ASPECT_WIDE - aspect) / (BROWSE_ASPECT_WIDE - BROWSE_ASPECT_TALL)));
  return {
    angle: BROWSE_CAM_ANGLE + t * (BROWSE_CAM_ANGLE_MOBILE - BROWSE_CAM_ANGLE), // -68° → -115°（途中は正対）
    /* 全身の待機ショットから、頭部〜肩まわりのドアップへ。角度補間・搭乗演出
       （boarding以降）には触れていない＝機体位置・当たり判定・搭乗の流れは
       今まで通り。「もう少しドアップに」の依頼で dist をさらに詰めた
       （fovは変えず、単純にカメラを近づけるだけの調整）。 */
    /* スマホ幅（t=1側）は「つくる情熱を。」の上にロボットを迫力よく
       大きく見せたい（依頼、TGSスマホ版.png のイメージ）。距離とfovだけ
       詰めても、lookYが頭の高さのままだとカメラは常にそこを画面中央に
       合わせる（lookAt）ため、頭より上が素通しの空きスペースになって
       「大きく迫ってくる」感じが出ていなかった（依頼：「これ出来てない」）。
       スマホ側だけlookYを胸〜肩の高さまで下げ、頭や上げた腕が画面中央より
       上・つまり画面上側いっぱいまで張り出すようにした。 */
    /* 「ロボット背景が黒のまま。前に出してほしい」（依頼）：PCと同じ
       距離感のままだと背景の暗さに埋もれて見えていたので、スマホだけ
       PCより一段近づけて被写体の存在感そのものを強くした（背景が黒い
       こと自体は他ページと同じ演出なので変えていない）。 */
    /* 「もう少しロボット引いてもう少し顔面映して」（依頼）：詰めすぎ・
       胸〜肩へ下げすぎで顔が画面上に出きらなくなっていたので、両方少し
       戻す。距離はPCの上限あたりまで戻し、視点も顔が入る高さまで戻した。 */
    /* 「スマホ版ではロボットに対してカメラを引いて、より硬派さ・広範囲が
       見えるように」（依頼）：ドアップ寄りだった分をスマホ側だけさらに
       戻す。PC（t=0）は上のdist/fovのまま変えていない＝t=1側の係数だけ
       広げてある。lookY/camYは触っていない：距離とfovだけ広げれば同じ
       注視点のまま頭上・肩まわりが自然に画角へ入ってくるため。 */
    /* 「ロボットがロボットだとわかるように、もう少し引きにしよう。迫力が
       下がるのは仕方ない」（依頼）：上の調整でも胸〜頭部止まりで脚まで
       入らず、関節・装甲の継ぎ目が判別できるほどではなかったため、距離を
       さらに伸ばす。fovは広げすぎると被写体に歪みが出て逆に機械の面・
       継ぎ目が読みにくくなるので、今回はfovの伸びを抑えて距離側にほとんど
       振った（広角の歪みより素直に引いたほうが形状は読める）。 */
    dist:  1.3 + t * 2.3,                       // 1.3〜2.2 だったのを 1.3〜3.6 に（さらに引いて全身寄りへ）
    fov:   34 + t * 10,                         // 34→50 だったのを 34→44 に（歪みを抑えつつ引きに合わせて微調整）
    lookY: 1.92 - t * 0.22,                     // 1.5（胸〜肩）だったのを約1.7（顔が入る高さ）まで戻す
    camY:  1.86,                                // 1.78 → 1.86
  };
}
const act = {timer:1.2, name:'Idle'};
/* ドアップになったぶん、Guard/Punch/Kick/Jumpのような大きな動きは画面から
   はみ出したり不自然に見えるため自律行動からは外し、Idle（微妙な呼吸だけ）
   に固定した。クリックで反応するKRC.pokeの方はユーザー操作なので触れていない。 */
const ACT_TABLE = [
  {name:'Idle',  w:1, dur:[2.0,3.4]},
  {name:'Guard', w:0, dur:[1.6,2.2]},
  {name:'Punch', w:0, dur:[1.6,2.2]},
  {name:'Kick',  w:0, dur:[1.6,2.2]},
  {name:'Jump',  w:0, dur:[1.2,1.6]},
];
const ACT_TOTAL = ACT_TABLE.reduce((s,a)=>s+a.w, 0);
function pickAction(){
  let r = Math.random() * ACT_TOTAL, def = ACT_TABLE[0];
  for (const a of ACT_TABLE){ r -= a.w; if (r <= 0){ def = a; break; } }
  act.name = def.name;
  act.timer = def.dur[0] + Math.random()*(def.dur[1]-def.dur[0]);
  play(def.name, .3);
}
function updateBrowseAct(dt){
  if (!robot.ready || !robot.root) return;
  act.timer -= dt;
  if (act.timer <= 0) pickAction();
  robot.root.position.set(browseCenter.x, robot.groundY, browseCenter.z);
  pilot.yaw = 0;                        // 常にカメラ（正面）を向く
  robot.root.rotation.y = pilot.yaw + FACE_OFFSET;
}

/* ブラウズ中に機体をクリックしたときのリアクション */
const POKES = ['Punch','Kick','Guard','Jump','Damage'];
let pokeIdx = 0;
KRC.poke = () => {
  if (!robot.ready || mode !== 'browse') return;
  const name = POKES[pokeIdx++ % POKES.length];
  play(name, .08);
  act.name = name; act.timer = 1.6;   // 自律行動を一旦中断

  const hp = headPos();
  spawnSparks(hp.clone().add(new THREE.Vector3(0,-.3,.35)), themeColor, 10, 2);
  recoil.y += .004;
};

/* 2026-09-11追加: 実サイトの要素を撃ち壊した瞬間だけ、通常のKRC.fire()の
   反動（recoil.x/y、1発ごとの微小な跳ね）より大きくカメラを弾ませる
   （main.js の onHit から呼ぶ。依頼：「破壊エフェクトをよりダイナミックに」）。
   毎フレームの減衰（updateCamera内 recoil.x/y *= .82）にそのまま乗るので
   専用のアニメや後始末は要らない。 */
KRC.kick = () => {
  recoil.x += (Math.random()-.5)*.03;
  recoil.y += .05;
};

/* レーダー用の状態をUIへ渡す。
   レーダーは「いま見ている方向」を上に描くので、見回した分(view.yaw)も含める。
   （UI側は -yaw だけ回してゲートを並べ替える） */
KRC.getRadar = () => {
  const base = basePos();
  return {
    x: base.x, z: base.z, yaw: -(pilot.yaw + FACE_OFFSET + view.yaw),
    gates: gates.filter(g => g.userData.alive).map(g => ({
      x: g.position.x, z: g.position.z, color: '#' + g.userData.color.getHexString(),
    })),
  };
};

KRC.setTheme = (r,g,b) => {
  themeColor.setRGB(r/255, g/255, b/255);
  themeLight.color.copy(themeColor);
  grid.material.color.copy(themeColor);
  hangarStrips.forEach(s => s.material.color.copy(themeColor));
  scene.fog.color.copy(new THREE.Color(0x04060c).lerp(themeColor, .1));
  arms.traverse(o => { if (o.isMesh && o.material.isMeshBasicMaterial) o.material.color.copy(themeColor); });
  /* ハッチはGLB読み込み後に生成されるので、存在チェックは ring 自体で行う
     （Object3D.userData は既定で {} なので truthy 判定では素通りしてしまう） */
  if (hatch.userData.ring) hatch.userData.ring.material.color.copy(themeColor);
};
KRC.setTheme(47,111,237);

/* =========================================================
   メインループ
   ========================================================= */
let frame = 0;
function animate(){
  requestAnimationFrame(animate);
  /* タブが非表示（他タブ/最小化）の間は描画・物理更新を丸ごと止める。
     rAF自体はブラウザが間引くだけで呼ばれ続けるので、ここで早期returnして
     mixer更新やraycast・renderをすべて止め、CPU/GPUを使わせない。
     復帰時にclock.getDelta()が積み上がった大きな値を返しても、直後の
     Math.min(...,.05)で丸められるため特別なリセットは不要。 */
  if (document.hidden) return;
  const dt = Math.min(clock.getDelta(), .05);
  const t = clock.elapsedTime;

  /* browse中（TGS2026待機画面のドアップ）は完全に静止させたいので、mixerの
     更新自体を止める（finishOpening/leaveCockpitで合わせた1コマ目のまま）。
     他モード（boarding/cockpit/ejecting等）は今まで通り動く。 */
  if (robot.mixer && mode !== 'browse') robot.mixer.update(dt);

  /* カーソルを追う首振りも、ドアップを完全に静止させるため無効化した
     （以前は BROWSE 中だけ mode==='browse' で有効にしていた）。 */

  if (mode === 'browse') updateBrowseAct(dt);

  // ブラウズ中：カーソルが機体に乗っているか（負荷を抑えて4フレームに1回）
  if (mode === 'browse' && robot.root && (frame++ & 3) === 0){
    ndc.x = (KRC.pointer.x/innerWidth)*2 - 1;
    ndc.y = -(KRC.pointer.y/innerHeight)*2 + 1;
    raycaster.setFromCamera(ndc, camera);
    KRC.onRobotHover(raycaster.intersectObject(robot.root, true).length > 0);
  }

  // ゲートの浮遊とビルボード／ドローンは機体の周囲を旋回
  if (mode === 'cockpit' || mode === 'boarding'){
    const base = basePos();
    gates.forEach(g => {
      if (!g.visible) return;
      const u = g.userData;
      const hover = aimHover === g;
      /* ホバー中は浮き上がり＋拡大（照準を兼ねた演出） */
      g.position.y = u.base.y + Math.sin(t*.8 + u.phase)*.18 + (hover ? .22 : 0);
      g.lookAt(camera.position);
      g.scale.setScalar(1 + (hover ? .16 : 0));
    });
    drones.forEach(d => {
      const u = d.userData;
      u.a += u.spd*dt;
      d.position.set(
        base.x + Math.cos(u.a)*u.r,
        u.y + Math.sin(t*1.5+u.a)*.3,
        base.z + Math.sin(u.a)*u.r
      );
      d.rotation.y += dt*1.8; d.rotation.x += dt*1.1;
    });
  }

  updateAimHover();
  updateCamera(dt);
  updatePanel3D(dt);
  updateDim(dt);

  /* ハッチは機体の胸に貼り付いて一緒に向きを変える（搭乗中だけ表示される） */
  if (hatch.visible){
    hatch.position.copy(chestPos());
    hatch.rotation.y = pilot.yaw + FACE_OFFSET;
  }

  // 腕：スウェイ（肩は動かさない）＋刃の振り上げ演出
  if (arms.visible){
    /* 腕の揺れは「見回している量」に連動させる。スマホではカーソルが動かないので
       KRC.pointer ではなく view から -.5〜.5 相当に戻して使う。 */
    const mx = KRC.touch ? clamp(-view.yaw/LOOK_YAW, -.5, .5)      : (KRC.pointer.x/innerWidth  - .5);
    const my = KRC.touch ? clamp(-view.pitchU/LOOK_PITCH, -.5, .5) : (KRC.pointer.y/innerHeight - .5);
    armParts.forEach((g, i) => {
      const h = g.userData.home;
      /* 肩から先（gの位置・関節）はここでは動かさず、視線に応じた自然な揺れのみ */
      g.position.set(
        h.x - mx*.10,
        h.y + my*.06 + Math.sin(t*2.1 + g.userData.side)*.008,
        h.z
      );
      g.rotation.x = g.userData.rot.x;
      g.rotation.z = g.userData.rot.z - mx*.06;

      /* 「腕以降」＝刃だけが肩を支点に、下から上へ一気に振り上がる（寄り道せず最初から頂点へ）。
         攻撃終了後（非active）は素早く待機姿勢へ戻す。 */
      const active = strikeAnim.type === 'Punch' && i === strikeAnim.armIdx;
      const target = active ? strikeAnim.swingHigh * easeOut(Math.min(1, strikeAnim.t)) : 0;
      const chase = active ? 26 : 20;
      g.userData.swing.rotation.x += (target - g.userData.swing.rotation.x) * Math.min(1, dt*chase);

      /* 振り上げに合わせて、刃先にテーマカラーの残光を飛ばす（発射の余韻） */
      if (active){
        const tipPos = g.userData.tip.getWorldPosition(new THREE.Vector3());
        spawnSparks(tipPos, themeColor, 4, 2.2, .05, .3);
      }
    });

    if (strikeAnim.type){
      strikeAnim.t += dt / PUNCH_DUR;
      if (strikeAnim.t >= 1) strikeAnim.type = null;
    }
  }

  muzzleLight.intensity *= .72;

  for (let i=sparks.length-1;i>=0;i--){
    const sp = sparks[i];
    sp.life -= dt;
    const arr = sp.pts.geometry.attributes.position.array;
    for (let j=0;j<sp.v.length;j++){
      sp.v[j].y -= sp.grav*dt;
      arr[j*3] += sp.v[j].x*dt; arr[j*3+1] += sp.v[j].y*dt; arr[j*3+2] += sp.v[j].z*dt;
    }
    sp.pts.geometry.attributes.position.needsUpdate = true;
    sp.pts.material.opacity = Math.max(0, sp.life/sp.max);
    if (sp.life <= 0){ scene.remove(sp.pts); sp.pts.geometry.dispose(); sp.pts.material.dispose(); sparks.splice(i,1); }
  }

  for (let i=fx.length-1;i>=0;i--){
    const f = fx[i];
    f.life -= dt;
    const k = Math.max(0, f.life/f.max);
    f.obj.material.opacity = f.op0 * k;
    if (f.to !== undefined) f.obj.scale.setScalar(f.from + (f.to - f.from) * (1 - k));
    if (f.life <= 0){ scene.remove(f.obj); f.obj.material.dispose(); fx.splice(i,1); }
  }

  updateLasers(dt);

  if (composer) composer.render(); else renderer.render(scene, camera);

  /* 強調線はWebGLの手前に重ねた2Dキャンバス。カメラが確定したあとに描く */
  if (OPEN.active) drawSpeedLines();
}
animate();

KRC.__dbg = () => ({
  mode, seqT: +seqT.toFixed(2), ready: robot.ready, openActive: OPEN.active,
  robotVisible: !!(robot.root && robot.root.visible),
  hangar: hangar.visible, grid: grid.visible, arms: arms.visible, hatch: hatch.visible,
  cam: camera.position.toArray().map(n => +n.toFixed(2)),
});

addEventListener('resize', () => {
  camera.aspect = innerWidth/innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight, false);
  if (composer) composer.setSize(innerWidth, innerHeight);
  sizeSpeedLines();
  invalidateSwingHigh();
  KRC.panel3D.resize();
});
