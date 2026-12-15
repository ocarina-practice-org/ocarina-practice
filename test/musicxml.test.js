/* MusicXML 轉換測試：在無頭 Chromium（需要 DOMParser）裡跑。 執行：node musicxml.test.js */
const { chromium } = require('playwright'), fs = require('fs'), path = require('path'), zlib = require('zlib');
const R = path.join(__dirname, '..'); let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('✗ FAIL: ' + m); } };
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), m + '\n   got  ' + JSON.stringify(a) + '\n   want ' + JSON.stringify(b));
function makeMxl(xml) {   // 手工做一個最小 zip（deflate），驗證 .mxl 解壓
  const crc = (b) => { let c, t = [], x = 0xFFFFFFFF; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } for (const v of b) x = t[(x ^ v) & 255] ^ (x >>> 8); return (x ^ 0xFFFFFFFF) >>> 0; };
  const files = [['META-INF/container.xml', '<?xml version="1.0"?><container><rootfiles><rootfile full-path="score.xml"/></rootfiles></container>'], ['score.xml', xml]];
  let loc = [], cen = [], off = 0;
  for (const [name, text] of files) {
    const raw = Buffer.from(text), def = zlib.deflateRawSync(raw), nm = Buffer.from(name), c = crc(raw);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8); h.writeUInt32LE(c, 14); h.writeUInt32LE(def.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(nm.length, 26);
    loc.push(h, nm, def);
    const e = Buffer.alloc(46); e.writeUInt32LE(0x02014b50, 0); e.writeUInt16LE(20, 4); e.writeUInt16LE(20, 6); e.writeUInt16LE(8, 10); e.writeUInt32LE(c, 16); e.writeUInt32LE(def.length, 20); e.writeUInt32LE(raw.length, 24); e.writeUInt16LE(nm.length, 28); e.writeUInt32LE(off, 42);
    cen.push(e, nm); off += 30 + nm.length + def.length;
  }
  const cb = Buffer.concat(cen), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(2, 8); end.writeUInt16LE(2, 10); end.writeUInt32LE(cb.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...loc, cb, end]);
}
(async () => {
  const br = await chromium.launch(), pg = await br.newPage();
  await pg.setContent('<html></html>');
  for (const f of ['songs.js', 'gloria-songs.js', 'pig-songs.js', 'musicxml.js', 'songdb.js']) await pg.addScriptTag({ path: path.join(R, f) });
  const xml = fs.readFileSync(path.join(__dirname, 'fixtures/sample.musicxml'), 'utf8');
  const run = (fn, arg) => pg.evaluate(fn, arg);

  const S = await run(x => { const s = OLM_MXL.parseScore(x); return { title: s.title, tempo: s.tempo, keys: s.lineList.map(l => l.key), label: s.lineList[0].label, hasRepeat: s.hasRepeat }; }, xml);
  eq(S.title, '測試小曲', '歌名'); eq(S.tempo, 96, '速度'); ok(S.hasRepeat, '偵測到反覆記號');
  eq(S.keys, ['P1|1|1', 'P2|1|1'], '兩個聲部'); ok(/Ocarina 1/.test(S.label), '聲部名稱：' + S.label);

  const C = await run(x => OLM_MXL.convert(OLM_MXL.parseScore(x), 'P1|1|1', {}), xml);
  eq(C.bars, ['0:3 5:1', '1:2~ 1:1 b7:1', "#4':0.5 3':0.5 2':1 0:1 6,:1", '3:1 3:1 3:2', '5:1 0:3', '0:4', '0:4', '2:4'],
     '8 小節的簡譜字串（弱起補休止、延音線、b7、#4\'、低八度、和弦取最高音、整小節休止）');
  eq(C.barBeats, 4, '每小節 4 拍'); eq(C.tempo, 96, '速度 96'); eq(C.range, { lo: 69, hi: 90 }, '音域（A4＝69…F#6＝90）');
  eq(C.errors, [], '沒有錯誤'); ok(C.warnings.some(w => /和弦/.test(w)), '和弦警告'); ok(C.warnings.some(w => /反覆記號/.test(w)), '反覆未展開的提醒');
  eq(C.marks.map(m => m.bar + ' ' + m.why), ['1 排練記號 A、反覆開始', '3 反覆結束', '4 雙小節線'], '分關線索');

  // 用 songs.js 的 build 驗證每小節拍數剛好
  const B = await run(x => { const c = OLM_MXL.convert(OLM_MXL.parseScore(x), 'P1|1|1', {}); OLM_SONGS.SONGS.t = { id: 't', title: 't', ts: [4, 4], barBeats: c.barBeats, bars: c.bars, presets: [] }; const b = OLM_SONGS.build('t', 1, c.bars.length); return [b.bars.length, b.totalBeats, b.events.length, b.events[1].dur]; }, xml);
  eq(B, [8, 32, 12, 3], 'build 通過：8 小節、32 拍、延音線合併（C 3 拍）');

  const O = await run(x => { const s = OLM_MXL.parseScore(x); return [OLM_MXL.convert(s, 'P1|1|1', { octShift: 1 }).bars[1], OLM_MXL.convert(s, 'P1|1|1', { expand: true }).order]; }, xml);
  eq(O[0], "1':2~ 1':1 b7':1", '整體升八度'); eq(O[1], [0, 1, 2, 1, 2, 4, 5, 6, 7], '展開反覆（第 1 次結尾 m2 → 回 m1 → 第 2 次結尾 m3 被跳過）');
  const O2 = await run(x => OLM_MXL.convert(OLM_MXL.parseScore(x), 'P1|1|1', { expand: true }).bars.length, xml);
  ok(O2 >= 9, '展開後小節變多');

  const L = await run(x => { const c = OLM_MXL.convert(OLM_MXL.parseScore(x), 'P1|1|1', {}); return [OLM_MXL.autoLevels(c.bars, c.marks, 8), OLM_MXL.autoLevels(c.bars, c.marks, 3)]; }, xml);
  eq(L[0].map(l => [l.from, l.to]), [[1, 5], [8, 8]], '自動分關：長休止（m6–7）被略過，弱起小節併入下一段');
  eq(L[1].map(l => [l.from, l.to]), [[1, 1], [2, 4], [5, 5], [8, 8]], '每關最多 3 小節');

  // 長曲：32 小節無記號 → 每關最多 8 小節，平均切成 4 關
  const L2 = await run(() => { const bars = []; for (let i = 0; i < 32; i++) bars.push('1:1 2:1 3:1 4:1'); return OLM_MXL.autoLevels(bars, [], 8).map(l => [l.from, l.to]); });
  eq(L2, [[1, 8], [9, 16], [17, 24], [25, 32]], '32 小節切 4 關'); 
  const L3 = await run(() => { const bars = []; for (let i = 0; i < 20; i++) bars.push('1:1 2:1 3:1 4:1'); return OLM_MXL.autoLevels(bars, [], 8).map(l => [l.from, l.to]); });
  ok(L3.length === 3 && L3.every(l => l[1] - l[0] + 1 <= 8) && L3[0][0] === 1 && L3[2][1] === 20, '20 小節切 3 關、每關 ≤ 8、頭尾對得上：' + JSON.stringify(L3));

  // 三連音與 6/8、重升
  const T = `<?xml version="1.0"?><score-partwise><part-list><score-part id="P1"><part-name>x</part-name></score-part></part-list><part id="P1">
   <measure number="1"><attributes><divisions>3</divisions><time><beats>3</beats><beat-type>4</beat-type></time></attributes>
    <note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration></note><note><pitch><step>D</step><octave>4</octave></pitch><duration>1</duration></note><note><pitch><step>E</step><octave>4</octave></pitch><duration>1</duration></note>
    <note><pitch><step>F</step><alter>2</alter><octave>4</octave></pitch><duration>6</duration></note></measure>
   <measure number="2"><note><rest measure="yes"/><duration>9</duration></note></measure></part></score-partwise>`;
  const TR = await run(x => { const c = OLM_MXL.convert(OLM_MXL.parseScore(x), 'P1|1|1', {}); OLM_SONGS.SONGS.t3 = { id: 't3', title: 't', ts: [3, 4], barBeats: c.barBeats, bars: c.bars, presets: [] }; OLM_SONGS.build('t3', 1, c.bars.length); return [c.bars, c.barBeats, c.errors]; }, T);
  eq(TR[0][0], '1:0.333333 2:0.333333 3:0.333334 5:2', '三連音（時值補齊到整拍）；F## 改寫成 5（G）'); eq(TR[1], 3, '3/4 每小節 3 拍');

  // 拍號中途改變 → 錯誤
  const TS = T.replace('<measure number="2">', '<measure number="2"><attributes><time><beats>4</beats><beat-type>4</beat-type></time></attributes>').replace('<duration>9</duration>', '<duration>12</duration>');
  const TE = await run(x => OLM_MXL.convert(OLM_MXL.parseScore(x), 'P1|1|1', {}).errors, TS);
  ok(TE.length === 1 && /拍號/.test(TE[0]), '拍號中途改變會報錯：' + TE);

  // 壞檔與 .mxl
  const E1 = await run(() => { try { OLM_MXL.parseScore('<html>'); } catch (e) { return e.message; } });
  ok(/MusicXML/.test(E1), '壞檔提示：' + E1);
  const E2 = await run(() => { try { OLM_MXL.parseScore('<score-timewise/>'); } catch (e) { return e.message; } });
  ok(/timewise/.test(E2), 'timewise 提示');
  const mxl = makeMxl(xml);
  const M = await run(async b64 => { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); const t = await OLM_MXL.readFile(u.buffer, 'x.mxl'); return OLM_MXL.parseScore(t).title; }, mxl.toString('base64'));
  eq(M, '測試小曲', '.mxl（zip）能解壓讀取');
  const PL = await run(b64 => { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return OLM_MXL.readFile(u.buffer, 'x.musicxml').then(t => t.length); }, Buffer.from(xml).toString('base64'));
  ok(PL > 1000, '純文字 .musicxml 直接讀');

  // songdb：登錄、草稿不登錄、壞資料被擋
  const D = await run(() => {
    const docs = [{ id: 'a1', title: '甲', tsNum: 4, tsDen: 4, barBeats: 4, bars: ['1:4', '2:2 3:2'], levels: [{ name: '一', from: 1, to: 2 }], published: true },
                  { id: 'a2', title: '草稿', tsNum: 4, tsDen: 4, barBeats: 4, bars: ['1:4'], published: false },
                  { id: 'a3', title: '壞', tsNum: 4, tsDen: 4, barBeats: 4, bars: ['1:3'], published: true }];
    const bad = OLM_SONGDB.register(docs); const k = Object.keys(OLM_SONGS.SONGS).filter(x => /^a/.test(x));
    const bad2 = OLM_SONGDB.register(docs, { drafts: true }); const k2 = Object.keys(OLM_SONGS.SONGS).filter(x => /^a/.test(x));
    OLM_SONGDB.register([]); const k3 = Object.keys(OLM_SONGS.SONGS).filter(x => /^a/.test(x));
    return [k, bad.length, k2, k3, OLM_SONGS.SONGS.pigsong ? 1 : 0];
  });
  eq(D, [['a1'], 1, ['a1', 'a2'], [], 1], 'songdb：只登錄已發布且正確的；撤掉後內建歌曲還在');
  await br.close();
  console.log(fail ? fail + ' 項失敗' : '全部通過（' + pass + ' 項）'); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
