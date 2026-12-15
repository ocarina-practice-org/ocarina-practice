/* 陶笛回家練習｜學生資料（student-data.js，全域 OPStudentData）
   從 Firestore 讀任務、設定、自己的練習紀錄、老師加減分，組成學生頁要的資料；過關時寫入一筆練習紀錄。
   積分和等級不存在資料庫，一律由 core.js 的 OPC.compute 算出。 */
(function (g) {
'use strict';
var OPC = g.OPC;
function E(msg, code) { var e = new Error(msg); e.code = code || 'other'; return e; }
function isDenied(e) { return !!e && (e.code === 'permission-denied' || e.code === 'firestore/permission-denied'); }
function dateOf(s) { return String(s || ''); }

function make(svc, who) {
  var sdk = svc.sdk, db = svc.db, C = null;     // C：快取 {tasks, settings, logs, plays, adjs}

  function load() {
    return Promise.all([
      sdk.getDocs(sdk.collection(db, 'tasks')),
      sdk.getDoc(sdk.doc(db, 'settings', 'config')).catch(function () { return null; }),
      sdk.getDocs(sdk.query(sdk.collection(db, 'logs'), sdk.where('sid', '==', who.sid))),
      sdk.getDocs(sdk.query(sdk.collection(db, 'adj'), sdk.where('sid', '==', who.sid))),
      /* 每次有效練習；規則還沒發佈或讀不到時當作沒有（只會少算，不會壞掉） */
      sdk.getDocs(sdk.query(sdk.collection(db, 'plays'), sdk.where('sid', '==', who.sid))).catch(function () { return { forEach: function () {} }; }),
      /* 老師上傳的歌曲（只讀已發布的）；讀不到（規則還沒發佈等）就沿用上次的快取，內建歌曲不受影響 */
      sdk.getDocs(sdk.query(sdk.collection(db, 'songs'), sdk.where('published', '==', true))).catch(function () { return null; })
    ]).then(function (r) {
      if (r[5] && g.OLM_SONGDB) { var sg = []; r[5].forEach(function (d) { var x = d.data(); x.id = d.id; sg.push(x); }); g.OLM_SONGDB.saveCache(sg); }
      var tasks = [], logs = [], adjs = [];
      r[0].forEach(function (d) { var x = d.data(); x.id = d.id; tasks.push(x); });
      r[2].forEach(function (d) { var x = d.data(); logs.push({ task: x.task, day: Number(x.day), k: Number(x.k), pct: Number(x.pct) || 100 }); });
      r[3].forEach(function (d) { adjs.push({ delta: Number(d.data().delta) || 0 }); });
      var plays = [];
      r[4].forEach(function (d) { var x = d.data(); plays.push({ task: x.task, day: Number(x.day), k: Number(x.k), ok: !!x.ok }); });
      C = { tasks: tasks, settings: OPC.cleanSettings(r[1] && r[1].exists() ? r[1].data() : {}), logs: logs, plays: plays, adjs: adjs };
    }, function (e) { throw E(isDenied(e) ? '請重新登入' : '連不上資料庫，請檢查網路再試一次', isDenied(e) ? 'denied' : 'net'); });
  }

  function build() {
    var today = OPC.todayDay(), st = C.settings;
    var comp = OPC.compute(who.group, C.tasks, C.logs, C.adjs, today);
    var tasks = comp.visible.filter(function (t) {
      return OPC.dateToDay(t.startDate) <= today && OPC.dateToDay(t.endDate) >= today - 14;
    }).sort(function (a, b) { return a.startDate < b.startDate ? 1 : a.startDate > b.startDate ? -1 : 0; }).map(function (t) {
      var p = comp.per[t.id], pl = C.plays.filter(function (x) { return x.task === t.id; }), okN = pl.filter(function (x) { return x.ok; }).length,
          lgN = C.logs.filter(function (x) { return x.task === t.id; }).length;
      return { id: t.id, title: t.title, note: t.note || '', target: t.target, points: t.points,
               notes: OPC.safeNotes(t.notes), bpm: Number(t.bpm) || 0, bestPct: p.bestPct,
               song: t.song || '', from: Number(t.from) || 0, to: Number(t.to) || 0,
               startDate: dateOf(t.startDate), endDate: dateOf(t.endDate),
               status: OPC.dateToDay(t.endDate) >= today ? 'current' : 'past',
               count: Math.min(p.count, t.target), done: p.done, todayCount: p.todayCount,
               practiced: pl.length + Math.max(0, lgN - okN) };
    });
    var tasksDone = comp.visible.filter(function (t) { return comp.per[t.id].done; }).length;
    var stats = OPC.practiceStats(C.plays, C.logs, today, Math.round(st.dailyGoal) || 3, tasksDone);
    return { id: who.sid, name: who.name, group: who.group, tasks: tasks,
             stats: stats, trophies: OPC.trophies(stats),
             dailyCap: OPC.DAILY_CAP, today: OPC.dayToDate(today), settings: st, speeds: OPC.speeds(st) };
  }

  function writeLog(taskId, pct, retry) {
    var today = OPC.todayDay(), k = 0;
    C.logs.forEach(function (l) { if (l.task === taskId && l.day === today && l.k > k) k = l.k; });
    k++;
    if (k > OPC.DAILY_CAP) return Promise.reject(E('今天這個任務記滿囉，明天再來'));
    var id = who.sid + '_' + taskId + '_' + today + '_' + k;
    var d = { sid: who.sid, task: taskId, day: today, k: k, pct: pct, ts: sdk.serverTimestamp() };
    return sdk.setDoc(sdk.doc(db, 'logs', id), d).then(function () {
      C.logs.push({ task: taskId, day: today, k: k, pct: pct });
    }, function (e) {
      if (isDenied(e) && !retry) return load().then(function () { return writeLog(taskId, pct, true); });   // 可能別台裝置剛記過：重讀後再試一次
      throw E(isDenied(e) ? '這次沒有記到（今天可能記滿了，或任務已結束）' : '連不上資料庫，請再試一次', 'other');
    });
  }

  /* 每次有效練習記一筆（全對與否都算）；每人每任務每天最多 20 筆。失敗（例如規則還沒發佈）不影響全對紀錄 */
  function writePlay(taskId, pct, ok) {
    var today = OPC.todayDay(), k = 0;
    C.plays.forEach(function (l) { if (l.task === taskId && l.day === today && l.k > k) k = l.k; });
    k++;
    if (k > 20) return Promise.resolve(false);
    var id = who.sid + '_' + taskId + '_' + today + '_' + k;
    var d = { sid: who.sid, task: taskId, day: today, k: k, ok: !!ok, pct: pct, ts: sdk.serverTimestamp() };
    return sdk.setDoc(sdk.doc(db, 'plays', id), d).then(function () {
      C.plays.push({ task: taskId, day: today, k: k, ok: !!ok }); return true;
    }, function () { return false; });
  }

  /* ---------- 上課：請假、預約補課（規則見 class-core.js 與 firestore.rules） ---------- */
  var CL = null;   // {sessions, leaves:{sessionId:true}, makeups:{forId:targetId}, att:{sessionId:status}}
  var emptyQ = { forEach: function () {} };
  function loadClass() {
    return sdk.getDocs(sdk.collection(db, 'sessions')).then(function (r0) {
      return Promise.all([
        sdk.getDocs(sdk.query(sdk.collection(db, 'leaves'), sdk.where('sid', '==', who.sid))),
        sdk.getDocs(sdk.query(sdk.collection(db, 'makeups'), sdk.where('sid', '==', who.sid))),
        sdk.getDocs(sdk.query(sdk.collection(db, 'att'), sdk.where('sid', '==', who.sid))).catch(function () { return emptyQ; })
      ]).then(function (r) {
        var sessions = [], leaves = {}, makeups = {}, att = {};
        r0.forEach(function (d) { var x = d.data(); x.id = d.id; x.atMs = Number(x.atMs); x.leaveHrs = Number(x.leaveHrs) || 24; sessions.push(x); });
        r[0].forEach(function (d) { leaves[d.data().session] = true; });
        r[1].forEach(function (d) { makeups[d.data()['for']] = d.data().session; });
        r[2].forEach(function (d) { att[d.data().session] = d.data().st; });
        CL = { sessions: sessions, leaves: leaves, makeups: makeups, att: att };
      });
    });
  }
  function classView() {
    var C2 = g.OPClass, now = Date.now(), byId = {};
    CL.sessions.forEach(function (x) { byId[x.id] = x; });
    function item(x) {
      var mk = CL.makeups[x.id] ? byId[CL.makeups[x.id]] : null;
      return { id: x.id, label: C2.label(x), room: x.room, cls: x.cls || '', leaveHrs: x.leaveHrs, atMs: x.atMs,
               status: mk ? 'makeup' : CL.leaves[x.id] ? 'leave' : 'normal',
               att: CL.att[x.id] || (mk && CL.att[mk.id] === 'present' ? 'makeup' : CL.leaves[x.id] ? 'leave' : ''),
               canLeave: C2.canLeave(x, now), makeup: mk ? { id: mk.id, label: C2.label(mk), room: mk.room, cls: mk.cls || '', canCancel: C2.canLeave(mk, now) } : null };
    }
    var mine = CL.sessions.filter(function (x) { return x.room === who.group; });
    var up = mine.filter(function (x) { return x.atMs >= now - 3 * 3600000; }).sort(function (a, b) { return a.atMs - b.atMs; }).map(item);
    var past = mine.filter(function (x) { return x.atMs < now - 3 * 3600000; }).sort(function (a, b) { return b.atMs - a.atMs; }).slice(0, 3).map(item);
    /* 我預約了補課、但補課的教室不是我的分校：也要在這裡看得到（上課前 3 小時內還看得到） */
    var bookedElsewhere = Object.keys(CL.makeups).map(function (k) { return byId[CL.makeups[k]]; })
      .filter(function (t) { return t && t.room !== who.group && t.atMs >= now - 3 * 3600000; });
    return { ready: true, room: who.group, rooms: C2.ROOMS, known: C2.ROOMS.indexOf(who.group) >= 0, upcoming: up, past: past, count: mine.length,
             attended: Object.keys(CL.att).filter(function (k) { return CL.att[k] === 'present'; }).length, bookedElsewhere: bookedElsewhere.length };
  }
  function classErr(e) {
    return isDenied(e) ? E('已經過了截止時間，或資料有變動，請重新整理再試') : E('連不上資料庫，請再試一次');
  }
  function classAct(fn) {
    var run = CL ? Promise.resolve() : loadClass();
    return run.then(fn).then(function () { return loadClass(); }).then(classView, function (e) { throw e && e.code === 'other' ? e : classErr(e); });
  }

  return {
    me: function () { return load().then(build); },
    practice: function (taskId, pct, ok) {
      pct = Math.round(Number(pct));
      var run = C ? Promise.resolve() : load();
      return run.then(function () {
        var task = C.tasks.filter(function (t) { return t.id === taskId; })[0], today = OPC.todayDay();
        if (!task) throw E('找不到這個任務，請重新整理');
        if (OPC.dateToDay(task.startDate) > today || OPC.dateToDay(task.endDate) < today) throw E('這個任務不在進行中');
        if (task.group !== '全部' && task.group !== who.group) throw E('這個任務不是派給你的分部');
        if (OPC.speeds(C.settings).indexOf(pct) < 0 && !(Number(task.bpm) === 0 && pct === 100)) throw E('速度不正確，請重新整理');
        var before = build(), bt = before.tasks.filter(function (t) { return t.id === taskId; })[0];
        /* 先記「有效練習」，全對再多記一筆全對紀錄（任務進度還是看全對）；全對紀錄今天記滿時不報錯，因為練習已經算了 */
        return writePlay(taskId, pct, ok).then(function (played) {
          var wl = ok ? writeLog(taskId, pct).catch(function (e) { if (played && /記滿/.test(e.message)) return; throw e; }) : Promise.resolve();
          return wl.then(function () {
            var me = build(), at = me.tasks.filter(function (t) { return t.id === taskId; })[0];
            return { me: me, completed: !!(at && at.done && !(bt && bt.done)), played: played };
          });
        });
      });
    },
    classes: function () {
      return loadClass().then(classView, function (e) {
        if (isDenied(e)) return { ready: false };   // 規則還沒發佈：上課功能先不開
        throw E('連不上資料庫，請檢查網路再試一次', 'net');
      });
    },
    classOptions: function (forId) {
      var f = CL && CL.sessions.filter(function (x) { return x.id === forId; })[0];
      if (!f) return [];
      return g.OPClass.makeupOptions(f, CL.sessions, Date.now()).map(function (t) {
        return { id: t.id, label: g.OPClass.label(t), room: t.room, cls: t.cls || '' };
      });
    },
    leave: function (sessionId) {
      return classAct(function () {
        var x = CL.sessions.filter(function (t) { return t.id === sessionId; })[0];
        if (!x) throw E('找不到這堂課，請重新整理');
        if (x.room !== who.group) throw E('這堂課不是你的分部');
        if (!g.OPClass.canLeave(x, Date.now())) throw E('已經過了請假截止時間（上課前 ' + x.leaveHrs + ' 小時）');
        if (CL.leaves[sessionId]) throw E('這堂課已經請過假了');
        return sdk.setDoc(sdk.doc(db, 'leaves', who.sid + '_' + sessionId), { sid: who.sid, session: sessionId, ts: sdk.serverTimestamp() });
      });
    },
    cancelLeave: function (sessionId) {
      return classAct(function () {
        var x = CL.sessions.filter(function (t) { return t.id === sessionId; })[0];
        if (!x || !g.OPClass.canLeave(x, Date.now())) throw E('已經過了截止時間，不能取消請假，請聯絡老師');
        if (CL.makeups[sessionId]) throw E('已經預約補課了，請先取消補課，再取消請假');
        return sdk.deleteDoc(sdk.doc(db, 'leaves', who.sid + '_' + sessionId));
      });
    },
    book: function (forId, targetId) {
      return classAct(function () {
        var f = CL.sessions.filter(function (t) { return t.id === forId; })[0];
        if (!f || !CL.leaves[forId]) throw E('請先請假，才能預約補課');
        if (CL.makeups[forId]) throw E('這次請假已經預約過補課了');
        var ok = g.OPClass.makeupOptions(f, CL.sessions, Date.now()).filter(function (t) { return t.id === targetId; })[0];
        if (!ok) throw E('這個時段不能補課（要在請假那堂課之後 ' + g.OPClass.MAKEUP_DAYS + ' 天內，且還沒截止）');
        return sdk.setDoc(sdk.doc(db, 'makeups', who.sid + '_' + forId), { sid: who.sid, 'for': forId, session: targetId, ts: sdk.serverTimestamp() });
      });
    },
    cancelBook: function (forId) {
      return classAct(function () {
        var t = CL.sessions.filter(function (x) { return x.id === CL.makeups[forId]; })[0];
        if (t && !g.OPClass.canLeave(t, Date.now())) throw E('已經過了取消截止時間，請聯絡老師');
        return sdk.deleteDoc(sdk.doc(db, 'makeups', who.sid + '_' + forId));
      });
    },
    groups: function () {
      return sdk.getDoc(sdk.doc(db, 'pub', 'groups')).then(function (s) { return s.exists() && Array.isArray(s.data().groups) ? s.data().groups : []; }, function () { return []; });
    }
  };
}
g.OPStudentData = { make: make };
})(window);
