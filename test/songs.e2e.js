/* 老師後台「🎼 樂譜」＋學生端讀歌曲 的端對端測試（Playwright 無頭 Chromium + 假 Firebase）。 執行：node songs.e2e.js */
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), { chromium } = require('playwright');
const ROOT = path.join(__dirname, '..');
const srv = http.createServer((q, r) => {
  let u = q.url.split('?')[0]; if (u === '/') u = '/index.html';
  const f = path.join(ROOT, u); if (!f.startsWith(ROOT) || !fs.existsSync(f)) { r.writeHead(404); return r.end('no'); }
  let b = fs.readFileSync(f);
  if (u.endsWith('.html')) b = Buffer.from(b.toString('utf8').replace(/<script src="core.js[^"]*"><\/script>/, m => '<script src="/test/fakefb.js"></script>' + m).replace('</body>', "<script>typeof OP_FAKE_SEED_ADMIN=='function'&&OP_FAKE_SEED_ADMIN();</script></body>"));
  r.writeHead(200, { 'content-type': u.endsWith('.html') ? 'text/html; charset=utf-8' : 'application/javascript; charset=utf-8' }); r.end(b);
});
let pass = 0, fail = 0; const ok = (c, m) => { if (c) pass++; else { fail++; console.log('✗ FAIL: ' + m); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  await new Promise(r => srv.listen(8792, r));
  const br = await chromium.launch(), ctx = await br.newContext(), pg = await ctx.newPage(), errs = [];
  pg.on('pageerror', e => errs.push(e.message));
  const B = 'http://localhost:8792/', txt = () => pg.evaluate(() => document.body.innerText);
  const db = () => pg.evaluate(() => JSON.parse(localStorage.getItem('fb_db') || '{}'));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'songs-e2e-'));

  // ===== 老師：登入 → 樂譜分頁 =====
  await pg.goto(B + 'admin.html');
  await pg.fill('#aPw', 'teacher123'); await pg.click('[data-act=adminLogin]');
  await pg.waitForSelector('[data-act=tab][data-v=songs]');
  await pg.click('[data-act=tab][data-v=songs]');
  await pg.waitForSelector('#sgFile', { state: 'attached' });
  let t = await txt();
  ok(t.includes('上傳 MusicXML') && t.includes('內建歌曲') && t.includes('豬之歌') && t.includes('Gloria'), '樂譜分頁：上傳按鈕與內建歌曲清單');

  // 壞檔
  const bad = path.join(tmp, 'bad.xml'); fs.writeFileSync(bad, '<html>nope');
  await pg.setInputFiles('#sgFile', bad); await sleep(400);
  ok((await txt()).includes('不是有效的 MusicXML'), '壞檔：顯示中文錯誤，不當掉');

  // 上傳範例
  await pg.setInputFiles('#sgFile', path.join(__dirname, 'fixtures/sample.musicxml'));
  await pg.waitForSelector('#sgTitle');
  ok(await pg.inputValue('#sgTitle') === '測試小曲', '歌名自動帶入');
  ok(await pg.inputValue('#sgTempo') === '96', '速度自動帶入 96');
  const lines = await pg.$$eval('#sgLine option', o => o.map(x => x.textContent));
  ok(lines.length === 2 && /Ocarina 1/.test(lines[0]), '聲部下拉：' + lines.join(' | '));
  ok((await pg.$$('.sgb')).length === 8, '預覽 8 小節');
  t = await txt(); ok(t.includes('和弦') && t.includes('反覆記號'), '警告顯示（和弦、反覆未展開）');
  const ranges0 = await pg.$$eval('[id^=sgf]', o => o.map(x => x.value));
  ok(ranges0.length === 2, '自動分關（每關最多 8 小節）：2 關：' + ranges0);

  // 手動調整：每關最多 3 小節 → 重新分關
  await pg.fill('#sgMax', '3'); await pg.click('[data-act=sgAuto]'); await sleep(200);
  const rng = () => pg.evaluate(() => [...document.querySelectorAll('[id^=sgf]')].map((f, i) => f.value + '-' + document.getElementById('sgt' + i).value).join());
  ok((await rng()) === '1-1,2-4,5-5,8-8', '每關最多 3 小節的分關：' + await rng());
  // 改關名與範圍、刪除一關
  await pg.fill('#sgn1', '主旋律'); await pg.fill('#sgt1', '5'); await pg.click('[data-act=sgLvDel][data-v="2"]'); await sleep(150);
  ok((await pg.$$eval('[id^=sgn]', o => o.map(x => x.value))).join() === '第1關　m1–1,主旋律,第4關　m8–8', '手動改關名、刪除一關');
  // 範圍錯誤要擋下
  await pg.fill('#sgt0', '99'); await pg.click('[data-act=sgSave][data-v=pub]'); await sleep(200);
  ok((await txt()).includes('小節範圍要在 1～8'), '關卡範圍超出會擋下');
  await pg.fill('#sgt0', '1'); await pg.click('[data-act=sgRefresh]'); await sleep(100);
  ok((await db()).songs === undefined, '還沒按發布前，資料庫沒有歌曲');
  // 試聽不會當掉
  await pg.click('[data-act=sgPlay][data-v=all]'); await sleep(200); await pg.click('[data-act=sgStop]');

  // 發布
  await pg.fill('#sgTitle', '測試小曲'); await pg.click('[data-act=sgSave][data-v=pub]');
  await pg.waitForSelector('[data-act=sgEdit]');
  let d = await db(); const ids = Object.keys(d.songs || {});
  ok(ids.length === 1, '發布後 Firestore 有 1 首歌');
  const song = d.songs[ids[0]];
  ok(song && song.published === true && song.bars.length === 8 && song.levels.length === 3 && song.barBeats === 4 && song.tempo === 96, '歌曲內容：已發布、8 小節、3 關、4 拍、速度 96');
  ok(song && song.levels[1].name === '主旋律' && song.levels[1].to === 5, '關卡名稱與範圍有存');
  ok(!Object.keys(song).some(k => Array.isArray(song[k]) && song[k].some(Array.isArray)), '沒有巢狀陣列（Firestore 不允許）');
  t = await txt(); ok(t.includes('測試小曲') && t.includes('已發布'), '清單顯示已發布');

  // 內建歌曲存到 Firebase
  await pg.click('[data-act=sgCopy][data-id=pigsong]'); await sleep(400);
  d = await db(); ok(d.songs.pigsong && d.songs.pigsong.bars.length === 94 && d.songs.pigsong.levels.length === 7 && d.songs.pigsong.published, '內建「豬之歌」可存到 Firebase（94 小節、7 關）');
  ok(await pg.evaluate(() => { try { return OLM_SONGS.build('pigsong', 1, 8).bars.length === 8; } catch (e) { return false; } }), '存到 Firebase 後歌曲仍可用');

  // 編輯既有歌曲（不重新上傳）：改關卡
  await pg.click('[data-act=sgEdit][data-id="' + ids[0] + '"]'); await pg.waitForSelector('#sgTitle');
  ok((await pg.$$('.sgb')).length === 8 && (await pg.inputValue('#sgn1')) === '主旋律', '編輯：載入既有關卡與預覽');
  await pg.fill('#sgn1', '主旋律 A'); await pg.click('[data-act=sgSave][data-v=pub]'); await pg.waitForSelector('[data-act=sgEdit]');
  ok((await db()).songs[ids[0]].levels[1].name === '主旋律 A', '編輯後存檔');

  // ===== 指派任務：選得到新歌 =====
  await pg.click('[data-act=tab][data-v=tasks]'); await pg.click('[data-act=newTask]'); await pg.waitForSelector('#tSong');
  const opts = await pg.$$eval('#tSong option', o => o.map(x => x.value));
  ok(opts.includes(ids[0]), '任務表單選得到新上傳的歌');
  await pg.selectOption('#tSong', ids[0]);
  await pg.evaluate(() => segFill());
  const segs = await pg.$$eval('#tSeg option', o => o.map(x => x.textContent));
  ok(segs.includes('主旋律 A'), '段落選單有剛設定的關卡：' + segs);
  await pg.selectOption('#tSeg', { label: '主旋律 A' }); await pg.evaluate(() => segPick());
  ok((await pg.inputValue('#tFrom')) === '2' && (await pg.inputValue('#tTo')) === '5', '選關卡自動填小節 2–5');
  await pg.fill('#tTitle', '測試小曲任務'); await pg.fill('#tTarget', '2'); await pg.click('[data-act=saveTask]'); await sleep(500);
  d = await db(); const tk = Object.values(d.tasks || {}).find(x => x.title === '測試小曲任務');
  ok(tk && tk.song === ids[0] && tk.from === 2 && tk.to === 5, '任務存好（升降記號／低八度的歌不會因舊的音符格式而存不了）：' + JSON.stringify(tk && [tk.song, tk.from, tk.to, tk.notes]));

  // 有任務使用中：不能刪除／取消發布
  await pg.click('[data-act=tab][data-v=songs]'); await pg.click('[data-act=sgDel][data-id="' + ids[0] + '"]'); await sleep(200);
  ok((await txt()).includes('個任務正在用'), '歌曲被任務使用中：擋下刪除');
  ok(!!(await db()).songs[ids[0]], '歌曲仍在');
  await pg.click('[data-act=sgPub][data-id="' + ids[0] + '"]'); await sleep(200);
  ok((await txt()).includes('請先處理那些任務'), '使用中的歌不能取消發布');

  // ===== 學生：登入後把已發布歌曲存進快取，樂譜頁讀得到 =====
  const sp = await ctx.newPage(); sp.on('pageerror', e => errs.push('student: ' + e.message));
  await sp.goto(B + 'index.html');
  await sp.click('[data-act=setMode][data-v=create]'); await sleep(100);
  await sp.fill('#fName', '小明'); await sp.fill('#fGroup', '鳳山分校'); await sp.fill('#fPw', 'abcd'); await sp.evaluate(() => { document.getElementById('fAck').checked = true; }); await sp.click('[data-act=register]');
  await sp.waitForFunction(() => document.body.innerText.includes('這週的練習任務'), null, { timeout: 8000 }).catch(async e => { console.log('DEBUG student:', (await sp.evaluate(() => document.body.innerText)).slice(0, 300), errs); throw e; });
  const cache = await sp.evaluate(() => JSON.parse(localStorage.getItem('op_songs_v1') || 'null'));
  ok(cache && cache.docs.some(x => x.id === ids[0]) && cache.docs.every(x => x.published === true), '學生端快取了已發布的歌');
  ok((await sp.evaluate(() => document.body.innerText)).includes('測試小曲任務'), '學生看得到任務');
  await sp.goto(B + 'song.html?song=' + ids[0]); await sleep(500);
  ok(await sp.evaluate(id => !!OLM_SONGS.SONGS[id] && OLM_SONGS.SONGS[id].presets.length === 3 && OLM_SONGS.SONGS[id].barBeats === 4, ids[0]), '樂譜練習頁載得到老師上傳的歌');
  ok(await sp.evaluate(id => { try { return OLM_SONGS.build(id, 2, 5).bars.length === 4; } catch (e) { return false; } }, ids[0]), '學生端可以 build 出 2–5 小節');

  ok(errs.length === 0, '沒有 JS 錯誤：' + errs.slice(0, 3).join(' / '));
  await br.close(); srv.close();
  console.log(fail ? fail + ' 項失敗' : '全部通過（' + pass + ' 項）'); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
