/* 樂團課後練習｜歌曲資料庫（songdb.js，全域 OLM_SONGDB）
   歌曲分兩種：① 內建（songs.js／gloria-songs.js／pig-songs.js，寫死在程式裡）② Firebase 的 songs 集合（老師在後台上傳 MusicXML 或搬過去）。
   Firebase 歌曲文件 songs/{id}：{ title, tsNum, tsDen, barBeats, tempo, bars:[每小節一個字串], levels:[{name,from,to}], published, source, part, fileName, created, updated }
   （Firestore 不能把陣列放在陣列裡，所以關卡 levels 用物件陣列；載入後轉成 songs.js 的 presets：[名稱, 從, 到]）
   學生端：index.html 登入後把「已發布」的歌曲存到 localStorage（op_songs_v1），song.html（樂譜練習）載入時讀這份快取。 */
(function (g) {
'use strict';
var KEY = 'op_songs_v1';
var SONGS = (g.OLM_SONGS || {}).SONGS, parseTok = (g.OLM_SONGS || {}).parseTok;
var custom = {}, shadowed = {};          // custom：目前登錄的 Firebase 歌曲 id；shadowed：被蓋掉的內建歌曲

function check(d) {                      // 回傳錯誤訊息，沒問題回傳 ''
  if (!d || typeof d.title !== 'string' || !Array.isArray(d.bars) || !d.bars.length) return '缺少歌名或小節';
  var bb = Number(d.barBeats) || Number(d.tsNum) || 4;
  for (var i = 0; i < d.bars.length; i++) {
    var sum = 0;
    try { String(d.bars[i]).split(/\s+/).filter(Boolean).forEach(function (t) { sum += parseTok(t).dur; }); }
    catch (e) { return '第 ' + (i + 1) + ' 小節：' + e.message; }
    if (Math.abs(sum - bb) > 1e-3) return '第 ' + (i + 1) + ' 小節拍數 ' + sum + '，應為 ' + bb;
  }
  return '';
}
function toSong(d) {
  var n = d.bars.length, lv = Array.isArray(d.levels) ? d.levels : [];
  var presets = lv.filter(function (l) { return l && l.from >= 1 && l.to >= l.from && l.to <= n; }).map(function (l) { return [String(l.name || ('m' + l.from + '–' + l.to)), l.from | 0, l.to | 0]; });
  if (!presets.length) presets = [['全曲', 1, Math.min(n, 20)]];
  return { id: d.id, title: d.title, ts: [Number(d.tsNum) || 4, Number(d.tsDen) || 4], barBeats: Number(d.barBeats) || Number(d.tsNum) || 4, tempo: Number(d.tempo) || 100, bars: d.bars.slice(), presets: presets, custom: true, draft: d.published === false };
}
/* 把 Firebase 歌曲文件登錄進 OLM_SONGS.SONGS。opts.drafts＝true 時草稿也登錄（預設只登錄已發布的）。會先撤掉上一次登錄的。 */
function register(docs, opts) {
  opts = opts || {};
  Object.keys(custom).forEach(function (id) { delete SONGS[id]; if (shadowed[id]) SONGS[id] = shadowed[id]; });
  custom = {}; shadowed = {};
  var bad = [];
  (docs || []).forEach(function (d) {
    if (!d || !d.id) return;
    if (d.published === false && !opts.drafts) return;
    var err = check(d); if (err) { bad.push(d.title + '：' + err); return; }
    if (SONGS[d.id] && !SONGS[d.id].custom) shadowed[d.id] = SONGS[d.id];
    SONGS[d.id] = toSong(d); custom[d.id] = 1;
  });
  return bad;
}
function saveCache(docs) {
  try { localStorage.setItem(KEY, JSON.stringify({ t: Date.now(), docs: (docs || []).filter(function (d) { return d.published !== false; }).map(function (d) { return { id: d.id, title: d.title, tsNum: d.tsNum, tsDen: d.tsDen, barBeats: d.barBeats, tempo: d.tempo, bars: d.bars, levels: d.levels, published: true }; }) })); } catch (e) {}
}
function readCache() { try { var o = JSON.parse(localStorage.getItem(KEY) || 'null'); return o && Array.isArray(o.docs) ? o.docs : []; } catch (e) { return []; } }
function registerCached() { if (SONGS) register(readCache()); }

g.OLM_SONGDB = { check: check, toSong: toSong, register: register, saveCache: saveCache, readCache: readCache, registerCached: registerCached, KEY: KEY };
if (SONGS) registerCached();
})(typeof window !== 'undefined' ? window : globalThis);
