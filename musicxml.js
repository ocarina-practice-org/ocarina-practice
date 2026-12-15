/* 樂團課後練習｜MusicXML → 專案簡譜格式（musicxml.js，全域 OLM_MXL）
   用途：老師後台上傳 Sibelius（或其他軟體）匯出的 MusicXML（.musicxml／.xml／.mxl），轉成 songs.js 的曲譜格式：
     每小節一個字串，音符以空格分開：[#|b]度數[' 高八度 | , 低八度]:時值（拍數，♩=1）；休止 0:時值；延音線 ~
   音高規則（與 songs.js 相同）：1=C，譜面 C4（中央 C）＝「1」＝C5 實際音高（陶笛比譜面高一個八度）；可用 octShift 整體升降八度。
   流程：readFile → parseScore → convert（選聲部、展開反覆）→ autoLevels（自動分關）。 */
(function (g) {
'use strict';
var PCS = [0, 2, 4, 5, 7, 9, 11], STEP = { C: 1, D: 2, E: 3, F: 4, G: 5, A: 6, B: 7 };
var EPS = 1e-6;

function kids(el, tag) { var r = []; for (var c = el && el.firstElementChild; c; c = c.nextElementSibling) if (c.tagName === tag) r.push(c); return r; }
function kid(el, tag) { return kids(el, tag)[0] || null; }
function txt(el, tag) { var c = kid(el, tag); return c ? c.textContent.trim() : ''; }
function deep(el, tag) { var c = el && el.getElementsByTagName(tag)[0]; return c ? c.textContent.trim() : ''; }
function r6(x) { return Math.round(x * 1e6) / 1e6; }
function fmt(x) { return String(r6(x)); }

/* ---------- 讀檔：.musicxml／.xml 直接讀；.mxl 是 zip，先解壓 ---------- */
function decodeText(u8) {
  if (u8[0] === 0xFF && u8[1] === 0xFE) return new TextDecoder('utf-16le').decode(u8.subarray(2));
  if (u8[0] === 0xFE && u8[1] === 0xFF) return new TextDecoder('utf-16be').decode(u8.subarray(2));
  return new TextDecoder('utf-8').decode(u8);
}
function zipEntries(buf) {
  var u8 = new Uint8Array(buf), dv = new DataView(buf), i = u8.length - 22;
  for (; i >= 0; i--) if (dv.getUint32(i, true) === 0x06054b50) break;
  if (i < 0) throw new Error('這不是有效的 .mxl 檔案');
  var n = dv.getUint16(i + 10, true), p = dv.getUint32(i + 16, true), out = {};
  for (var k = 0; k < n; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    var method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true), el = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), lho = dv.getUint32(p + 42, true);
    var name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nl));
    p += 46 + nl + el + cl;
    var start = lho + 30 + dv.getUint16(lho + 26, true) + dv.getUint16(lho + 28, true);
    out[name] = { method: method, raw: u8.subarray(start, start + csize) };
  }
  return out;
}
function inflateRaw(raw) {
  if (typeof DecompressionStream === 'undefined') return Promise.reject(new Error('這個瀏覽器無法解壓 .mxl，請在 Sibelius 匯出未壓縮的 .musicxml'));
  var s = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Response(s).arrayBuffer().then(function (b) { return new Uint8Array(b); });
}
function entryBytes(e) { return e.method === 0 ? Promise.resolve(e.raw) : inflateRaw(e.raw); }
/* 回傳 Promise<string>（MusicXML 文字） */
function readFile(buf, fileName) {
  var u8 = new Uint8Array(buf);
  if (!(u8[0] === 0x50 && u8[1] === 0x4B)) return Promise.resolve(decodeText(u8));   // 不是 zip
  var files = zipEntries(buf), names = Object.keys(files), root = null;
  return (files['META-INF/container.xml'] ? entryBytes(files['META-INF/container.xml']).then(function (b) {
    var d = new DOMParser().parseFromString(decodeText(b), 'application/xml'), rf = d.getElementsByTagName('rootfile')[0];
    root = rf && rf.getAttribute('full-path');
  }) : Promise.resolve()).then(function () {
    if (!root || !files[root]) root = names.filter(function (n) { return !/^META-INF\//.test(n) && /\.(xml|musicxml)$/i.test(n); })[0];
    if (!root) throw new Error('.mxl 裡面找不到樂譜（' + (fileName || '') + '）');
    return entryBytes(files[root]).then(decodeText);
  });
}

/* ---------- 解析 ---------- */
function bpmOf(sound, metro) {
  if (sound && sound.getAttribute('tempo')) { var t = parseFloat(sound.getAttribute('tempo')); if (t > 0) return t; }
  if (metro) {
    var pm = parseFloat(deep(metro, 'per-minute')), unit = deep(metro, 'beat-unit'), dots = metro.getElementsByTagName('beat-unit-dot').length;
    var U = { whole: 4, half: 2, quarter: 1, eighth: 0.5, '16th': 0.25 }[unit];
    if (pm > 0 && U) return pm * U * (dots ? 1.5 : 1);
  }
  return 0;
}
function parseScore(text) {
  var doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('這個檔案不是有效的 MusicXML，無法讀取');
  var root = doc.documentElement;
  if (root.tagName === 'score-timewise') throw new Error('這是 score-timewise 格式，請在 Sibelius 以「MusicXML」匯出（一般預設就是 partwise）');
  if (root.tagName !== 'score-partwise') throw new Error('這不是 MusicXML 樂譜檔');
  var work = kid(root, 'work');
  var title = (work && txt(work, 'work-title')) || txt(root, 'movement-title') || '';
  var names = {};
  kids(kid(root, 'part-list'), 'score-part').forEach(function (sp) { names[sp.getAttribute('id')] = txt(sp, 'part-name') || deep(sp, 'instrument-name') || sp.getAttribute('id'); });

  var S = { title: title, measures: [], lines: {}, lineList: [], tempo: 0, warnings: [], hasRepeat: false, partNames: names };
  var parts = kids(root, 'part');
  if (!parts.length) throw new Error('樂譜裡沒有任何聲部');

  parts.forEach(function (part, pi) {
    var pid = part.getAttribute('id'), divisions = 1, beats = 4, beatType = 4, curEnding = null, prevTime = '';
    kids(part, 'measure').forEach(function (me, mi) {
      var M = S.measures[mi]; if (!M) M = S.measures[mi] = { number: me.getAttribute('number') || String(mi + 1), implicit: me.getAttribute('implicit') === 'yes', expLen: 4, rehearsal: '', doubleAfter: false, repeatFwd: false, repeatBwd: false, times: 2, endingNums: null, timeChange: false, tempoChange: false };
      var pos = 0, lastOn = 0, clearEnding = false;
      for (var c = me.firstElementChild; c; c = c.nextElementSibling) {
        var tg = c.tagName;
        if (tg === 'attributes') {
          var dv = parseFloat(txt(c, 'divisions')); if (dv > 0) divisions = dv;
          var tm = kid(c, 'time');
          if (tm) {
            var b = txt(tm, 'beats'), bt = txt(tm, 'beat-type');
            if (/^\d+$/.test(b) && /^\d+$/.test(bt)) { beats = +b; beatType = +bt; }
            else if (b) S.warnings.push('第 ' + M.number + ' 小節的拍號（' + b + '/' + bt + '）不是一般拍號，已略過');
            if (tm.getAttribute('symbol') === 'common') { beats = 4; beatType = 4; } else if (tm.getAttribute('symbol') === 'cut') { beats = 2; beatType = 2; }
            var key = beats + '/' + beatType;
            if (prevTime && prevTime !== key && pi === 0) M.timeChange = true;
            prevTime = key;
          }
        } else if (tg === 'direction') {
          kids(c, 'direction-type').forEach(function (dt) {
            var rh = kid(dt, 'rehearsal'); if (rh && rh.textContent.trim()) M.rehearsal = M.rehearsal || rh.textContent.trim();
            var mt = kid(dt, 'metronome'), v = bpmOf(null, mt);
            if (v) { if (!S.tempo) S.tempo = v; else if (mi > 0) M.tempoChange = true; }
          });
          var sd = kid(c, 'sound'), v2 = bpmOf(sd, null);
          if (v2 && !S.tempo) S.tempo = v2;
          if (sd && (sd.getAttribute('dacapo') || sd.getAttribute('dalsegno') || sd.getAttribute('tocoda') || sd.getAttribute('fine'))) S.warnings.push('第 ' + M.number + ' 小節有 D.C.／D.S.／Coda／Fine 記號，這類跳躍反覆目前不會自動展開，請自行確認小節順序');
        } else if (tg === 'sound') {
          var v3 = bpmOf(c, null); if (v3 && !S.tempo) S.tempo = v3;
        } else if (tg === 'backup') { pos -= parseFloat(txt(c, 'duration')) || 0;
        } else if (tg === 'forward') { pos += parseFloat(txt(c, 'duration')) || 0;
        } else if (tg === 'barline') {
          var loc = c.getAttribute('location') || 'right', st = txt(c, 'bar-style'), rp = kid(c, 'repeat'), en = kid(c, 'ending');
          if (rp) {
            if (rp.getAttribute('direction') === 'forward') M.repeatFwd = true;
            else { M.repeatBwd = true; var tt = parseInt(rp.getAttribute('times'), 10); if (tt > 1) M.times = tt; }
            S.hasRepeat = true;
          }
          if (en) {
            var ty = en.getAttribute('type'), nums = String(en.getAttribute('number') || '').split(/[,\s]+/).map(Number).filter(function (x) { return x > 0; });
            if (ty === 'start') curEnding = nums.length ? nums : [1];
            else if (ty === 'stop' || ty === 'discontinue') clearEnding = true;
            S.hasRepeat = true;
          }
          if (loc === 'right' && /^(light-light|light-heavy|heavy-light|heavy-heavy)$/.test(st) && !rp) M.doubleAfter = true;
        } else if (tg === 'note') {
          if (kid(c, 'grace') || kid(c, 'cue')) continue;
          var isChord = !!kid(c, 'chord'), du = parseFloat(txt(c, 'duration')) || 0, rest = !!kid(c, 'rest');
          var on = isChord ? lastOn : pos;
          if (!isChord) { lastOn = pos; pos += du; }
          var staff = txt(c, 'staff') || '1', voice = txt(c, 'voice') || '1', lk = pid + '|' + staff + '|' + voice;
          var L = S.lines[lk];
          if (!L) { L = S.lines[lk] = { key: lk, partId: pid, partName: names[pid] || pid, staff: staff, voice: voice, notes: 0, ms: [] }; S.lineList.push(L); }
          var ev = { on: on / divisions, dur: du / divisions, rest: rest };
          if (!rest) {
            var pt = kid(c, 'pitch');
            if (!pt) continue;                                   // 無音高打擊樂等：略過
            ev.step = txt(pt, 'step'); ev.alter = Math.round(parseFloat(txt(pt, 'alter')) || 0); ev.octave = parseInt(txt(pt, 'octave'), 10);
            ev.tie = kids(c, 'tie').some(function (t) { return t.getAttribute('type') === 'start'; });
            if (!(ev.step in STEP) || isNaN(ev.octave)) continue;
            L.notes++;
          }
          (L.ms[mi] = L.ms[mi] || []).push(ev);
        }
      }
      if (pi === 0) M.expLen = beats * 4 / beatType;
      if (M.endingNums == null && curEnding) M.endingNums = curEnding.slice();
      if (clearEnding) curEnding = null;
    });
  });
  S.lineList = S.lineList.filter(function (L) { return L.notes > 0; });
  if (!S.lineList.length) throw new Error('樂譜裡找不到可轉換的旋律音符');
  S.lineList.forEach(function (L) {                              // 音高種類：單音反覆的節奏線種類少，預設不要選它
    var seen = {}; L.ms.forEach(function (arr) { (arr || []).forEach(function (e) { if (!e.rest) seen[e.step + e.alter + e.octave] = 1; }); });
    L.kinds = Object.keys(seen).length;
  });
  S.lineList.forEach(function (L) {
    var multiStaff = S.lineList.some(function (o) { return o.partId === L.partId && o.staff !== L.staff; });
    var multiVoice = S.lineList.some(function (o) { return o.partId === L.partId && o.staff === L.staff && o.voice !== L.voice; });
    L.label = L.partName + (multiStaff ? '・譜表' + L.staff : '') + (multiVoice ? '・聲部' + L.voice : '') + '（' + L.notes + ' 個音，' + L.kinds + ' 種音高）';
  });
  return S;
}

/* ---------- 反覆展開 ---------- */
function playOrder(ms) {
  var order = [], n = ms.length, i = 0, loopStart = 0, pass = 0, jumped = false, guard = 0, prevEnd = false;
  while (i < n && guard++ < 20000) {
    var m = ms[i];
    if (prevEnd && !m.endingNums) { pass = 0; loopStart = i; }
    prevEnd = !!m.endingNums;
    if (m.repeatFwd && !(jumped && i === loopStart)) { loopStart = i; pass = 0; }
    jumped = false;
    var inc = !m.endingNums || m.endingNums.indexOf(pass + 1) >= 0;
    if (inc) order.push(i);
    if (inc && m.repeatBwd) {
      if (pass + 1 < (m.times || 2)) { pass++; i = loopStart; jumped = true; continue; }
      pass = 0; loopStart = i + 1;
    }
    i++;
  }
  return order;
}

/* ---------- 音高 → 簡譜字串 ---------- */
function pitchStr(step, alter, octave, octShift) {
  var deg = STEP[step], acc = alter;
  if (Math.abs(acc) > 1) {                                       // 重升重降：改成同音高的單升或本位
    var m = ((PCS[deg - 1] + acc) % 12 + 12) % 12, base = Math.floor((PCS[deg - 1] + acc) / 12), hit = -1;
    for (var d = 0; d < 7; d++) if (PCS[d] === m) { hit = d; acc = 0; break; }
    if (hit < 0) for (d = 0; d < 7; d++) if (PCS[d] + 1 === m) { hit = d; acc = 1; break; }
    deg = hit + 1; octave += base;
  }
  var oct = octave - 4 + (octShift || 0), s = (acc > 0 ? '#' : acc < 0 ? 'b' : '') + deg;
  for (var k = 0; k < Math.abs(oct); k++) s += oct > 0 ? "'" : ',';
  return s;
}
function midiOf(ev, octShift) {
  var oct = ev.octave - 4 + (octShift || 0);
  return 72 + 12 * oct + PCS[STEP[ev.step] - 1] + ev.alter;
}

/* ---------- 轉換一條聲部 ----------
   opts: { octShift（整體升降八度，預設 0）, expand（展開反覆，預設 false） }
   回傳 { bars, barBeats, ts:[n,d], tempo, marks:[{bar（0 起算，新的一段從這小節開始）, why}], warnings, errors, range:{lo,hi}, order } */
function convert(S, lineKey, opts) {
  opts = opts || {};
  var L = S.lines[lineKey]; if (!L) throw new Error('找不到這個聲部');
  var octShift = opts.octShift | 0, order = [], n = S.measures.length, i;
  if (opts.expand) order = playOrder(S.measures); else for (i = 0; i < n; i++) order.push(i);
  var out = { bars: [], marks: [], warnings: S.warnings.slice(), errors: [], order: order, range: { lo: 999, hi: -999 }, tempo: Math.round(S.tempo) || 0 };
  var lens = {}, chordWarn = 0, overlapWarn = 0, padWarn = 0;
  order.forEach(function (mi, oi) {
    var M = S.measures[mi], evs = (L.ms[mi] || []).slice(), expLen = M.expLen;
    evs.sort(function (a, b) { return a.on - b.on || (a.rest ? 1 : 0) - (b.rest ? 1 : 0); });
    var end0 = 0; evs.forEach(function (e) { end0 = Math.max(end0, e.on + e.dur); });
    var shift = 0;
    if (oi === 0 && end0 < expLen - EPS && (M.implicit || end0 > 0)) shift = expLen - end0;   // 弱起小節：前面補休止
    var byOn = [];                                           // 和弦：同一時刻只取最高音
    evs.forEach(function (e) {
      var last = byOn[byOn.length - 1];
      if (last && !e.rest && !last.rest && Math.abs(last.on - e.on) < EPS) { chordWarn++; if (midiOf(e, octShift) > midiOf(last, octShift)) byOn[byOn.length - 1] = e; }
      else byOn.push(e);
    });
    evs = byOn;
    var cur = 0, toks = [];
    function push(rest, p, dur, tie) {
      if (dur <= EPS) return;
      var t = toks[toks.length - 1];
      if (rest && t && t.rest) { t.dur += dur; return; }
      toks.push({ rest: rest, p: p, dur: dur, tie: tie });
    }
    if (shift > EPS) { push(true, '0', shift); cur = shift; }
    evs.forEach(function (e) {
      var on = e.on + shift;
      if (on < cur - EPS) { overlapWarn++; return; }
      if (on > cur + EPS) { push(true, '0', on - cur); cur = on; }
      var dur = Math.min(e.dur, Math.max(0, expLen - cur));
      if (e.rest) push(true, '0', dur);
      else {
        push(false, pitchStr(e.step, e.alter, e.octave, octShift), dur, e.tie);
        var mm = midiOf(e, octShift); out.range.lo = Math.min(out.range.lo, mm); out.range.hi = Math.max(out.range.hi, mm);
      }
      cur += dur;
    });
    if (cur < expLen - EPS) { if (oi > 0 || shift === 0) padWarn++; push(true, '0', expLen - cur); }
    // 時值取 6 位小數；把誤差補在最後一個音上，讓每小節拍數剛好
    var sum = 0; toks.forEach(function (t) { t.dur = r6(t.dur); sum += t.dur; });
    var diff = r6(expLen - sum);
    if (toks.length && diff !== 0 && Math.abs(diff) < 1e-3) {      // 誤差補在最後一個「不是整齊拍數」的音上（三連音）；找不到就補最後一個
      var tk = toks[toks.length - 1];
      for (var q = toks.length - 1; q >= 0; q--) if (Math.abs(toks[q].dur * 4 - Math.round(toks[q].dur * 4)) > 1e-3) { tk = toks[q]; break; }
      tk.dur = r6(tk.dur + diff);
    }
    out.bars.push(toks.map(function (t) { return t.p + ':' + fmt(t.dur) + (t.tie && !t.rest ? '~' : ''); }).join(' '));
    lens[r6(expLen)] = 1;
    // 分關線索
    var why = [];
    if (M.rehearsal) why.push('排練記號 ' + M.rehearsal);
    if (M.repeatFwd) why.push('反覆開始');
    if (M.timeChange) why.push('拍號改變');
    if (M.tempoChange) why.push('速度改變');
    if (oi > 0) { var pm = S.measures[order[oi - 1]]; if (pm.doubleAfter) why.push('雙小節線'); if (pm.repeatBwd) why.push('反覆結束'); }
    if (why.length && oi > 0) out.marks.push({ bar: oi, why: why.join('、') });
  });
  var lk = Object.keys(lens);
  if (lk.length > 1) out.errors.push('這首歌的拍號中途有改變（每小節拍數不同），目前還不支援；請在 Sibelius 把拍號統一，或拆成兩首匯出');
  var bb = lk.length ? +lk[0] : 4; out.barBeats = bb;
  out.ts = [bb, 4];
  if (chordWarn) out.warnings.push('這個聲部有和弦，每處只取最高音（共略過 ' + chordWarn + ' 個和弦音）');
  if (overlapWarn) out.warnings.push('有 ' + overlapWarn + ' 個音與前一個音時間重疊，已略過');
  if (padWarn) out.warnings.push('有 ' + padWarn + ' 個小節拍數不足，已在後面補休止');
  if (out.range.lo === 999) out.errors.push('這個聲部沒有任何音符');
  if (!opts.expand && S.hasRepeat) out.warnings.push('樂譜有反覆記號，目前「沒有」展開；若學生要照反覆吹，請勾選「展開反覆記號」');
  return out;
}

/* ---------- 自動分關 ----------
   依序：排練記號／雙小節線／反覆記號／拍號改變 → 分段；連續 2 小節以上的整小節休止（及前後的休止）→ 略過；
   太長的段落平均切開（盡量切在樂句結尾）。回傳 [{name, from, to}]（小節編號從 1 起算） */
function isRestBar(s) { return s.split(/\s+/).every(function (t) { return t.charAt(0) === '0' && t.charAt(1) === ':'; }); }
function phraseEnd(s) {
  var t = s.split(/\s+/); var last = t[t.length - 1], d = parseFloat(last.split(':')[1]) || 0;
  return last.charAt(0) === '0' || d >= 2;
}
function autoLevels(bars, marks, maxBars) {
  maxBars = Math.max(2, Math.min(20, Math.floor(maxBars) || 8));
  var n = bars.length, rest = bars.map(isRestBar), cut = {}, excl = {}, i;
  (marks || []).forEach(function (m) { cut[m.bar] = 1; });
  // 連續休止：開頭／結尾的休止、中間連續 2 小節以上的休止 → 排除並當作分段點
  for (i = 0; i < n;) {
    if (!rest[i]) { i++; continue; }
    var j = i; while (j < n && rest[j]) j++;
    if (i === 0 || j === n || j - i >= 2) { for (var k = i; k < j; k++) excl[k] = 1; cut[j] = 1; }
    i = j;
  }
  var segs = [], s = -1;
  for (i = 0; i < n; i++) {
    if (excl[i]) { if (s >= 0) { segs.push([s, i - 1]); s = -1; } continue; }
    if (s < 0) s = i; else if (cut[i]) { segs.push([s, i - 1]); s = i; }
  }
  if (s >= 0) segs.push([s, n - 1]);
  // 只有 1 小節的段落（例如弱起小節）：併入前一段，放不下就併入下一段（兩段要相連、合起來不超過上限）
  var merged = [];
  segs.forEach(function (sg) {
    var p = merged[merged.length - 1];
    if (p && sg[1] === sg[0] && p[1] + 1 === sg[0] && sg[1] - p[0] + 1 <= maxBars) p[1] = sg[1]; else merged.push(sg.slice());
  });
  for (i = 0; i < merged.length - 1; i++) {
    var a = merged[i], b = merged[i + 1];
    if (a[1] === a[0] && a[1] + 1 === b[0] && b[1] - a[0] + 1 <= maxBars) { b[0] = a[0]; merged.splice(i, 1); i--; }
  }
  var out = [];
  merged.forEach(function (sg) {
    var len = sg[1] - sg[0] + 1, parts = Math.ceil(len / maxBars), base = Math.floor(len / parts), extra = len % parts;
    var ideal = [], acc = sg[0] - 1, p;                         // 理想的每關結尾（平均切）
    for (p = 0; p < parts; p++) { acc += base + (p < extra ? 1 : 0); ideal.push(acc); }
    var ends = ideal.slice(), from = sg[0], ok = true;
    for (p = 0; p < parts - 1; p++) {                            // 每個切點各自在 ±1 小節內找樂句結尾（不累積誤差）
      var to = ideal[p], best = to;
      if (!phraseEnd(bars[to])) [-1, 1].forEach(function (dlt) { var c = to + dlt; if (best === to && c >= from && c < sg[1] && c - from + 1 <= maxBars && phraseEnd(bars[c])) best = c; });
      ends[p] = best; from = best + 1;
    }
    ends[parts - 1] = sg[1];                                     // 最後一關一定收在段落結尾，不會漏小節
    if (sg[1] - from + 1 > maxBars) ends = ideal;                // 調整後最後一關太長：退回平均切
    from = sg[0];
    ends.forEach(function (e) { out.push({ from: from + 1, to: e + 1 }); from = e + 1; });
  });
  return out.map(function (l, k) { l.name = '第' + (k + 1) + '關　m' + l.from + '–' + l.to; return l; });
}

g.OLM_MXL = { readFile: readFile, parseScore: parseScore, convert: convert, autoLevels: autoLevels, playOrder: playOrder, pitchStr: pitchStr };
})(typeof window !== 'undefined' ? window : globalThis);
