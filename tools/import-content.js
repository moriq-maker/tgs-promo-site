#!/usr/bin/env node
/* 掲載情報_入力用/*.csv を読み込み、sample/data.js のデータ配列を機械的に生成し直す。
   実行: node tools/import-content.js
   ----------------------------------------------------------
   ・GAMES: 掲載情報_入力用/games_template.csv の内容で sample/data.js の
     GAMES 配列を丸ごと置き換える。id は3桁ゼロ埋めに正規化。
     thumb/video は「assets/...」「video/...」と書かれている前提で、
     sample/index.html から見える相対パス「../assets/...」「../video/...」
     に自動変換する（すでに http(s) で始まるURL＝YouTube等はそのまま）。
     genres/members は「、」区切りを配列に分解する。
     playable は文字列 TRUE/FALSE を真偽値に変換する。
   ・title が空欄の行は「まだ確定していない」とみなし GAMES に含めない
     （データを創作しないため）。何件スキップしたかは実行時に一覧表示する。
   ・STEAM/SCHOOL/SCHOOL_EVENTS は対応するCSVにダミー以外の実データが
     入るまでは対象外（誤って上書きしないよう、明示的にスキップする）。
   ========================================================== */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CSV_DIR = path.join(ROOT, '掲載情報_入力用');
const DATA_JS = path.join(ROOT, 'sample', 'data.js');

function parseCSV(text) {
  text = text.replace(/^﻿/, '');
  const rows = [];
  let row = [], field = '', inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += c;
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ',') {
      row.push(field); field = '';
    } else if (c === '\r') {
      /* skip */
    } else if (c === '\n') {
      row.push(field); rows.push(row); row = []; field = '';
    } else {
      field += c;
    }
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows.filter(r => !(r.length === 1 && r[0] === ''));
}

/* ExcelでただのCSV(コンマ区切り)として保存されるとShift_JIS(CP932)になり、
   UTF-8として読むと文字化けしたままdata.jsへ流れ込む。BOMの有無とUTF-8として
   デコードできるかで判定し、読み分ける。 */
function readText(fullPath) {
  const buf = fs.readFileSync(fullPath);
  if (buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF) return buf.toString('utf8');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    console.log(`  ※ ${path.basename(fullPath)} をShift_JISとして読み込みました（UTF-8で保存し直すことを推奨）`);
    return new TextDecoder('shift_jis').decode(buf);
  }
}

function readRecords(file) {
  const text = readText(path.join(CSV_DIR, file));
  const rows = parseCSV(text);
  const header = rows[0];
  return rows.slice(1).map(r => {
    const o = {};
    header.forEach((h, i) => { o[h] = (r[i] ?? '').trim(); });
    return o;
  });
}

const strOrNull = s => (s ? s : null);
/* Excelのセル内改行（Alt+Enter）はCSVでは引用符付きセルの中に生の改行として
   入る。CRLF/CRをLFへ揃えてから使う。overviewは段落区切りとしてそのまま残し、
   highlightsは1行1項目に分解する。 */
const normalizeLines = s => (s ? s.replace(/\r\n?|\n/g, '\n') : '');
const splitLines = s => normalizeLines(s).split('\n').map(x => x.trim()).filter(Boolean);
const splitMulti = s => (s ? s.split('、').map(x => x.trim()).filter(Boolean) : []);
/* members列は「名前」または「名前:役職」を「、」で並べる。区切りの
   コロンは半角/全角どちらでもよい（Excelで全角のまま打たれがちなため）。
   役職が無ければ role は空文字。 */
const splitMembers = s => splitMulti(s).map(x => {
  const m = x.match(/^(.*?)[:：](.*)$/);
  return m ? { name: m[1].trim(), role: m[2].trim() } : { name: x, role: '' };
}).filter(m => m.name);
/* sample/index.html から見た相対パスに変換。http(s)は外部URL(YouTube等)なのでそのまま。 */
const toSitePath = p => {
  if (!p) return null;
  if (/^https?:\/\//i.test(p)) return p;
  return `../${p.replace(/^\.\.\//, '')}`;
};

function buildGames() {
  const rows = readRecords('games_template.csv');
  const games = [];
  const skipped = [];
  for (const r of rows) {
    if (!r.title) {
      if (r.team || r.thumb || r.description) skipped.push(`${r.id}（team: ${r.team || '-'}）`);
      continue;
    }
    games.push({
      id: r.id.padStart(3, '0'),
      title: r.title,
      team: r.team,
      year: strOrNull(r.year),
      genres: splitMulti(r.genres),
      thumb: toSitePath(r.thumb),
      description: r.description,
      overview: strOrNull(normalizeLines(r.overview)),
      highlights: splitLines(r.highlights),
      playable: r.playable.trim().toUpperCase() === 'TRUE',
      video: toSitePath(r.video),
      members: splitMembers(r.members),
      teamIntro: strOrNull(r.teamIntro),
      noteUrl: strOrNull(r.noteUrl),
      steamUrl: strOrNull(r.steamUrl),
    });
  }
  return { games, skipped };
}

function replaceArrayLiteral(source, constName, arrayJson) {
  const re = new RegExp(`(const ${constName} = )\\[[\\s\\S]*?\\n\\];`, 'm');
  if (!re.test(source)) {
    throw new Error(`data.js内に const ${constName} = [ ... ]; が見つかりません`);
  }
  return source.replace(re, `$1${arrayJson};`);
}

function main() {
  const { games, skipped } = buildGames();
  if (games.length === 0) {
    console.log('GAMES: title確定済みの行が0件のため、data.jsは更新しません。');
  } else {
    let src = fs.readFileSync(DATA_JS, 'utf8');
    /* data.jsはCRLFなので、生成JSON(LF)を元ファイルの改行に合わせる（改行混在の防止） */
    const eol = src.includes('\r\n') ? '\r\n' : '\n';
    const arrayJson = JSON.stringify(games, null, 2).replace(/\n/g, eol);
    src = replaceArrayLiteral(src, 'GAMES', arrayJson);
    fs.writeFileSync(DATA_JS, src, 'utf8');
    console.log(`GAMES: ${games.length}件を sample/data.js に反映しました。`);
  }
  if (skipped.length) {
    console.log(`\nタイトル未確定でスキップした行（${skipped.length}件）:`);
    skipped.forEach(s => console.log(`  - id ${s}`));
  }
  console.log('\nSTEAM / SCHOOL / SCHOOL_EVENTS は今回対象外（対応するCSVに実データが入り次第このスクリプトを拡張する）。');
}

main();
