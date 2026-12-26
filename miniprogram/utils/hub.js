// 知点小程序 · 业务模块统一入口（复用网页版第五阶段模块）
const store = require('./store');
const rankLib = require('./rank');
const skillsLib = require('./skills');
const identityLib = require('./identity');
const reflowLib = require('./reflow');
const redoLib = require('./redo');

const identity = identityLib.createIdentity(store.identitySource());
const rank = rankLib.createRank(store.rankSource());
const skills = skillsLib.createSkills(store.skillsSource());
const redo = redoLib.createRedo(store.redoSource());
const reflow = reflowLib.createReflow({ knowledge: store.D.KNOWLEDGE || [] });

// 从当前 state 计算五维 facts（供榜单结算；只输出可验证的行为量，剔除自报与点赞）
function rankFacts(state) {
  state = state || store.getState();
  const s = state;
  const evs = s.events || [];
  const questions = s.questions || {};

  // 战力：连续三次达标的题数（mastered 事件）+ 难度加权 + 正确率提升
  const masteredKps = {};
  evs.forEach(function (e) { if (e && e.e === 'mastered' && e.kp) masteredKps[e.kp] = true; });
  const masters = Object.keys(masteredKps).length;
  const gainEvents = evs.filter(function (e) { return e && e.e === 'practice_done' && e.ok; });
  const allPractice = evs.filter(function (e) { return e && e.e === 'practice_done'; });
  const accuracyGain = allPractice.length ? Math.min(1, gainEvents.length / allPractice.length) : 0;
  const diffCount = { easy: 0, mid: 0, hard: 0 };
  Object.keys(masteredKps).forEach(function (kp) {
    const k = store.kpById(kp);
    const d = k && k.diff;
    if (d === '易' || d === 'easy') diffCount.easy++;
    else if (d === '难' || d === 'hard') diffCount.hard++;
    else diffCount.mid++;
  });

  // 装备：有效录入去重 + 学科覆盖 + 错因标签完整率
  const captured = {}, subj = {}, tagged = {};
  evs.forEach(function (e) {
    if (e && e.e === 'captured' && e.qid) { captured[e.qid] = true; subj[e.subject || 'MATH'] = true; }
    if (e && e.e === 'cause_tagged' && e.qid) tagged[e.qid] = true;
  });
  const qCount = Object.keys(captured).length;
  const fullTagged = Object.keys(tagged).filter(function (qid) { return captured[qid]; }).length;

  // 伙伴：技能采纳/有用/引用后独立做对（剔除自报）
  let skillsAdopted = 0, skillsUseful = 0, redoAfterUse = 0;
  Object.keys(s.skills || {}).forEach(function (id) {
    const c = s.skills[id];
    skillsAdopted += c.adopt_count || 0;
    skillsUseful += c.useful_count || 0;
    redoAfterUse += c.effect_count || 0;
  });

  // 公会：提问数 + 讲清确认数（点赞不进学习分）
  const asked = evs.filter(function (e) { return e && e.e === 'question_shared'; }).length;
  const confirmed = evs.filter(function (e) { return e && e.e === 'explained_ok'; }).length;

  // 副本：专项挑战（topic_done）完成度与正确率
  const dungeonEv = evs.filter(function (e) { return e && e.e === 'topic_done'; });
  const total = dungeonEv.reduce(function (a, e) { return a + (e.count || 0); }, 0);
  const correct = dungeonEv.reduce(function (a, e) { return a + (e.right || 0); }, 0);

  return {
    power: { mastered: masters, retired: 0, accuracyGain, ...diffCount },
    equip: { questions: qCount, subjects: Object.keys(subj).length, fullTagged },
    partner: { skillsAdopted, skillsUseful, redoAfterUse, selfPromote: 0 },
    guild: { asked, confirmed, likes: 0 },
    dungeon: { completed: dungeonEv.length, cleared: dungeonEv.filter(function (e) { return e.rate >= 60; }).length,
      correct, total, difficulty: 1 },
  };
}

// 结算当前用户五维并生成榜单快照（本地演示：注入若干匿名对手行）
async function settleAndBoard(opts) {
  opts = opts || {};
  const s = store.getState();
  const profile = s.profile || {};
  const facts = rankFacts(s);
  const dimension = opts.dimension || 'power';
  const period = opts.period || 'week';
  const season = rankLib.periodId(Date.now(), period);
  const region = profile.region || {};
  const level = opts.regionLevel || 'district';

  // 结算自己
  await rank.settle({
    uid: 'me', dimension, facts: facts[dimension], period, season,
    regionLevel: level, region, grade: profile.grade || null,
    now: Date.now(),
  });

  // 汇总所有已结算行（含自己）
  const rows = Object.keys(s.ranks).map(function (k) { return s.ranks[k]; })
    .filter(function (r) { return r.dimension === dimension && r.season === season && r.region_level === level; });

  // 本地演示：若对手不足，注入匿名快照（不读任何备注）
  const DEMO_NAMES = ['星轨·7K2', '无声的舟', '折光·M4', '拾阶者', '夜航星', '纸上看海', '墨点·Q9', '长风'];
  const DEMO_CODES = ['ZD-7F3K-92', 'ZD-M2QX-41', 'ZD-A9PL-07', 'ZD-K4TN-66', 'ZD-R8WB-23', 'ZD-H6CJ-15', 'ZD-V3DS-88', 'ZD-Y5EF-39'];
  if (rows.length < 10) {
    for (let i = rows.length; i < 10; i++) {
      const score = Math.max(1, Math.round((55 - i * 4.5 + (dimension.length * 3)) * 10) / 10);
      rows.push({
        uid: 'demo_' + i, dimension, season, region_level: level,
        nickname: DEMO_NAMES[i % DEMO_NAMES.length], system_code: DEMO_CODES[i % DEMO_CODES.length],
        score, tier: rankLib.tierOf(score).name,
        tags: ['净掌握 ' + Math.max(1, 12 - i), '提升 ' + (40 - i * 3) + '%', '回退 0'],
        reward: {}, settled_at: Date.now(), demo: true,
      });
    }
  }

  const likes = store.getState().likes;
  return rank.leaderboard(rows, {
    dimension, season, regionLevel: level,
    grade: opts.grade || null,
    topN: 10,
    me: { uid: 'me' },
    context: 'public', // 公开榜：只认昵称+代号，绝不读备注
    likes,
  });
}

// 个人主页五维分（雷达用）
function profileRadar(state) {
  const s = state || store.getState();
  const facts = rankFacts(s);
  return rankLib.DIMENSIONS.map(function (d) {
    const r = rankLib.scoreOf(d.key, facts[d.key] || {});
    return { key: d.key, name: d.name, game: d.game, desc: d.desc, score: r.score,
      tags: r.tags, tier: rankLib.tierOf(r.score).name };
  });
}

module.exports = {
  identity, rank, skills, redo, reflow,
  rankLib, skillsLib, identityLib, reflowLib, redoLib,
  rankFacts, settleAndBoard, profileRadar,
};
