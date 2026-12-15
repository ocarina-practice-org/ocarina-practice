/* 樂團課後練習｜老師後台「🎼 樂譜」分頁（song-admin.js，全域 OPSongAdmin）
   流程：上傳 MusicXML → 選聲部 → 自動分關（可手動調整）→ 預覽（簡譜＋試聽）→ 存草稿或發布。
   歌曲存在 Firestore 的 songs 集合（見 songdb.js）；內建歌曲（songs.js 等）照舊可用，也可以一鍵「存到 Firebase」之後改關卡。
   依賴 admin.html 的：A（狀態）、esc、viewAdmin、AD（OPAdmin）、toast、modal；用 init() 傳進來。 */
(function (g) {
'use strict';
var X = null;                       // init 傳入的 { A, esc, rerender, AD, toast, modal }
var BUILTIN = Object.keys((g.OLM_SONGS || {}).SONGS || {});
var audio = null, stopTimer = 0;

function init(ctx) { X = ctx; }
function esc(s) { return X.esc(s); }
function st() { var A = X.A(); return A.sg || (A.sg = { docs: null, err: '', wiz: null, busy: '' }); }
function num(v, d) { var n = parseFloat(v); return isNaN(n) ? d : n; }
function $(id) { return document.getElementById(id); }
function today() { return new Date().toISOString(); }

/* ---------- 讀取清單 ---------- */
function reload() {
  var s = st();
  return X.AD().listSongs().then(function (docs) { s.docs = docs; s.err = ''; OLM_SONGDB.register(docs); },
    function (e) { s.docs = s.docs || []; s.err = e.message || String(e); });
}

/* ---------- 簡譜預覽 ---------- */
var LVCOL = ['#e6f2e6', '#e8eefb', '#fbeee0', '#f3e6f6', '#e3f4f4', '#f8f0d4'];
function tokHtml(tk) {
  var t; try { t = OLM_SONGS.parseTok(tk); } catch (e) { return '<span class="sgn bad">?</span>'; }
  var cls = 'sgn' + (t.rest ? ' rest' : '') + (t.dur < 1 ? (t.dur <= 0.26 ? ' u2' : ' u1') : '') + (!t.rest && t.oct > 0 ? ' hi' + Math.min(2, t.oct) : '') + (!t.rest && t.oct < 0 ? ' lo' + Math.min(2, -t.oct) : '');
  var acc = t.rest ? '' : (t.acc > 0 ? '<sup>♯</sup>' : t.acc < 0 ? '<sup>♭</sup>' : '');
  var ext = ''; if (t.dur > 1.01) for (var k = 0, n = Math.floor(t.dur - 0.99); k < n; k++) ext += '<span class="sgd">–</span>';
  var odd = Math.abs(t.dur * 4 - Math.round(t.dur * 4)) > 0.02 || (t.dur > 1 && Math.abs(t.dur - Math.round(t.dur)) > 0.02 && !(Math.abs(t.dur * 2 - Math.round(t.dur * 2)) < 0.02));
  return '<span class="' + cls + '" title="' + (t.rest ? '休止' : '') + ' ' + t.dur + ' 拍">' + acc + (t.rest ? '0' : t.deg) + (t.tie ? '<em>⌒</em>' : '') + (odd ? '<small>' + Math.round(t.dur * 100) / 100 + '</small>' : '') + '</span>' + ext;
}
function levelIndex(w) {
  var idx = [];
  (w.levels || []).forEach(function (l, i) { for (var b = l.from; b <= l.to; b++) if (!idx[b]) idx[b] = i + 1; });
  return idx;
}
function previewHtml(w) {
  var bars = w.conv.bars, lv = levelIndex(w), starts = {};
  (w.levels || []).forEach(function (l, i) { if (!starts[l.from]) starts[l.from] = i + 1; });
  return '<div class="sgbars">' + bars.map(function (b, i) {
    var no = i + 1, k = lv[no];
    return '<div class="sgb' + (k ? '' : ' ex') + '"' + (k ? ' style="background:' + LVCOL[(k - 1) % LVCOL.length] + '"' : '') + '><div class="sgh"><b>' + no + '</b>' + (starts[no] ? '<span class="sgk">第' + starts[no] + '關</span>' : '') + (k ? '' : '<span class="sgk x">略過</span>') + '</div><div class="sgt">' + b.split(/\s+/).filter(Boolean).map(tokHtml).join('') + '</div></div>';
  }).join('') + '</div>';
}
var CSS = '<style>.sgbars{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:6px;margin:8px 0}.sgb{border:1px solid #d9cdb8;border-radius:10px;padding:5px 8px}.sgb.ex{background:#eee;opacity:.6}'
  + '.sgh{display:flex;gap:6px;align-items:center;font-size:.8rem;color:#6b5546;margin-bottom:2px}.sgk{background:#2f5f50;color:#fff;border-radius:8px;padding:0 6px;font-size:.72rem}.sgk.x{background:#999}'
  + '.sgt{display:flex;flex-wrap:wrap;gap:2px 6px;align-items:flex-end;font-size:1.15rem;font-weight:700;line-height:1.6}.sgn{position:relative;display:inline-block;min-width:.7em;text-align:center}'
  + '.sgn sup{font-size:.6em;position:absolute;left:-.45em;top:-.1em}.sgn.rest{color:#999;font-weight:400}.sgn em{font-style:normal;font-size:.7em;position:absolute;right:-.5em;top:-.5em;color:#2f5f50}.sgn small{position:absolute;left:0;right:0;bottom:-1.1em;font-size:.55rem;font-weight:400;color:#a33}'
  + '.sgn.u1{border-bottom:2px solid #333}.sgn.u2{border-bottom:2px solid #333;box-shadow:0 3px 0 -0px #fff,0 5px 0 -0px #333}.sgn.hi1:before,.sgn.hi2:before{content:"•";position:absolute;left:0;right:0;top:-.55em;font-size:.6em;text-align:center}.sgn.hi2:before{content:"••"}'
  + '.sgn.lo1:after,.sgn.lo2:after{content:"•";position:absolute;left:0;right:0;bottom:-.65em;font-size:.6em;text-align:center}.sgn.lo2:after{content:"••"}.sgd{color:#555;font-weight:400}.sgn.bad{color:#c00}'
  + '.sglv{display:grid;grid-template-columns:1.6fr .7fr .7fr auto;gap:6px;align-items:center;margin:4px 0}.sglv input{width:100%;padding:6px 8px}.sgwarn{background:#fff4d6;border-radius:10px;padding:8px 12px;margin:8px 0;font-size:.9rem}.sgerr{background:#fde3e0;color:#8a1c12;border-radius:10px;padding:8px 12px;margin:8px 0}'
  + '.sgtag{display:inline-block;border-radius:8px;padding:0 8px;font-size:.8rem;font-weight:700;background:#f1ece0;color:#4a3426}.sgtag.on{background:#d9efe0;color:#1f5c3c}.sgtag.dr{background:#ffe7b8;color:#6e4a00}</style>';

/* ---------- 畫面 ---------- */
function html() {
  var s = st(), w = s.wiz;
  if (!s.docs && !s.loading) { s.loading = true; reload().then(function () { s.loading = false; if (X.A().tab === 'songs') X.rerender(); }); }
  if (!s.docs) return '<p class="sub">讀取中…</p>';
  return CSS + (w ? wizHtml(w) : listHtml(s));
}
function listHtml(s) {
  var SONGS = (g.OLM_SONGS || {}).SONGS || {}, fbIds = {}, tasks = (X.A().data && X.A().data.tasks) || [];
  s.docs.forEach(function (d) { fbIds[d.id] = 1; });
  var rows = s.docs.slice().sort(function (a, b) { return String(b.updated || '').localeCompare(String(a.updated || '')); }).map(function (d) {
    var used = tasks.filter(function (t) { return t.song === d.id; }).length, pub = d.published !== false;
    return '<div class="card"><div class="top"><div><b style="font-size:1.1rem">' + esc(d.title) + '</b> <span class="sgtag ' + (pub ? 'on' : 'dr') + '">' + (pub ? '已發布' : '草稿') + '</span>'
      + '<div class="mini">' + d.bars.length + ' 小節　·　' + (d.levels || []).length + ' 關　·　♩=' + esc(d.tempo || '—') + (d.part ? '　·　' + esc(d.part) : '') + (used ? '　·　<b>' + used + ' 個任務使用中</b>' : '') + '</div></div></div>'
      + '<div style="margin-top:8px"><button class="btn small blue" data-act="sgEdit" data-id="' + esc(d.id) + '">編輯關卡／預覽</button> '
      + '<button class="btn small" data-act="sgPub" data-id="' + esc(d.id) + '">' + (pub ? '取消發布' : '發布') + '</button> '
      + '<button class="btn small red" data-act="sgDel" data-id="' + esc(d.id) + '">刪除</button></div></div>';
  }).join('');
  var builtin = BUILTIN.filter(function (id) { return SONGS[id]; }).map(function (id) {
    var sg = SONGS[id], moved = !!fbIds[id];
    return '<div class="card"><div class="top"><div><b>' + esc(sg.title) + '</b> <span class="sgtag">內建</span>' + (moved ? ' <span class="sgtag on">已存到 Firebase</span>' : '')
      + '<div class="mini">' + sg.bars.length + ' 小節　·　' + (sg.presets || []).length + ' 段落</div></div>'
      + (moved ? '' : '<div><button class="btn small" data-act="sgCopy" data-id="' + esc(id) + '">存到 Firebase</button></div>') + '</div></div>';
  }).join('');
  return '<div class="card"><h2 style="margin-top:0">🎼 新增樂譜</h2><p class="mini">用 Sibelius 匯出 MusicXML 上傳，系統自動分關；確認後按「發布」，到「指派每週任務」就能選到這首歌。內建歌曲不受影響，仍可使用。</p>'
    + (s.err ? '<div class="sgerr">' + esc(s.err) + '</div>' : '')
    + '<label class="btn green" style="display:inline-block;cursor:pointer">＋ 上傳 MusicXML<input id="sgFile" type="file" accept=".musicxml,.xml,.mxl" style="display:none"></label></div>'
    + '<h2>已存到 Firebase 的歌曲</h2>' + (rows || '<div class="card mini">還沒有歌曲。按上面「上傳 MusicXML」開始。</div>')
    + '<h2>內建歌曲</h2>' + builtin;
}
function wizHtml(w) {
  var c = w.conv, S = w.score, err = w.err ? '<div class="sgerr">' + esc(w.err) + '</div>' : '';
  var line = '', opts = '';
  if (S) {
    line = '<label>聲部（選要給學生吹的那一條旋律）</label><select id="sgLine">' + S.lineList.map(function (l) { return '<option value="' + esc(l.key) + '"' + (l.key === w.lineKey ? ' selected' : '') + '>' + esc(l.label) + '</option>'; }).join('') + '</select>'
      + '<div class="row2"><div><label>整體升降八度（簡譜 1＝譜面中央 C）</label><select id="sgOct">' + [[-1, '降一個八度'], [0, '不調整'], [1, '升一個八度']].map(function (o) { return '<option value="' + o[0] + '"' + (w.octShift === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></div>'
      + '<div><label>反覆記號</label><label style="font-weight:400"><input id="sgExp" type="checkbox" style="width:auto;margin-right:6px"' + (w.expand ? ' checked' : '') + (S.hasRepeat ? '' : ' disabled') + '> 展開（照反覆吹）' + (S.hasRepeat ? '' : '（這首沒有）') + '</label></div></div>';
  }
  var lv = (w.levels || []).map(function (l, i) {
    return '<div class="sglv"><input id="sgn' + i + '" value="' + esc(l.name) + '" maxlength="30"><input id="sgf' + i + '" type="number" min="1" value="' + l.from + '"><input id="sgt' + i + '" type="number" min="1" value="' + l.to + '">'
      + '<span style="white-space:nowrap"><button class="btn small" data-act="sgPlay" data-v="' + i + '" title="試聽這一關">▶</button> <button class="btn small red" data-act="sgLvDel" data-v="' + i + '">✕</button></span></div>';
  }).join('');
  var range = c.range && c.range.lo < 999 ? '　音域 MIDI ' + c.range.lo + '～' + c.range.hi + '（12 孔陶笛約 72～89）' : '';
  return '<div class="card"><h2 style="margin-top:0">' + (w.id ? '編輯歌曲' : '新增歌曲') + (w.fileName ? '　<span class="mini">' + esc(w.fileName) + '</span>' : '') + '</h2>' + err
    + '<label>歌名</label><input id="sgTitle" value="' + esc(w.title) + '" maxlength="40">'
    + '<div class="row2"><div><label>速度（♩＝每分鐘幾拍）</label><input id="sgTempo" type="number" min="30" max="200" value="' + esc(w.tempo) + '"></div><div><label>拍號</label><input value="' + esc(c.ts[0] + '/' + c.ts[1]) + '（每小節 ' + c.barBeats + ' 拍）" disabled></div></div>'
    + line
    + '<p class="mini">共 ' + c.bars.length + ' 小節' + esc(range) + '</p>'
    + (c.errors || []).map(function (e) { return '<div class="sgerr">❌ ' + esc(e) + '</div>'; }).join('')
    + ((c.warnings || []).length ? '<div class="sgwarn">' + c.warnings.map(function (e) { return '⚠️ ' + esc(e); }).join('<br>') + '</div>' : '')
    + (S ? '<label class="btn small" style="display:inline-block;cursor:pointer">換一個檔案<input id="sgFile" type="file" accept=".musicxml,.xml,.mxl" style="display:none"></label>' : '<label class="btn small" style="display:inline-block;cursor:pointer">重新上傳 MusicXML（覆蓋樂譜）<input id="sgFile" type="file" accept=".musicxml,.xml,.mxl" style="display:none"></label>')
    + '</div>'
    + '<div class="card"><h2 style="margin-top:0">分關</h2><p class="mini">每一關是學生要練的一段（最多 20 小節）。小節沒被任何一關包含就是「略過」（例如長休止）。</p>'
    + '<div class="row2"><div><label>每關最多幾小節</label><input id="sgMax" type="number" min="2" max="20" value="' + esc(w.maxBars) + '"></div><div style="align-self:end"><button class="btn" data-act="sgAuto">🔁 重新自動分關</button></div></div>'
    + '<div class="sglv mini" style="margin-top:10px"><span>關卡名稱</span><span>從第幾小節</span><span>到第幾小節</span><span></span></div>' + lv
    + '<div style="margin-top:8px"><button class="btn small" data-act="sgLvAdd">＋ 新增一關</button> <button class="btn small" data-act="sgLvAll">全曲當一關</button> <button class="btn small" data-act="sgPlay" data-v="all">▶ 試聽全曲</button> <button class="btn small" data-act="sgStop">■ 停止</button> <button class="btn small blue" data-act="sgRefresh">更新預覽</button></div></div>'
    + '<div class="card"><h2 style="margin-top:0">預覽</h2><p class="mini">數字＝簡譜（1＝C）；上下的點＝高低八度；底線＝短音；「–」＝延長；⌒＝延音線；每格底色＝所屬關卡。</p>' + previewHtml(w) + '</div>'
    + '<div class="card"><div class="row2"><button class="btn" data-act="sgCancel">取消</button><button class="btn" data-act="sgSave" data-v="draft">存成草稿</button></div>'
    + '<div style="margin-top:8px"><button class="btn green big" data-act="sgSave" data-v="pub">發布給學生</button></div><p class="mini">發布後，「指派每週任務」就能選這首歌；草稿只有老師自己看得到。</p></div>';
}

/* ---------- 狀態轉換 ---------- */
function readFields() {
  var w = st().wiz; if (!w) return;
  if ($('sgTitle')) w.title = $('sgTitle').value;
  if ($('sgTempo')) w.tempo = $('sgTempo').value;
  if ($('sgMax')) w.maxBars = num($('sgMax').value, 8);
  if ($('sgLine')) w.lineKey = $('sgLine').value;
  if ($('sgOct')) w.octShift = parseInt($('sgOct').value, 10) || 0;
  if ($('sgExp')) w.expand = $('sgExp').checked;
  w.levels = w.levels.map(function (l, i) { return $('sgn' + i) ? { name: $('sgn' + i).value, from: Math.floor(num($('sgf' + i).value, l.from)), to: Math.floor(num($('sgt' + i).value, l.to)) } : l; });
}
function reconvert(w, auto) {
  w.conv = OLM_MXL.convert(w.score, w.lineKey, { octShift: w.octShift, expand: w.expand });
  w.err = '';
  if (auto) w.levels = OLM_MXL.autoLevels(w.conv.bars, w.conv.marks, w.maxBars);
  else w.levels = w.levels.filter(function (l) { return l.from <= w.conv.bars.length; }).map(function (l) { return { name: l.name, from: l.from, to: Math.min(l.to, w.conv.bars.length) }; });
}
function bestLine(S) {
  var best = S.lineList[0]; S.lineList.forEach(function (l) { if (l.kinds > best.kinds || (l.kinds === best.kinds && l.notes > best.notes)) best = l; }); return best.key;
}
function onFile(file) {
  var s = st(), old = s.wiz;
  return file.arrayBuffer().then(function (buf) { return OLM_MXL.readFile(buf, file.name); }).then(function (text) {
    var S = OLM_MXL.parseScore(text), w = old || {};
    w.score = S; w.fileName = file.name; w.lineKey = bestLine(S); w.octShift = 0; w.expand = false;
    w.title = old && old.title ? old.title : (S.title || file.name.replace(/\.(musicxml|xml|mxl)$/i, ''));
    w.tempo = Math.round(S.tempo) || (old && old.tempo) || 100; w.maxBars = (old && old.maxBars) || 8;
    w.id = w.id || ''; w.published = !!w.published; w.err = '';
    reconvert(w, true); s.wiz = w; s.err = '';
  }).catch(function (e) { if (old) old.err = e.message; else st().err = e.message; }).then(function () { X.rerender(); });
}
function fromDoc(d) {
  var bars = d.bars, bb = Number(d.barBeats) || Number(d.tsNum) || 4;
  return { id: d.id, title: d.title, tempo: d.tempo || 100, maxBars: 8, published: d.published !== false, created: d.created || '', fileName: d.fileName || '', part: d.part || '', score: null, octShift: 0, expand: false, err: '',
    conv: { bars: bars.slice(), barBeats: bb, ts: [Number(d.tsNum) || 4, Number(d.tsDen) || 4], marks: [], warnings: [], errors: [], range: null }, levels: (d.levels || []).map(function (l) { return { name: l.name, from: l.from, to: l.to }; }) };
}
function validate(w) {
  var n = w.conv.bars.length, title = String(w.title || '').trim();
  if (!title) return '請輸入歌名';
  if (title.length > 40) return '歌名請在 40 字內';
  var tempo = num(w.tempo, 0); if (!(tempo >= 30 && tempo <= 200)) return '速度請填 30～200';
  if (w.conv.errors && w.conv.errors.length) return w.conv.errors[0];
  if (!w.levels.length) return '至少要有一關（可按「全曲當一關」）';
  for (var i = 0; i < w.levels.length; i++) {
    var l = w.levels[i], nm = String(l.name || '').trim();
    if (!nm) return '第 ' + (i + 1) + ' 關還沒有名稱';
    if (!(l.from >= 1 && l.to >= l.from && l.to <= n)) return '第 ' + (i + 1) + ' 關的小節範圍要在 1～' + n + '，而且「到」不小於「從」';
    if (l.to - l.from + 1 > 20) return '第 ' + (i + 1) + ' 關超過 20 小節，請再拆開（學生頁一次最多練 20 小節）';
  }
  var chk = OLM_SONGDB.check({ title: title, barBeats: w.conv.barBeats, tsNum: w.conv.ts[0], bars: w.conv.bars });
  return chk ? '樂譜轉換有問題：' + chk : '';
}
function toDoc(w, pub) {
  var c = w.conv, now = today(), part = w.score ? (w.score.lineList.filter(function (l) { return l.key === w.lineKey; })[0] || {}).label || '' : w.part || '';
  var d = { title: String(w.title).trim(), tsNum: c.ts[0], tsDen: c.ts[1], barBeats: c.barBeats, tempo: Math.round(num(w.tempo, 100)), bars: c.bars, levels: w.levels.map(function (l) { return { name: String(l.name).trim(), from: l.from, to: l.to }; }),
    published: !!pub, source: w.score ? 'musicxml' : (w.source || 'edit'), part: part, fileName: w.fileName || '', updated: now, created: w.created || now };
  if (w.id) d.id = w.id; return d;
}

/* ---------- 試聽 ---------- */
function stopAudio() {
  if (stopTimer) { clearTimeout(stopTimer); stopTimer = 0; }
  if (audio) { try { audio.close(); } catch (e) {} audio = null; }
}
function play(w, from, to) {
  stopAudio();
  var S = OLM_SONGS.SONGS, id = '__sgprev';
  S[id] = { id: id, title: 'preview', ts: w.conv.ts, barBeats: w.conv.barBeats, bars: w.conv.bars, presets: [] };
  var b; try { b = OLM_SONGS.build(id, from, to); } finally { delete S[id]; }
  var AC = g.AudioContext || g.webkitAudioContext; if (!AC) throw new Error('這個瀏覽器不能播放聲音');
  audio = new AC(); var bpm = num(w.tempo, 100), spb = 60 / bpm, t0 = audio.currentTime + 0.15;
  b.events.forEach(function (e) {
    var o = audio.createOscillator(), gn = audio.createGain(), t = t0 + e.beat * spb, d = Math.max(0.08, e.dur * spb * 0.92);
    o.type = 'triangle'; o.frequency.value = 440 * Math.pow(2, (e.midi - 69) / 12);
    gn.gain.setValueAtTime(0.0001, t); gn.gain.exponentialRampToValueAtTime(0.35, t + 0.02); gn.gain.setValueAtTime(0.3, t + d - 0.05); gn.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.connect(gn); gn.connect(audio.destination); o.start(t); o.stop(t + d + 0.02);
  });
  stopTimer = setTimeout(stopAudio, (b.totalBeats * spb + 1) * 1000);
}

/* ---------- 事件 ---------- */
function usedBy(id) { return ((X.A().data && X.A().data.tasks) || []).filter(function (t) { return t.song === id; }); }
function click(act, el) {
  var s = st(), w = s.wiz, id = el.dataset.id, v = el.dataset.v;
  function fail(e) { if (s.wiz) s.wiz.err = e.message || String(e); else s.err = e.message || String(e); X.rerender(); }
  switch (act) {
    case 'sgEdit': { var d = s.docs.filter(function (x) { return x.id === id; })[0]; if (!d) return; s.wiz = fromDoc(d); s.err = ''; return X.rerender(); }
    case 'sgCancel': stopAudio(); s.wiz = null; return X.rerender();
    case 'sgRefresh': readFields(); return X.rerender();
    case 'sgAuto': readFields(); w.maxBars = Math.max(2, Math.min(20, w.maxBars || 8)); w.levels = OLM_MXL.autoLevels(w.conv.bars, w.conv.marks, w.maxBars); return X.rerender();
    case 'sgLvAdd': { readFields(); var last = w.levels[w.levels.length - 1], from = last ? Math.min(last.to + 1, w.conv.bars.length) : 1; w.levels.push({ name: '第' + (w.levels.length + 1) + '關', from: from, to: Math.min(from + 7, w.conv.bars.length) }); return X.rerender(); }
    case 'sgLvDel': readFields(); w.levels.splice(+v, 1); return X.rerender();
    case 'sgLvAll': readFields(); w.levels = [{ name: '全曲', from: 1, to: Math.min(20, w.conv.bars.length) }]; if (w.conv.bars.length > 20) w.err = '全曲超過 20 小節，只放了前 20 小節，請再新增其他關'; return X.rerender();
    case 'sgStop': return stopAudio();
    case 'sgPlay': {
      readFields();
      try {
        if (v === 'all') play(w, 1, w.conv.bars.length);
        else { var l = w.levels[+v]; if (!l || !(l.from >= 1 && l.to >= l.from && l.to <= w.conv.bars.length)) throw new Error('這一關的小節範圍不對'); play(w, l.from, l.to); }
      } catch (e) { X.toast(e.message, 2500); }
      return;
    }
    case 'sgSave': {
      readFields(); var e = validate(w); if (e) { w.err = e; return X.rerender(); }
      var pub = v === 'pub';
      return X.AD().saveSong(toDoc(w, pub)).then(function () { stopAudio(); s.wiz = null; return reload(); }).then(function () { X.toast(pub ? '已發布 ✅ 現在可以在「指派每週任務」選這首歌' : '已存成草稿', 2800); X.rerender(); }, fail);
    }
    case 'sgPub': {
      var dd = s.docs.filter(function (x) { return x.id === id; })[0]; if (!dd) return;
      var to = dd.published === false;
      if (!to && usedBy(id).length) return X.toast('有 ' + usedBy(id).length + ' 個任務正在用這首歌，請先處理那些任務再取消發布', 3200);
      return X.AD().setSongPublished(id, to).then(reload).then(function () { X.toast(to ? '已發布 ✅' : '已取消發布', 1800); X.rerender(); }, fail);
    }
    case 'sgDel': {
      var d2 = s.docs.filter(function (x) { return x.id === id; })[0]; if (!d2) return;
      var u = usedBy(id); if (u.length) return X.toast('有 ' + u.length + ' 個任務正在用「' + d2.title + '」，請先刪除那些任務', 3200);
      return X.modal('刪除歌曲', '<p>確定刪除「' + esc(d2.title) + '」嗎？刪除後無法復原（可以重新上傳 MusicXML）。</p>', '確定刪除', function () { return X.AD().deleteSong(id).then(reload).then(function () { X.rerender(); }); });
    }
    case 'sgCopy': {
      var sg = OLM_SONGS.SONGS[id]; if (!sg) return;
      var doc = { id: id, title: sg.title, tsNum: sg.ts[0], tsDen: sg.ts[1], barBeats: sg.barBeats || sg.ts[0], tempo: sg.tempo || 100, bars: sg.bars.slice(), levels: (sg.presets || []).map(function (p) { return { name: p[0], from: p[1], to: p[2] }; }), published: true, source: 'builtin', part: '', fileName: '', updated: today(), created: today() };
      return X.AD().saveSong(doc).then(reload).then(function () { X.toast('已存到 Firebase ✅ 現在可以在這裡改關卡', 2500); X.rerender(); }, fail);
    }
  }
}
function change(ev) {
  var t = ev.target; if (!t || !t.id) return false;
  var s = st();
  if (t.id === 'sgFile') { var f = t.files && t.files[0]; if (f) { readFields(); onFile(f); } return true; }
  if ((t.id === 'sgLine' || t.id === 'sgOct' || t.id === 'sgExp') && s.wiz && s.wiz.score) {
    readFields(); var w = s.wiz;
    try { reconvert(w, true); } catch (e) { w.err = e.message; }
    X.rerender(); return true;
  }
  return false;
}

g.OPSongAdmin = { init: init, html: html, click: click, change: change, reload: reload, register: function (docs) { return OLM_SONGDB.register(docs); } };
})(window);
