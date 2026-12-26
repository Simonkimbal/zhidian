// 知点小程序 · 统一状态层（云端主存储 + 本地缓存）
const D = require('./data');
const { cloud, ensureSession, currentUser } = require('./cloud');

const LOCAL_KEY = 'zd_state_cache_v1';
const ROW_KEY = 'zd_state_row_v1';
let state = null;
let rowId = null;
let saving = null;

function nowISO() { return new Date().toISOString(); }
function uid(prefix) {
  return (prefix || 'id') + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
}
function dayKey(t) {
  const d = new Date(t);
  return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
}

function defaultState() {
  return {
    v: 2,
    profile: {
      name: '知点同学', display_name: '', system_code: '', name_changed: false, code_changed: false,
      role: 'child', region: { country: '中国', province: '', city: '', district: '' }, grade: '',
      stage: '高一下学期', age: null, guardianConsent: false, nicknameEdited: false,
      privacy: { hideExactRegion: false, disableRegionRank: false },
      badges: [], decoration: { frame: '', title: '' },
    },
    settings: {
      skin: 'paper', motion: null, contrast: false,
      aiSkills: { recognize: true, explain: true, variant: true, judge: true, annotate: false }
    },
    customCauses: [],
    customKps: [],
    knowledgeExt: [],
    questions: {},
    figures: {},
    events: [],
    draft: null,
    errorLog: [],
    contacts: [],
    friends: {},
    groups: [],
    circles: [],
    chats: {},
    shares: [],
    ranks: {},
    likes: {},
    skills: {},
  };
}

function normalize(st) {
  const base = defaultState();
  if (!st || typeof st !== 'object') return base;
  Object.keys(base).forEach(function (k) {
    if (st[k] === undefined || st[k] === null) st[k] = base[k];
  });
  ['customCauses', 'customKps', 'knowledgeExt', 'events', 'contacts', 'groups', 'circles', 'shares'].forEach(function (k) {
    if (!Array.isArray(st[k])) st[k] = [];
  });
  ['questions', 'figures', 'chats', 'friends', 'ranks', 'likes', 'skills'].forEach(function (k) {
    if (!st[k] || typeof st[k] !== 'object') st[k] = {};
  });
  st.profile = Object.assign({}, base.profile, st.profile || {});
  st.profile.privacy = Object.assign({}, base.profile.privacy, (st.profile && st.profile.privacy) || {});
  st.profile.region = Object.assign({}, base.profile.region, (st.profile && st.profile.region) || {});
  st.settings = Object.assign({}, base.settings, st.settings || {});
  st.settings.aiSkills = Object.assign({}, base.settings.aiSkills, (st.settings && st.settings.aiSkills) || {});
  return st;
}

function seedDemo(st) {
  const seeds = [
    { id: 'seed_q1', kp: 'MATH.H1.ALG.004', subject: 'MATH', type: '选择', stem: '已知 i 为虚数单位，计算 (2 + 3i) + (1 - i) 的结果是（　）', options: ['A. 3 + 2i', 'B. 3 + 4i', 'C. 1 + 2i', 'D. 1 + 4i'], answer: 'A', cause: 'calc', turn: '实部、虚部分别相加。', analysis: '(2+1) + (3-1)i = 3 + 2i。', myAnswer: 'B', idea: '我把虚部也当成实部相加了。', source: '演示数据', capturedAt: Date.now() - 86400000 },
    { id: 'seed_q2', kp: 'MATH.H1.ALG.002', subject: 'MATH', type: '选择', stem: '不等式 x² - 3x + 2 < 0 的解集是（　）', options: ['A. (1, 2)', 'B. (-∞,1)∪(2,+∞)', 'C. (0, 2)', 'D. (-2, -1)'], answer: 'A', cause: 'read', turn: '小于 0 取两根之间。', analysis: '因式分解 (x-1)(x-2)<0，开口向上取中间。', myAnswer: 'B', idea: '我记成了取两边。', source: '演示数据', capturedAt: Date.now() - 2 * 86400000 },
    { id: 'seed_q3', kp: 'MATH.H1.FUN.002', subject: 'MATH', type: '填空', stem: '函数 f(x)=x²-4x+5 的最小值是 ______。', options: [], answer: '1', cause: 'calc', turn: '配方写成顶点式。', analysis: 'f(x)=(x-2)²+1，最小值 1。', myAnswer: '0', idea: '我漏看了常数项。', source: '演示数据', capturedAt: Date.now() - 3 * 86400000 },
    { id: 'seed_q4', kp: 'PHYS.H1.KIN.003', subject: 'PHYS', type: '选择', stem: '关于加速度，下列说法正确的是（　）', options: ['A. 速度大加速度一定大', 'B. 速度变化快加速度大', 'C. 速度为零加速度必为零', 'D. 加速度是标量'], answer: 'B', cause: 'concept', turn: '加速度描述速度变化的快慢。', analysis: 'a=Δv/Δt，与速度大小无关，是矢量。', myAnswer: 'A', idea: '我把速度和加速度混了。', source: '演示数据', capturedAt: Date.now() - 5 * 86400000 },
    { id: 'seed_q5', kp: 'MATH.H1.TRI.001', subject: 'MATH', type: '选择', stem: '已知 sinα=1/2 且 α 为锐角，则 α=（　）', options: ['A. 30°', 'B. 45°', 'C. 60°', 'D. 90°'], answer: 'A', cause: 'concept', turn: '记特殊角的正弦值。', analysis: 'sin30°=1/2。', myAnswer: 'C', idea: '特殊角记反了。', source: '演示数据', capturedAt: Date.now() - 7 * 86400000 },
  ];
  seeds.forEach(function (q) {
    const copy = Object.assign({}, q);
    delete copy.cause; delete copy.myAnswer; delete copy.idea;
    st.questions[q.id] = copy;
    st.events.push({ t: q.capturedAt, e: 'captured', qid: q.id, kp: q.kp, subject: q.subject, source: q.source, myAnswer: q.myAnswer });
    st.events.push({ t: q.capturedAt + 1000, e: 'cause_tagged', qid: q.id, cause: q.cause, sub: '' });
    st.events.push({ t: q.capturedAt + 2000, e: 'answer_shown', qid: q.id, note: q.idea });
  });
  st.events.push({ t: Date.now() - 4 * 86400000, e: 'topic_done', count: 5, right: 3, rate: 60, grade: '高一下', subject: 'MATH' });
  st.events.push({ t: Date.now() - 6 * 86400000, e: 'practice_done', qid: 'seed_q1', kp: 'MATH.H1.ALG.004', ok: true, text: '实部虚部分别相加' });
  st.events.push({ t: Date.now() - 8 * 86400000, e: 'practice_done', qid: 'seed_q2', kp: 'MATH.H1.ALG.002', ok: false, text: '取两边' });
  st.contacts = [
    { id: 'c1', name: '同桌·小林', remark: '小林', alias: '推理搭子', avatar: '', online: true },
    { id: 'c2', name: '妈妈', remark: '妈妈', alias: '家长', avatar: '', online: false },
    { id: 'c3', name: '陈老师', remark: '陈老师', alias: '答疑老师', avatar: '', online: true },
  ];
  st.groups = [{ id: 'g1', name: '高一数学互助群', count: 12 }, { id: 'g2', name: '周末刷题小组', count: 6 }];
  st.circles = [{ id: 'o1', name: '错题复盘圈', count: 38 }, { id: 'o2', name: '英语打卡圈', count: 21 }];
  return st;
}

function readLocal() {
  try {
    const raw = wx.getStorageSync(LOCAL_KEY);
    return raw ? normalize(raw) : null;
  } catch (e) { return null; }
}

function writeLocal() {
  try { wx.setStorageSync(LOCAL_KEY, state); } catch (e) {}
}

async function load(forceGuest) {
  rowId = null;
  try { rowId = wx.getStorageSync(ROW_KEY) || null; } catch (e) {}
  if (!forceGuest) {
    const auth = await ensureSession();
    if (!auth.error && auth.session) {
      try {
        let query = cloud.database.from('zd_states').select('id,payload').limit(1);
        const res = await query;
        if (!res.error && res.data && res.data.length) {
          rowId = res.data[0].id;
          state = normalize(res.data[0].payload);
          try { wx.setStorageSync(ROW_KEY, rowId); } catch (e) {}
          writeLocal();
          return { state, mode: 'cloud' };
        }
        // 没有云端行：创建一行，并用本地缓存或演示数据初始化
        const initial = readLocal() || seedDemo(defaultState());
        const created = await cloud.database.from('zd_states').insert({ payload: initial }).select('id');
        if (!created.error && created.data && created.data.length) {
          rowId = created.data[0].id;
          state = initial;
          try { wx.setStorageSync(ROW_KEY, rowId); } catch (e) {}
          writeLocal();
          return { state, mode: 'cloud' };
        }
      } catch (e) {
        // 云端失败时退回已缓存状态，但明确标记
      }
    }
  }
  state = readLocal() || seedDemo(defaultState());
  writeLocal();
  return { state, mode: 'guest' };
}

function save() {
  if (!state) return Promise.resolve({ ok: false, error: { message: '状态未加载' } });
  writeLocal();
  if (saving) return saving;
  saving = (async function () {
    const auth = await ensureSession();
    if (auth.error || !auth.session) return { ok: false, guest: true };
    // 自带 AI 的 API Key 只存本机：任何情况下都不写进 zd_states。
    // 兼容旧数据：即使 state 里还残留 settings.customAi，也在上传前剔除。
    const payload = Object.assign({}, state);
    payload.settings = Object.assign({}, state.settings || {});
    delete payload.settings.customAi;
    try {
      if (rowId) {
        const res = await cloud.database.from('zd_states')
          .update({ payload, updated_at: nowISO() })
          .eq('id', rowId).select('id');
        if (res.error) return { ok: false, error: res.error };
        if (!res.data || !res.data.length) {
          rowId = null;
          try { wx.removeStorageSync(ROW_KEY); } catch (e) {}
        } else return { ok: true };
      }
      const created = await cloud.database.from('zd_states').insert({ payload }).select('id');
      if (created.error) return { ok: false, error: created.error };
      rowId = created.data && created.data[0] && created.data[0].id;
      if (rowId) { try { wx.setStorageSync(ROW_KEY, rowId); } catch (e) {} }
      return { ok: true };
    } catch (e) {
      return { ok: false, error: { message: (e && e.message) || '保存失败' } };
    } finally {
      saving = null;
    }
  })();
  return saving;
}

function append(type, payload) {
  if (!state) state = defaultState();
  const ev = Object.assign({ t: Date.now(), e: type }, payload || {});
  state.events.push(ev);
  save();
  return ev;
}

function getState() { return state || defaultState(); }

function kpById(id) {
  const list = D.KNOWLEDGE || [];
  for (let i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
  const leaves = D.KP_LEAVES || [];
  for (let j = 0; j < leaves.length; j++) if (leaves[j].id === id) return leaves[j];
  const ext = state && state.knowledgeExt ? state.knowledgeExt : [];
  for (let k = 0; k < ext.length; k++) if (ext[k].id === id) return ext[k];
  return null;
}
function kpLabel(q) {
  if (!q) return '';
  if (q.kpCustom) return q.kpCustom;
  const k = kpById(q.kp);
  return k ? k.name : (q.kp || '');
}
function causeById(id) {
  const list = D.CAUSES || [];
  for (let i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
  return null;
}
function causeLabel(id) {
  if (!id) return '未选错因';
  const c = causeById(id);
  return c ? c.name : id;
}
function subjectName(id) {
  const s = (D.SUBJECTS || []).filter(function (x) { return x.id === id; })[0];
  return s ? s.name : id || '';
}
function typeName(t) { return (D.TYPE_NAMES && D.TYPE_NAMES[t]) || t || '未分类'; }

function questionDetail(qid) {
  const s = getState();
  const q = s.questions[qid];
  if (!q) return null;
  let capturedAt = q.capturedAt || 0, cause = '', myAnswer = '', note = '', subject = q.subject || 'MATH';
  s.events.forEach(function (ev) {
    if (ev.qid !== qid) return;
    if (ev.e === 'captured') {
      capturedAt = ev.t || capturedAt;
      if (ev.subject) subject = ev.subject;
      if (ev.myAnswer !== undefined) myAnswer = ev.myAnswer;
    } else if (ev.e === 'cause_tagged') cause = ev.cause || '';
    else if (ev.e === 'answer_shown' && ev.note) note = ev.note;
  });
  const kp = kpById(q.kp);
  return {
    qid, q, capturedAt, subject, subjectLabel: subjectName(subject),
    grade: kp ? kp.grade : '', kpLabel: kpLabel(q), typeLabel: typeName(q.type),
    cause, causeLabel: causeLabel(cause), myAnswer, note,
    figureKey: q.figureKey || '', answerPhoto: q.answerPhoto || '',
    priority: isPriority(qid), source: q.source || '',
  };
}

function wrongbook(filter) {
  filter = filter || {};
  const s = getState();
  const seen = {}, out = [];
  s.events.forEach(function (ev) {
    if (ev.e === 'captured' && ev.qid && !seen[ev.qid]) seen[ev.qid] = true;
  });
  Object.keys(seen).forEach(function (qid) {
    const d = questionDetail(qid);
    if (!d) return;
    if (filter.subject && d.subject !== filter.subject) return;
    if (filter.cause && d.cause !== filter.cause) return;
    if (filter.keyword) {
      const text = (d.q.stem || '') + ' ' + d.kpLabel;
      if (text.indexOf(filter.keyword) < 0) return;
    }
    out.push(d);
  });
  out.sort(function (a, b) { return b.capturedAt - a.capturedAt; });
  return out;
}

function isPriority(qid) {
  const evs = getState().events;
  let on = false;
  evs.forEach(function (ev) {
    if (ev.qid !== qid) return;
    if (ev.e === 'priority_on') on = true;
    else if (ev.e === 'priority_off') on = false;
  });
  return on;
}
function setPriority(qid, on) {
  if (isPriority(qid) === !!on) return;
  append(on ? 'priority_on' : 'priority_off', { qid });
}
function addQuestion(q) {
  const s = getState();
  const qid = q.id || uid('q');
  const snap = Object.assign({}, q, { id: qid, capturedAt: q.capturedAt || Date.now() });
  s.questions[qid] = snap;
  append('captured', { qid, kp: q.kp, subject: q.subject, source: q.source || '', myAnswer: q.myAnswer || '' });
  if (q.cause) append('cause_tagged', { qid, cause: q.cause, sub: q.sub || '' });
  save();
  return qid;
}
function removeQuestion(qid) {
  const s = getState();
  delete s.questions[qid];
  s.events = s.events.filter(function (ev) { return ev.qid !== qid; });
  append('removed', { qid });
  save();
}
function tagCause(qid, cause, sub) {
  append('cause_tagged', { qid, cause, sub: sub || '' });
}
/* ---------- 知识点分层树（对齐网页版 core.js kpTree/kpChildren） ----------
 * 细叶 KP_LEAVES 排前、自建 knowledgeExt 排后；confirm 页用它渲染 unit 分组树。 */
function kpChildrenOf(parentId) {
  const leaves = (D.KP_LEAVES || []).filter(function (l) { return l.parent === parentId; });
  const ext = (getState().knowledgeExt || []).filter(function (n) { return n.parent === parentId; });
  return leaves.concat(ext);
}
function kpTreeFlat(subjectId, expanded, selectedId) {
  expanded = expanded || {};
  const out = [];
  const kps = (D.KNOWLEDGE || []).filter(function (k) { return k.id.indexOf(subjectId + '.') === 0; });
  const units = {}, order = [];
  kps.forEach(function (k) {
    const u = k.unit || '其他';
    if (!units[u]) { units[u] = []; order.push(u); }
    units[u].push(k);
  });
  function walk(node, depth, isCustom) {
    const kids = kpChildrenOf(node.id);
    out.push({
      id: node.id, name: node.name, depth: depth,
      prefix: isCustom ? '◆ ' : (node.leaf ? '· ' : ''),
      hasKids: kids.length > 0, expanded: !!expanded[node.id],
      selected: node.id === selectedId, custom: !!isCustom,
      pad: 16 + depth * 26,
    });
    if (expanded[node.id]) kids.forEach(function (k) { walk(k, depth + 1, !!k.custom); });
  }
  order.forEach(function (u) {
    out.push({ id: 'UNIT_' + u, name: u, depth: 0, unitHeader: true, hasKids: false, pad: 16 });
    units[u].forEach(function (k) { walk(k, 1, false); });
  });
  return out;
}
function addCustomKp(name, parentId, subjectId) {
  const s = getState();
  const prefix = subjectId + '.CUSTOM.';
  let max = 0;
  (s.knowledgeExt || []).forEach(function (n) {
    if (String(n.id).indexOf(prefix) === 0) {
      const num = parseInt(String(n.id).slice(prefix.length), 10);
      if (!isNaN(num) && num > max) max = num;
    }
  });
  let seq = String(max + 1);
  while (seq.length < 3) seq = '0' + seq;
  const node = {
    id: prefix + seq, name: String(name || '').trim(), parent: parentId || '',
    subject: subjectId, custom: true, grade: '', leaf: true,
  };
  s.knowledgeExt.push(node);
  save();
  return node;
}
/* ---------- 事后修订：错因/知识点/线索都留出纠正入口（对齐回流契约「可改错因/知识点」） ---------- */
function retagKp(qid, kp, kpCustom) {
  const s = getState();
  const q = s.questions[qid];
  if (!q) return false;
  const from = q.kp || '';
  q.kp = kp || q.kp;
  q.kpCustom = kpCustom || '';
  append('kp_retagged', { qid, from: from, to: q.kp });
  return true;
}
function setCueText(qid, cue, selfTest) {
  const s = getState();
  const q = s.questions[qid];
  if (!q) return false;
  if (cue !== undefined) q.cueCustom = cue;
  if (selfTest !== undefined) q.selfTestCustom = selfTest;
  append('cue_edited', { qid });
  return true;
}
function questionById(qid) {
  const s = getState();
  return s.questions[qid] || null;
}
function recordPractice(qid, ok, text) {
  const q = getState().questions[qid];
  if (!q) return;
  append('practice_done', { qid, kp: q.kp, ok: !!ok, text: text || '' });
}
function findExistingQuestion(stem, kp) {
  const s = getState();
  const norm = String(stem || '').replace(/^\s*[（(]?\d{1,3}\s*[.、)）．][ \t]*/, '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!norm) return null;
  const ids = Object.keys(s.questions);
  for (let i = 0; i < ids.length; i++) {
    const q = s.questions[ids[i]];
    const n = String(q.stem || '').replace(/^\s*[（(]?\d{1,3}\s*[.、)）．][ \t]*/, '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (n === norm) return ids[i];
  }
  return null;
}

function homeStats() {
  const s = getState();
  const start = new Date(); start.setDate(1); start.setHours(0, 0, 0, 0);
  const monthStart = start.getTime();
  let month = 0, total = 0;
  const solved = {};
  s.events.forEach(function (ev) {
    if (ev.e === 'captured') { total++; if (ev.t >= monthStart) month++; }
    else if (ev.e === 'practice_done' && ev.ok) solved[ev.qid] = true;
  });
  return { month, total, solved: Object.keys(solved).length };
}

function causeStats() {
  const s = getState();
  const last = {}, qids = {};
  s.events.forEach(function (ev) {
    if (ev.e === 'captured' && ev.qid) qids[ev.qid] = true;
    else if (ev.e === 'cause_tagged' && ev.qid) last[ev.qid] = ev.cause || 'untagged';
  });
  const counts = {};
  Object.keys(qids).forEach(function (qid) {
    const c = last[qid] || 'untagged';
    counts[c] = (counts[c] || 0) + 1;
  });
  const colors = { concept: '#4C7BF3', calc: '#F2A93B', read: '#8B6FE8', stuck: '#3BAE8B', unclear: '#9AA5B1', untagged: '#C9CFD6' };
  return Object.keys(counts).map(function (id) {
    return { id, name: causeLabel(id), count: counts[id], color: colors[id] || '#9AA5B1' };
  }).sort(function (a, b) { return b.count - a.count; });
}

function subjectStats() {
  const s = getState();
  const captured = {}, practiceOk = {}, practiceAny = {};
  s.events.forEach(function (ev) {
    if (ev.e === 'captured' && ev.qid) {
      const q = s.questions[ev.qid];
      if (q) captured[ev.subject || q.subject || 'MATH'] = (captured[ev.subject || q.subject || 'MATH'] || 0) + 1;
    } else if (ev.e === 'practice_done') {
      const sub = (ev.kp || '').split('.')[0];
      practiceAny[sub] = true;
      if (ev.ok) practiceOk[sub] = true;
    }
  });
  return (D.SUBJECTS || []).map(function (sub) {
    const n = captured[sub.id] || 0;
    return {
      id: sub.id, name: sub.name, captured: n,
      solved: practiceOk[sub.id] ? n : 0,
      doing: (!practiceOk[sub.id] && practiceAny[sub.id]) ? n : 0,
      unsolved: !practiceAny[sub.id] ? n : 0,
      kpCount: (D.KNOWLEDGE || []).filter(function (k) { return k.id.indexOf(sub.id + '.') === 0; }).length,
    };
  }).filter(function (x) { return x.captured > 0; });
}

function activityDays(weeks) {
  weeks = weeks || 12;
  const s = getState();
  const map = {};
  s.events.forEach(function (ev) {
    if (typeof ev.t !== 'number') return;
    const k = dayKey(ev.t);
    if (!map[k]) map[k] = { date: k, total: 0, captured: 0, ok: 0, ng: 0 };
    map[k].total++;
    if (ev.e === 'captured') map[k].captured++;
    else if (ev.e === 'practice_done') map[k][ev.ok ? 'ok' : 'ng']++;
  });
  const out = [], end = new Date(); end.setHours(0, 0, 0, 0);
  const start = new Date(end.getTime() - (weeks * 7 - 1) * 86400000);
  for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
    const k = dayKey(d.getTime());
    out.push(map[k] || { date: k, total: 0, captured: 0, ok: 0, ng: 0 });
  }
  return out;
}

function leaderboard() {
  const s = getState();
  const base = (s.contacts || []).map(function (c, i) {
    return {
      id: c.id, name: c.alias || c.remark || c.name,
      solved: 8 + ((i * 7 + 3) % 13), streak: 2 + ((i * 3) % 9),
      share: 3 + ((i * 5) % 12), isMe: false,
    };
  });
  base.push({ id: 'me', name: (s.profile && s.profile.name) || '我', solved: homeStats().solved + 5, streak: 4, share: 6, isMe: true });
  return base.sort(function (a, b) { return b.solved - a.solved; });
}

function contacts() {
  const s = getState();
  return (s.contacts || []).map(function (c) {
    return Object.assign({}, c, { display: c.remark || c.name });
  });
}

function chatWith(peerId) {
  const s = getState();
  if (!s.chats[peerId]) s.chats[peerId] = [];
  return s.chats[peerId];
}
function sendMessage(peerId, msg) {
  const list = chatWith(peerId);
  const item = Object.assign({ id: uid('m'), t: Date.now(), from: 'me' }, msg);
  list.push(item);
  save();
  return item;
}

function addShare(questionId) {
  const s = getState();
  const share = { shareId: uid('s'), token: uid('t'), questionId, createdAt: Date.now() };
  s.shares.push(share);
  if (s.shares.length > 50) s.shares.splice(0, s.shares.length - 50);
  save();
  return share;
}
function getLocalShare(shareId, token) {
  const s = getState();
  const found = (s.shares || []).filter(function (x) { return x.shareId === shareId && (!token || x.token === token); })[0];
  if (!found) return null;
  const q = s.questions[found.questionId];
  if (!q) return null;
  return Object.assign({}, q, { shareId: found.shareId, token: found.token });
}

async function createShare(questionId) {
  const q = getState().questions[questionId];
  if (!q) return null;
  const share = addShare(questionId);
  const auth = await ensureSession();
  if (!auth.error && auth.session) {
    try {
      await cloud.database.from('zd_shares').insert({
        share_id: share.shareId, token: share.token, question: q,
        expires_at: new Date(Date.now() + 30 * 86400000).toISOString(),
      });
    } catch (e) {}
  }
  return share;
}

async function getShare(shareId, token) {
  if (!shareId) return null;
  const auth = await ensureSession();
  if (!auth.error && auth.session) {
    try {
      let query = cloud.database.from('zd_shares').select('share_id,token,question,expires_at').eq('share_id', shareId);
      const res = await query;
      if (!res.error && res.data && res.data.length) {
        const row = res.data[0];
        if (token && row.token !== token) return null;
        if (row.expires_at && new Date(row.expires_at).getTime() < Date.now()) return null;
        return Object.assign({}, row.question, { shareId: row.share_id, token: row.token });
      }
    } catch (e) {}
  }
  return getLocalShare(shareId, token);
}

async function uploadImage(tempFilePath) {
  if (!tempFilePath) return '';
  const auth = await ensureSession();
  if (auth.error || !auth.session) return tempFilePath;
  try {
    const fsm = wx.getFileSystemManager();
    const data = fsm.readFileSync(tempFilePath);
    const path = cloud.storage.userPath(
      currentUser() && currentUser().id ? currentUser().id : 'me',
      'figures/' + uid('img') + '.jpg'
    );
    const res = await cloud.storage.upload(path, data, { contentType: 'image/jpeg' });
    if (!res.error) return path;
  } catch (e) {}
  return tempFilePath;
}

async function imageUrl(path) {
  if (!path) return '';
  // 本地临时文件 / data URL / 绝对路径直接可用，不要拿去云端签名（签名失败会返回空，导致图不显示）
  if (/^data:/.test(path) || /^\//.test(path) ||
      /^wxfile:\/\//.test(path) || /^https?:\/\/(tmp|usr)\//.test(path)) return path;
  // 真正的 http(s) 远程图（含云端签名后的 URL）直接返回
  if (/^https?:\/\//.test(path)) return path;
  // 其余视为云端 storage key，换取临时签名 URL
  try {
    const res = await cloud.storage.createSignedUrl(path, 3600);
    if (!res.error && res.data) return res.data.url || res.data;
  } catch (e) {}
  // 签名失败时不要把路径吞掉：原样返回，至少本地可读的 key 还有机会显示
  return path;
}

function exportJSON() {
  return JSON.stringify({ app: 'zhidian-miniprogram', exportedAt: nowISO(), state: getState() }, null, 2);
}
function importJSON(text) {
  try {
    const obj = JSON.parse(text);
    const st = obj && obj.state ? obj.state : obj;
    if (!st || !Array.isArray(st.events)) return { ok: false, error: '不是知点备份' };
    state = normalize(st);
    save();
    return { ok: true, events: st.events.length, questions: Object.keys(st.questions || {}).length };
  } catch (e) {
    return { ok: false, error: '不是有效的 JSON' };
  }
}
function resetBlank() {
  const p = getState().profile, s = getState().settings;
  const cc = getState().customCauses, ck = getState().customKps, ke = getState().knowledgeExt;
  state = defaultState();
  state.profile = p; state.settings = s;
  state.customCauses = cc; state.customKps = ck; state.knowledgeExt = ke;
  save();
}

/* ---- 适配层：把 store 包装成各业务模块需要的 source ---- */
function identitySource() {
  return {
    getProfile: async function () { return getState().profile; },
    upsertProfile: async function (patch) {
      const s = getState();
      s.profile = Object.assign({}, s.profile, patch || {});
      save();
      return s.profile;
    },
    putFriend: async function (friendUid, data) {
      const s = getState();
      const row = Object.assign({}, s.friends[friendUid] || {}, data || {}, { friendUid, updatedAt: Date.now() });
      s.friends[friendUid] = row;
      save();
      return row;
    },
    getFriends: async function () { return Object.assign({}, getState().friends); },
    removeFriend: async function (friendUid) { delete getState().friends[friendUid]; save(); },
  };
}

function rankSource() {
  return {
    putRank: async function (row) {
      const s = getState();
      const key = row.uid + '|' + row.season + '|' + row.dimension + '|' + row.region_level;
      s.ranks[key] = Object.assign({}, row);
      save();
      return row;
    },
    getRanks: async function () { return Object.assign({}, getState().ranks); },
    addLike: async function (key, likerUid) {
      const s = getState();
      if (!s.likes[key]) s.likes[key] = { count: 0, users: {} };
      const row = s.likes[key];
      const added = !row.users[likerUid];
      if (added) { row.users[likerUid] = true; row.count++; }
      save();
      return { added, row };
    },
    getLikes: async function () { return Object.assign({}, getState().likes); },
  };
}

function skillsSource() {
  return {
    getSkills: async function () { return Object.assign({}, getState().skills); },
    putSkill: async function (card) {
      getState().skills[card.id] = Object.assign({}, card);
      save();
      return card;
    },
  };
}

function redoSource() {
  return {
    appendEvent: async function (payload) { return append(payload.e, payload); },
    getEvents: async function () { return getState().events; },
    putMedia: async function (key, data) {
      const s = getState();
      s.figures[key] = data && data.dataUrl ? data.dataUrl : '';
      save();
      return { key };
    },
  };
}

module.exports = {
  D, load, save, getState, append, defaultState, seedDemo,
  kpById, kpLabel, causeById, causeLabel, subjectName, typeName,
  questionDetail, wrongbook, isPriority, setPriority, addQuestion, removeQuestion,
  tagCause, kpChildrenOf, kpTreeFlat, addCustomKp, retagKp, setCueText, questionById,
  recordPractice, findExistingQuestion, homeStats, causeStats, subjectStats,
  activityDays, leaderboard, contacts, chatWith, sendMessage,
  createShare, getShare, uploadImage, imageUrl,
  exportJSON, importJSON, resetBlank, uid, dayKey,
  identitySource, rankSource, skillsSource, redoSource,
};
