#!/usr/bin/env node
/* 新しいロボットglbが sample/js/core/scene.js と噛み合うか、差し替え前にチェックする。
   実行: node tools/check-glb-model.js path/to/new-model.glb
   ----------------------------------------------------------
   scene.js はボーン名・アニメーションクリップ名を「文字列一致」で直に引いている
   （findBone/robot.actions[name]）。名前が変わっても glTF としては正常に読み込め、
   Three.js側もエラーを出さないまま「カメラが明後日を向く」「キックしても動かない」
   という壊れ方をする。読み込む前にここで機械的に突き合わせる。

   依存パッケージなしで動く: GLBはヘッダ12byte + JSON chunk + BIN chunk という
   単純な構造なので、glTFの構造木(nodes/skins/animations)をJSONとして読むだけで
   ボーン名・クリップ名は取れる（BIN chunkのデコードは不要）。
   ========================================================== */
const fs = require('fs');

const REQUIRED_BONES = [
  'mixamorig:Head', 'mixamorig:Hips',
  'mixamorig:Spine1', 'mixamorig:Spine2',
  'mixamorig:LeftFoot', 'mixamorig:RightFoot',
  'mixamorig:LeftHand', 'mixamorig:RightHand',
];
// scene.js が play()/actions[name] で名指しする分（LoopOnce設定・POKES含む)
const REQUIRED_CLIPS = ['Idle', 'Walk', 'Jump', 'Punch', 'Kick', 'Guard', 'Damage'];
// 旧モデルには存在するが、現状scene.jsから名指しでは呼ばれていない分（無くても即壊れはしない）
const OPTIONAL_CLIPS = ['Run', 'Down'];

function readGlbJson(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.readUInt32LE(0) !== 0x46546c67) { // 'glTF'
    throw new Error('GLBマジックナンバーが一致しません。.glTF+.binの分割形式や壊れたファイルの可能性があります。');
  }
  const chunkLength = buf.readUInt32LE(12);
  const chunkType = buf.readUInt32LE(16);
  if (chunkType !== 0x4e4f534a) { // 'JSON'
    throw new Error('先頭チャンクがJSONではありません。');
  }
  const jsonText = buf.toString('utf8', 20, 20 + chunkLength);
  return JSON.parse(jsonText);
}

function main() {
  const target = process.argv[2];
  if (!target) {
    console.error('使い方: node tools/check-glb-model.js path/to/new-model.glb');
    process.exit(1);
  }
  if (!fs.existsSync(target)) {
    console.error(`ファイルが見つかりません: ${target}`);
    process.exit(1);
  }

  const gltf = readGlbJson(target);
  const nodeNames = new Set((gltf.nodes || []).map(n => n.name).filter(Boolean));
  const clipNames = new Set((gltf.animations || []).map(a => a.name).filter(Boolean));

  console.log(`対象: ${target}`);
  console.log(`ノード数: ${gltf.nodes ? gltf.nodes.length : 0} / アニメーションクリップ数: ${clipNames.size}\n`);

  const missingBones = REQUIRED_BONES.filter(b => !nodeNames.has(b));
  const missingClips = REQUIRED_CLIPS.filter(c => !clipNames.has(c));
  const missingOptionalClips = OPTIONAL_CLIPS.filter(c => !clipNames.has(c));

  console.log('--- 必須ボーン (scene.jsが名前で直接参照) ---');
  REQUIRED_BONES.forEach(b => console.log(`${nodeNames.has(b) ? 'OK  ' : 'NG  '} ${b}`));

  console.log('\n--- 必須クリップ (scene.jsがplay()/actions[name]で名指し) ---');
  REQUIRED_CLIPS.forEach(c => console.log(`${clipNames.has(c) ? 'OK  ' : 'NG  '} ${c}`));

  console.log('\n--- 任意クリップ (現状名指しされていないが旧モデルには存在) ---');
  OPTIONAL_CLIPS.forEach(c => console.log(`${clipNames.has(c) ? 'OK  ' : '-   (無し)'} ${c}`));

  const extraClips = [...clipNames].filter(c => !REQUIRED_CLIPS.includes(c) && !OPTIONAL_CLIPS.includes(c));
  if (extraClips.length) {
    console.log('\n--- 新モデルにのみ存在するクリップ ---');
    extraClips.forEach(c => console.log(`?   ${c}`));
  }

  console.log('');
  if (missingBones.length === 0 && missingClips.length === 0) {
    console.log('判定: OK。scene.jsを無改修のまま差し替え可能。');
    if (missingOptionalClips.length) {
      console.log(`(参考: 任意クリップ ${missingOptionalClips.join(', ')} は無いが、現状のscene.jsからは呼ばれていないため影響なし)`);
    }
    process.exit(0);
  } else {
    console.log('判定: NG。このままglbだけ差し替えると静かに壊れる。');
    if (missingBones.length) console.log(`- 不足ボーン: ${missingBones.join(', ')}`);
    if (missingClips.length) console.log(`- 不足クリップ: ${missingClips.join(', ')}`);
    console.log('対応案: (1) 新モデル側のボーン/クリップ名を上記名称にリネームしてエクスポートし直す、');
    console.log('        (2) それが無理なら scene.js 側の名前参照(findBone呼び出し・play()呼び出し・robot.actions[...])を新名称に合わせて書き換える。');
    process.exit(1);
  }
}

main();
