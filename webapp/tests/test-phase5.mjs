/* 第五阶段验证：匿名多维榜单 + AI 技能柜 */
import assert from 'node:assert';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

const rank = require('../src/rank.js');
const skills = require('../src/skills.js');
const { LocalDataSource } = require('../src/datasource.js');

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; } else { fail++; console.log('FAIL', name, detail !== undefined ? JSON.stringify(detail) : ''); }
}
const store = () => ({ getItem: () => null, setItem: () => {}, removeItem: () => {} });

// ---------- 1. 五维计分：量 × 质 ----------
// 加权量 = mid*1.0*2 + hard*1.5*1 = 3.5；质量 = 0.5 + gain0.5 = 1.0 → 3.5
check('战力：加权净掌握×质量系数', rank.scoreOf('power', {
  mastered: 3, retired: 0, accuracyGain: 0.5, easy: 0, mid: 2, hard: 1
}).score === 3.5, rank.scoreOf('power', { mastered: 3, accuracyGain: 0.5, mid: 2, hard: 1 }));
check('战力：回退扣分且不为负', rank.scoreOf('power', {
  mastered: 1, retired: 5, easy: 1
}).score === 0);
check('战力：正确率提升放大质量', rank.scoreOf('power', { mastered: 2, mid: 2, accuracyGain: 1 }).score >
  rank.scoreOf('power', { mastered: 2, mid: 2, accuracyGain: 0 }).score);
check('装备：错因完整率高得分高', rank.scoreOf('equip', { questions: 10, subjects: 2, fullTagged: 10 }).score >
  rank.scoreOf('equip', { questions: 10, subjects: 2, fullTagged: 0 }).score);
check('装备：无标签打5折', rank.scoreOf('equip', { questions: 10, subjects: 0, fullTagged: 0 }).quality === 0.5);
check('公会：讲清率是关键质量系数', rank.scoreOf('guild', { asked: 4, confirmed: 4 }).score >
  rank.scoreOf('guild', { asked: 4, confirmed: 0 }).score);
check('公会：点赞不进学习分', rank.scoreOf('guild', { asked: 2, confirmed: 2, likes: 999 }).score ===
  rank.scoreOf('guild', { asked: 2, confirmed: 2 }).score);
check('伙伴：只算他人采纳与引用后做对', rank.scoreOf('partner', {
  skillsAdopted: 4, skillsUseful: 2, redoAfterUse: 1, selfPromote: 100
}).score > 0);
check('伙伴：自报字段不参与计分', rank.scoreOf('partner', { skillsAdopted: 0, selfPromote: 100 }).score === 0);
check('副本：难度系数与正确率生效', rank.scoreOf('dungeon', {
  completed: 2, difficulty: 1.5, cleared: 1, correct: 8, total: 8
}).score > rank.scoreOf('dungeon', { completed: 2, difficulty: 1, cleared: 0, correct: 0, total: 8 }).score);
check('未知维度抛错', (() => { try { rank.scoreOf('bogus', {}); return false; } catch (e) { return true; } })());
check('五维定义齐全', rank.DIM_KEYS.join(',') === 'power,equip,partner,guild,dungeon');

// ---------- 2. 段位与掉段保护 ----------
check('段位分档', rank.tierOf(5).name === '青铜' && rank.tierOf(35).name === '黄金' && rank.tierOf(160).name === '王者');
const guarded = rank.tierOf(93, '钻石'); // 钻石 min=100，差7分在保护带8内
check('掉段保护：只掉一级且在保护带内保留原段位', guarded.name === '钻石' && guarded.protected === true, guarded);
const dropped = rank.tierOf(50, '钻石');
check('掉段保护：跨多级不保护', dropped.name === '黄金' && dropped.protected === false, dropped);

// ---------- 3. 周期与区域可见层级 ----------
check('周榜标识格式', /^\d{4}-W\d{2}$/.test(rank.periodId(new Date('2026-12-01T10:00:00Z'), 'week')));
check('赛季标识格式', /^S\d{4}-Q[1-4]$/.test(rank.periodId(new Date('2026-12-01T10:00:00Z'), 'season')));
check('默认四级区域', rank.visibleLevels({}).join(',') === 'district,city,province,national');
check('隐藏精确区域去掉区级', !rank.visibleLevels({ hideExactRegion: true }).includes('district'));
check('关闭区域榜返回空', rank.visibleLevels({ disableRegionRank: true }).length === 0);

// ---------- 4. 结算与榜单呈现 ----------
const src = new LocalDataSource(store());
await src.init();
const rankApi = rank.createRank(src, {});
const settled = await rankApi.settle({
  uid: 'U-A', dimension: 'power', season: 'week',
  facts: { mastered: 3, mid: 2, hard: 1, accuracyGain: 0.5 },
  period: 'week', regionLevel: 'district', grade: '六年级',
  region: { city: '某市', district: '某区' }, now: 1000
});
check('结算写入快照', settled.score === 3.5 && settled.region_level === 'district', settled);
check('结算含段位与贡献标签', settled.tier === '青铜' && Array.isArray(settled.tags) && settled.tags.length === 3, settled);
check('ranks 已持久化', Object.keys(await src.getRanks()).length === 1);

const allSettled = await rankApi.settleAll({
  uid: 'U-A', period: 'week', regionLevel: 'district', now: 1100,
  facts: {
    power: { mastered: 3, mid: 2, hard: 1, accuracyGain: 0.5 },
    equip: { questions: 10, subjects: 2, fullTagged: 8 },
    guild: { asked: 3, confirmed: 2 },
    dungeon: { completed: 1, difficulty: 1.5, cleared: 1, correct: 5, total: 5 }
  }
});
check('五维只结算有数据的维度', Object.keys(allSettled).join(',') === 'power,equip,guild,dungeon', Object.keys(allSettled));

// 构造榜单快照
const rows = [
  { uid: 'U-A', dimension: 'power', score: 12, season: '2026-W49', region_level: 'district', grade: '六年级', nickname: '追风少年', system_code: 'ZD-AAAA-01', tier: '白银', tags: ['净掌握 3'] },
  { uid: 'U-B', dimension: 'power', score: 20, season: '2026-W49', region_level: 'district', grade: '六年级', nickname: '风一样的你', system_code: 'ZD-BBBB-02', tier: '白银', tags: [] },
  { uid: 'U-C', dimension: 'power', score: 8, season: '2026-W49', region_level: 'district', grade: '初一', nickname: '路人', system_code: 'ZD-CCCC-03', tier: '青铜', tags: [] },
  { uid: 'U-D', dimension: 'equip', score: 99, season: '2026-W49', region_level: 'district', grade: '六年级', nickname: '整理达人', system_code: 'ZD-DDDD-04', tier: '铂金', tags: [] }
];
const likes = { 'power|2026-W49|U-B': { count: 7 } };
// 注入一个"试图读备注"的 displayNames：公开榜不应调用它
let familiarCalled = false;
const lb = rankApi.leaderboard(rows, {
  dimension: 'power', season: '2026-W49', regionLevel: 'district', grade: '六年级',
  me: { uid: 'U-C' }, likes,
  context: 'public',
  displayNames: (r, ctx) => { if (ctx === 'familiar') familiarCalled = true; return r.map(x => ({ uid: x.uid, name: x.nickname, systemCode: x.system_code, viaRemark: false })); }
});
check('榜单过滤维度/区域/年级', lb.total === 2, lb.total);
check('榜单按分数降序且标注前三', lb.list[0].uid === 'U-B' && lb.list[0].rank === 1 && lb.list[0].top3 === true && lb.list[1].top3 === true);
check('公开榜不读备注（未调用熟人上下文）', familiarCalled === false && lb.context === 'public');
check('榜单条目含代号与声望', lb.list[0].systemCode === 'ZD-BBBB-02' && lb.list[0].reputation === 7, lb.list[0]);
check('我的位置固定悬浮（即使被年级过滤不在榜）', lb.me === null || lb.me.uid === 'U-C', lb.me);

// 熟人榜用备注
const fam = rankApi.leaderboard(rows, {
  dimension: 'power', season: '2026-W49', regionLevel: 'district',
  context: 'familiar',
  displayNames: (r) => r.map(x => ({ uid: x.uid, name: x.uid === 'U-B' ? '同桌小美' : x.nickname, nickname: x.nickname, systemCode: x.system_code, viaRemark: x.uid === 'U-B' }))
});
check('熟人榜用备注优先', fam.list[0].name === '同桌小美' && fam.list[0].viaRemark === true, fam.list[0]);

// 点赞只进声望不改分
const beforeScore = (await src.getRanks())['U-A|week|power|district'].score;
const lk1 = await rankApi.like('power', 'week', 'U-A', 'U-X');
const lk2 = await rankApi.like('power', 'week', 'U-A', 'U-X');
check('点赞第一次计入', lk1.added === true && lk1.reputation === 1, lk1);
check('同一人重复点赞去重', lk2.added === false && lk2.reputation === 1, lk2);
check('点赞不改变学习分', (await src.getRanks())['U-A|week|power|district'].score === beforeScore);

// ---------- 5. 技能柜：审核闸门 ----------
check('无来源被拒', skills.review({ name: '几何助手', type: '提示词', scene: '几何', usage: 'x', source_declared: false }).reason === 'NO_SOURCE');
check('自蒸馏skill缺依赖被拒', skills.review({ name: 'mySkill', type: '自蒸馏skill', scene: '几何', usage: 'x', source_declared: true }).reason === 'NO_DEPENDENCY');
check('营销广告被拒', skills.review({ name: '神器', type: '外部AI工具', scene: '全科', usage: '扫码加群领取', recommend: '好用', source_declared: true }).reason === 'AD_CONTENT');
check('合法技能卡通过审核', skills.review({ name: '辅助线讲解', type: '提示词', scene: '几何', usage: '输入题目得提示', source_declared: true }).ok === true);
check('相似判定', skills.similarity('几何辅助线讲解 初中数学', '几何辅助线讲解 初中数学') === 1);

const skApi = skills.createSkills(src, {});
const sub = await skApi.submit('U-A', {
  name: '辅助线讲解', type: '提示词', scene: '初中几何', usage: '输入几何题得辅助线提示',
  effect: '自评80%有效', recommend: '一步一动脑', ref_method: '窗口引用',
  source_declared: true
});
check('技能卡提交成功并上架', sub.ok === true && sub.card.status === 'approved', sub);
const dup = await skApi.submit('U-A', {
  name: '辅助线讲解', type: '提示词', scene: '初中几何', usage: '输入几何题得辅助线提示',
  source_declared: true
});
check('重复技能卡去重', dup.ok === false && dup.reason === 'DUPLICATE', dup);

// 采纳与三级计分
check('不能自采纳', (await skApi.adopt(sub.card.id, 'U-A', 'useful')).reason === 'SELF_ADOPT');
await skApi.adopt(sub.card.id, 'U-B', 'useful');
await skApi.adopt(sub.card.id, 'U-C', 'meh');
await skApi.call(sub.card.id);
const sc1 = skills.skillScore((await src.getSkills())[sub.card.id]);
check('采纳分只算反馈有用的', sc1.adopt === skills.W.adopt && sc1.usefulRate === 50, sc1);
check('单纯调用不加效果分', sc1.effect === 0);
check('引用后独立做对记效果分（最高权重）', (await skApi.recordEffect(sub.card.id, true)).ok === true);
const sc2 = skills.skillScore((await src.getSkills())[sub.card.id]);
check('效果分权重最高', sc2.effect === skills.W.effect && sc2.score > sc1.score, sc2);
check('未做对不记效果分', (await skApi.recordEffect(sub.card.id, false)).reason === 'REDO_NOT_OK');

const cab = await skApi.cabinet('U-A');
check('技能柜按类型分组', !!cab.groups['提示词'] && cab.count === 1, cab.groups);
check('技能柜附好评率', cab.list[0].computed.usefulRate === 50, cab.list[0].computed);
const pf = await skApi.partnerFacts('U-A');
check('partnerFacts 绑定他人采纳与独立做对', pf.skillsAdopted === 2 && pf.skillsUseful === 1 && pf.redoAfterUse === 1, pf);

// 失效标记
await skApi.markOffline(sub.card.id);
check('失效标记后不计入活跃', (await src.getSkills())[sub.card.id].status === 'offline' &&
  (await skApi.cabinet('U-A', { includeOffline: false })).count === 0);

// ---------- 6. 导出导入含新数据 ----------
const dump = await src.exportAll();
check('导出含 ranks/skills/likes', !!dump.ranks && !!dump.skills && !!dump.likes);
const src2 = new LocalDataSource(store());
await src2.importAll(dump);
check('导入保留技能卡', Object.keys(await src2.getSkills()).length === 1);

console.log(`\n第五阶段：通过 ${pass} 项` + (fail ? `，失败 ${fail} 项` : '，全部通过'));
if (fail) process.exit(1);
