/* 陶笛回家練習｜上課請假與補課的共用小工具（class-core.js，全域 OPClass）
   純函式，學生頁和老師後台都用。時間一律用台北時間（UTC+8）；
   每個上課時段（sessions）存 date（YYYY-MM-DD）、time（HH:MM）和 atMs（開始時間的毫秒數，給規則比時間用）。
   規則（要和 firestore.rules 一致）：
   · 請假：上課開始前 leaveHrs 小時（12 或 24，每個時段各自設定）之前
   · 補課：請假之後，補到「請假那堂課」之後 31 天內任何一間教室的上課時段；上課前 1 小時前可預約
   · 取消請假／取消補課：和請假同一個截止時間；已預約補課就不能單獨取消請假 */
(function (g) {
'use strict';
var ROOMS = ['高雄本校', '港和分校', '里港分校', '屏東分校'];
var HOUR = 3600000, DAY = 86400000, MAKEUP_DAYS = 31, BOOK_CLOSE_HRS = 1;

/* '2026-12-05' + '14:00' → 台北時間的毫秒數 */
function atMsOf(date, time) {
  var d = String(date || '').split('-').map(Number), t = String(time || '').split(':').map(Number);
  if (d.length !== 3 || d.some(isNaN) || t.length < 2 || t.some(isNaN)) return NaN;
  return Date.UTC(d[0], d[1] - 1, d[2], t[0] - 8, t[1]);
}
var WD = ['日', '一', '二', '三', '四', '五', '六'];
function weekdayOf(date) { var d = String(date).split('-').map(Number); return WD[new Date(Date.UTC(d[0], d[1] - 1, d[2])).getUTCDay()]; }
/* '2026-12-05' '14:00' → '12/5（六） 14:00' */
function label(s) {
  var d = String(s.date || '').split('-').map(Number);
  return d[1] + '/' + d[2] + '（' + weekdayOf(s.date) + '） ' + s.time;
}
function leaveDeadline(s) { return s.atMs - (Number(s.leaveHrs) || 24) * HOUR; }
function canLeave(s, now) { return now <= leaveDeadline(s); }
function canBook(s, now) { return now < s.atMs - BOOK_CLOSE_HRS * HOUR; }
/* 補課時段的範圍：請假那堂課開始之後、31 天以內，且還沒到預約截止 */
function makeupOptions(forSession, sessions, now) {
  return sessions.filter(function (t) {
    return t.id !== forSession.id && t.atMs >= forSession.atMs && t.atMs <= forSession.atMs + MAKEUP_DAYS * DAY && canBook(t, now);
  }).sort(function (a, b) { return a.atMs - b.atMs; });
}
/* 清理老師輸入的時段；錯誤丟 Error */
function cleanSession(o) {
  var room = String(o.room || '').trim(), date = String(o.date || '').trim(), time = String(o.time || '').trim(), cls = String(o.cls || '').trim();
  var hrs = Number(o.leaveHrs);
  if (!room || room.length > 20) throw new Error('請選教室');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('請填上課日期');
  if (!/^\d{2}:\d{2}$/.test(time)) throw new Error('請填上課時間');
  if (hrs !== 12 && hrs !== 24) throw new Error('請假截止請選 12 或 24 小時前');
  if (cls.length > 20 || /[<>&"'\/\\]/.test(cls)) throw new Error('班別／備註最多 20 字，不要有特殊符號');
  var at = atMsOf(date, time);
  if (isNaN(at)) throw new Error('日期或時間格式不對');
  return { room: room, date: date, time: time, cls: cls, leaveHrs: hrs, atMs: at };
}
g.OPClass = { ROOMS: ROOMS, MAKEUP_DAYS: MAKEUP_DAYS, atMsOf: atMsOf, weekdayOf: weekdayOf, label: label, leaveDeadline: leaveDeadline,
  canLeave: canLeave, canBook: canBook, makeupOptions: makeupOptions, cleanSession: cleanSession };
})(typeof window !== 'undefined' ? window : globalThis);
