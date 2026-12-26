// 知点小程序 · 学情派生核心
// 从网页版 app/core.js 原样移植：学情 = append-only 事件流的纯函数，只读事件、不写字段。
// 唯一差异：网页版函数挂在 ZD 上并隐式读 this.state；这里统一把 state 作为第一个入参传入。
const store = require('./store');
const D = store.D || {};

const DAY = 86400000;
const RETIRE_GAP_DAYS = 7;

function dayKey(t) {
  const d = new Date(t);
  return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
}

function causeById(id) {
  return (D.CAUSES || []).filter(function (c) { return c.id === id; })[0] || null;
}

function causeName(id) {
  const c = causeById(id);
  if (c) return c.name;
  if (id === 'untagged') return '未选错因';
  return (D.LEGACY_CAUSE_NAMES || {})[id] || id;
}

// 学科归属：captured.subject 优先，老数据兜底 kp 前缀，都没有才算数学。
function subjectOf(kp, evSubject) {
  if (evSubject) return evSubject;
  if (kp) return String(kp).split('.')[0];
  return 'MATH';
}

// 错因聚合公用：给定录入题 qid 集合，按最新 cause_tagged 聚合。
// 只统计拍录的原始错题（训练题没有错因标签）；自定义标签归入其他。
function causePieFromQids(state, capturedQids) {
  const evs = state.events || [];
  const lastCause = {};
  evs.forEach(function (ev) {
    if (ev.e === 'cause_tagged') lastCause[ev.qid] = ev.cause;
  });
  const counts = {};
  let total = 0;
  Object.keys(capturedQids).forEach(function (qid) {
    if (!capturedQids[qid]) return;
    const c = lastCause[qid] || 'untagged';
    counts[c] = (counts[c] || 0) + 1;
    total++;
  });
  const order = (D.CAUSES || []).map(function (x) { return x.id; })
    .concat(['untagged'])
    .concat(Object.keys(D.LEGACY_CAUSE_NAMES || {}));
  const out = [];
  order.forEach(function (id) {
    const n = counts[id] || 0;
    if (!n) return;
    const c = causeById(id);
    out.push({
      id: id, count: n,
      name: c ? c.name : causeName(id),
      color: (D.CAUSE_COLORS || {})[id] || '#888780',
      percent: Math.round(n / total * 100)
    });
    delete counts[id];
  });
  Object.keys(counts).forEach(function (id) {
    if (!counts[id]) return;
    out.push({ id: id, name: causeName(id), count: counts[id],
      color: '#888780', percent: Math.round(counts[id] / total * 100) });
  });
  return { total: total, parts: out };
}

function kpCausePie(state, kpId) {
  const capturedQids = {};
  (state.events || []).forEach(function (ev) {
    if (ev.e === 'captured' && ev.kp === kpId) capturedQids[ev.qid] = true;
  });
  return causePieFromQids(state, capturedQids);
}

// 学科总览：知识点数 + 录入/三档/练习 + 错因饼。
// 三档按题判定、相加=录入总数：答对过=已解决，练过没答对=进行中，从没练过=未解决。
function subjectOverview(state, subjectId) {
  const evs = state.events || [];
  const capturedQids = {}, qKp = {}, practiceOk = {}, practiceAny = {};
  evs.forEach(function (ev) {
    if (ev.e === 'captured') {
      if (subjectOf(ev.kp, ev.subject) === subjectId && !capturedQids[ev.qid]) {
        capturedQids[ev.qid] = true;
        qKp[ev.qid] = ev.kp;
      }
    } else if (ev.e === 'practice_done') {
      if (ev.ok) practiceOk[ev.kp] = true;
      practiceAny[ev.kp] = true;
    }
  });
  let solved = 0, doing = 0, unsolved = 0;
  Object.keys(capturedQids).forEach(function (qid) {
    const kp = qKp[qid];
    if (practiceOk[kp]) solved++;
    else if (practiceAny[kp]) doing++;
    else unsolved++;
  });
  let kpCount = 0;
  (D.KNOWLEDGE || []).forEach(function (k) {
    if (String(k.id).indexOf(subjectId + '.') === 0) kpCount++;
  });
  (D.KP_LEAVES || []).forEach(function (k) {
    if (String(k.id).indexOf(subjectId + '.') === 0) kpCount++;
  });
  (state.knowledgeExt || []).forEach(function (k) {
    if (k.subject === subjectId) kpCount++;
  });
  let practice = 0;
  evs.forEach(function (ev) {
    if (ev.e === 'practice_done' && subjectOf(ev.kp) === subjectId) practice++;
  });
  return {
    kpCount: kpCount, captured: Object.keys(capturedQids).length,
    solved: solved, doing: doing, unsolved: unsolved, practice: practice,
    causePie: causePieFromQids(state, capturedQids)
  };
}

// 出栈知识点：同一 kp 两次连续 practice_done(ok) 且间隔 >= 7 天
function retiredKps(state) {
  const byKp = {}, out = [];
  (state.events || []).forEach(function (ev) {
    if (ev.e === 'practice_done' && ev.ok) {
      if (!byKp[ev.kp]) byKp[ev.kp] = [];
      byKp[ev.kp].push(ev.t);
    }
  });
  Object.keys(byKp).forEach(function (kp) {
    const ts = byKp[kp].sort(function (a, b) { return a - b; });
    for (let j = 1; j < ts.length; j++) {
      if (ts[j] - ts[j - 1] >= RETIRE_GAP_DAYS * DAY) { out.push(kp); break; }
    }
  });
  return out;
}

// 知识点三档状态：无记录 / 错过 1 次 / 错过 2 次及以上（只描述，不评判）
function kpStatus(state) {
  const cnt = {}, evs = state.events || [];
  evs.forEach(function (ev) {
    if (ev.e === 'captured') cnt[ev.kp] = (cnt[ev.kp] || 0) + 1;
  });
  const retired = retiredKps(state), map = {};
  function put(kp) {
    const n = cnt[kp.id] || 0;
    map[kp.id] = {
      count: n,
      retired: retired.indexOf(kp.id) >= 0,
      label: n === 0 ? '无记录' : (n === 1 ? '错过 1 次' : '错过 ' + n + ' 次')
    };
  }
  (D.KNOWLEDGE || []).forEach(put);
  (D.KP_LEAVES || []).forEach(put);
  (state.knowledgeExt || []).forEach(put);
  return map;
}

// 知识点按自然日聚合：原始录入 / 训练答对 / 训练答错三段。
// 训练题按 practice_started 归日，按最终 practice_done.ok 定色；已生成未作答不计柱高。
function kpDailySeries(state, kpId) {
  const evs = state.events || [], byDay = {}, practiceDay = {}, done = {};
  function day(d) {
    if (!byDay[d]) byDay[d] = { date: d, captured: 0, ok: 0, ng: 0, pending: 0, qids: [] };
    return byDay[d];
  }
  evs.forEach(function (ev) {
    if (ev.kp !== kpId) return;
    if (ev.e === 'captured') {
      const d = dayKey(ev.t);
      day(d).captured++;
      day(d).qids.push(ev.qid);
    } else if (ev.e === 'practice_started') {
      practiceDay[ev.qid] = dayKey(ev.t);
    } else if (ev.e === 'practice_done') {
      done[ev.qid] = { ok: !!ev.ok, t: ev.t };
    }
  });
  Object.keys(practiceDay).forEach(function (qid) {
    const rec = done[qid];
    if (!rec) { day(practiceDay[qid]).pending++; return; }
    day(practiceDay[qid])[rec.ok ? 'ok' : 'ng']++;
    day(practiceDay[qid]).qids.push(qid);
  });
  Object.keys(done).forEach(function (dq) {
    if (practiceDay[dq]) return;
    const fd = dayKey(done[dq].t);
    day(fd)[done[dq].ok ? 'ok' : 'ng']++;
    day(fd).qids.push(dq);
  });
  const out = [];
  Object.keys(byDay).forEach(function (k) {
    const r = byDay[k];
    r.total = r.captured + r.ok + r.ng;
    if (r.total > 0) out.push(r);
  });
  out.sort(function (a, b) {
    const pa = a.date.split('-').map(Number), pb = b.date.split('-').map(Number);
    return pa[0] - pb[0] || pa[1] - pb[1] || pa[2] - pb[2];
  });
  return out;
}

// 全局活跃热力图：按自然日聚合事件强度（只认事件条数，不造学习时长）
function activityByDay(state) {
  const byDay = {};
  (state.events || []).forEach(function (ev) {
    if (!ev || typeof ev.t !== 'number') return;
    const d = dayKey(ev.t);
    if (!byDay[d]) byDay[d] = { date: d, captured: 0, ok: 0, ng: 0, quiz: 0, other: 0, total: 0 };
    const s = byDay[d];
    if (ev.e === 'captured') s.captured++;
    else if (ev.e === 'practice_done') s[ev.ok ? 'ok' : 'ng']++;
    else if (ev.e === 'quiz_done') s.quiz++;
    else s.other++;
    s.total++;
  });
  return Object.keys(byDay).map(function (k) { return byDay[k]; }).sort(function (a, b) {
    const pa = a.date.split('-').map(Number), pb = b.date.split('-').map(Number);
    return pa[0] - pb[0] || pa[1] - pb[1] || pa[2] - pb[2];
  });
}

function heatLevel(count, buckets) {
  const b = buckets || [2, 3, 5];
  const n = Math.max(0, Number(count) || 0);
  if (n <= 0) return 0;
  if (n < b[0]) return 1;
  if (n < b[1]) return 2;
  if (n < b[2]) return 3;
  return 4;
}

// 补成连续网格：从今天往前对齐到整周（周日首列），只到今天，空日补零。
function heatmapGrid(days, weeks, now) {
  weeks = Math.max(1, Number(weeks) || 26);
  const N = new Date(typeof now === 'number' ? now : Date.now());
  N.setHours(0, 0, 0, 0);
  const span = weeks * 7;
  const end = new Date(N.getTime());
  const start = new Date(N.getTime() - (span - 1) * 86400000);
  start.setDate(start.getDate() - start.getDay());
  const map = {};
  (days || []).forEach(function (r) { map[r.date] = r; });
  const cells = [];
  let cur = new Date(start.getTime()), max = 0;
  function keyOf(dt) {
    return dt.getFullYear() + '-' + (dt.getMonth() + 1) + '-' + dt.getDate();
  }
  const endMs = N.getTime();
  while (cur.getTime() <= endMs) {
    const key = keyOf(cur);
    const rec = map[key] || { date: key, captured: 0, ok: 0, ng: 0, quiz: 0, other: 0, total: 0 };
    if (rec.total > max) max = rec.total;
    cells.push(rec);
    cur.setDate(cur.getDate() + 1);
  }
  return { cells: cells, max: max, weeks: weeks, today: keyOf(N) };
}

// 窄屏减少周数，格子尺寸不变（13px），保证一屏放下、最新日期无需横滑。
function heatmapWeeksForWidth(availWidth, cell, gap, left, rightPad) {
  cell = Number(cell) || 13;
  gap = (gap == null) ? 3 : Number(gap);
  left = Number(left) || 22;
  rightPad = rightPad || 4;
  const aw = Number(availWidth);
  if (!isFinite(aw) || aw <= 0) return 26;
  const fit = Math.floor((aw - left - rightPad) / (cell + gap));
  return Math.max(8, Math.min(26, fit - 1));
}

function streakStats(days, now) {
  const active = {};
  (days || []).forEach(function (r) { if (r.total > 0) active[r.date] = true; });
  const N = new Date(typeof now === 'number' ? now : Date.now());
  N.setHours(0, 0, 0, 0);
  function keyOf(dt) {
    return dt.getFullYear() + '-' + (dt.getMonth() + 1) + '-' + dt.getDate();
  }
  function msOf(key) {
    const p = key.split('-').map(Number);
    return new Date(p[0], p[1] - 1, p[2]).getTime();
  }
  const cur = new Date(N.getTime());
  let streak = 0;
  if (!active[keyOf(cur)]) cur.setDate(cur.getDate() - 1);
  while (active[keyOf(cur)]) { streak++; cur.setDate(cur.getDate() - 1); }
  let longest = 0, run = 0;
  const keys = Object.keys(active).sort(function (a, b) { return msOf(a) - msOf(b); });
  keys.forEach(function (k, i) {
    const contiguous = i > 0 && msOf(k) - msOf(keys[i - 1]) === 86400000;
    run = contiguous ? run + 1 : 1;
    if (run > longest) longest = run;
  });
  return { current: streak, longest: longest, activeDays: keys.length };
}

module.exports = {
  dayKey, subjectOf, causeById, causeName,
  causePieFromQids, kpCausePie, subjectOverview,
  retiredKps, kpStatus, kpDailySeries,
  activityByDay, heatLevel, heatmapGrid, heatmapWeeksForWidth, streakStats,
};
