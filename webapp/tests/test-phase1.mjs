/* 第一阶段验证：数据结构与云底座
 * 1) 数据源在本地实现下能读写、事件增量、导出导入
 * 2) 事件新增字段（uid/source_platform/source_role/confirm_latency）正确
 * 3) 派生层换源后，调用前期原版纯函数结果与原始数据一致
 * 4) 新规则 masteredKps（三次达标）与榜单数据源正确
 * 5) 失败路径（存储写满、无效导入）显式抛错，不静默
 */
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { loadCore, makeMemoryStorage } = require('./harness.js');
const { LocalDataSource, CloudDataSource, normalizeEvent, errorKind } = require('../src/datasource.js');
const { createDerived, MASTER_TIMES } = require('../src/derived.js');

let passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log('  PASS ' + name); }
  else { failed++; console.log('  FAIL ' + name + (detail ? ' — ' + detail : '')); }
}
function section(t) { console.log('\n== ' + t + ' =='); }

// ---------- 1. 本地数据源 CRUD ----------
section('1. 本地数据源 CRUD 与事件增量');
const storage = makeMemoryStorage();
const src = new LocalDataSource(storage);
await src.init();

await src.upsertProfile({ display_name: '测试用户', grade: '六年级', region_district: '海淀区' });
const profile = await src.getProfile();
check('资料写入读回', profile.display_name === '测试用户' && profile.grade === '六年级');

await src.putQuestion({
  id: 'Q1', kp: 'MATH.H1.ALG.001', subject: 'MATH', type: '解答',
  stem: '解方程 2x+3=7', answer: 'x=2', source_role: 'child', source_platform: 'DeepSeek',
  key_step: { prompt: '关键一步', kw: ['移项'] }, key_points: null, captured_at: Date.now()
});
const qs = await src.getQuestions();
check('题目写入读回', !!qs.Q1 && qs.Q1.answer === 'x=2');

const ev1 = await src.appendEvent({ e: 'captured', qid: 'Q1', kp: 'MATH.H1.ALG.001' }, {
  uid: 'u1', sourcePlatform: 'DeepSeek', sourceRole: 'child', confirmLatency: 2500, serverTime: 1700000000000
});
const ev2 = await src.appendEvent({ e: 'cause_tagged', qid: 'Q1', cause: 'calc' });
check('事件追加带新字段', ev1.uid === 'u1' && ev1.source_platform === 'DeepSeek' && ev1.source_role === 'child' && ev1.confirm_latency === 2500);
check('服务端时间戳生效', ev1.t === 1700000000000, String(ev1.t));
check('事件只追加有序号', ev2.id === ev1.id + 1);

const inc = await src.getEvents(ev1.id);
check('事件增量拉取', inc.length === 1 && inc[0].e === 'cause_tagged');

// ---------- 2. 事件字段规范 ----------
section('2. 事件字段规范');
const norm = normalizeEvent({ e: 'x', a: 1 }, { uid: 'u9', sourcePlatform: '豆包', confirmLatency: 12000 });
check('normalizeEvent 补字段', norm.uid === 'u9' && norm.source_platform === '豆包' && norm.confirm_latency === 12000);
check('confirmLatency>10s 可被识别为交互失败', norm.confirm_latency > 10000);

// ---------- 3. 派生层换源：调用前期原版纯函数 ----------
section('3. 派生层换源（复用前期 core.js 原版函数）');
const { ZD, DATA } = loadCore(makeMemoryStorage());
check('前期数据字典加载', !!DATA && !!DATA.CAUSES && DATA.CAUSES.length === 5);
check('前期核心层加载', typeof ZD.subjectOverview === 'function' && typeof ZD.gradeKeyStep === 'function');

// 构造快照：两道题 + 事件（模拟原始 localStorage 数据）
const now = Date.now();
const snapshot = {
  profile: { name: '我', stage: '高一下学期' },
  questions: {
    Q1: { id: 'Q1', kp: 'MATH.H1.ALG.001', subject: 'MATH', type: '解答', stem: '解方程 2x+3=7',
          answer: 'x=2', keyStep: { prompt: '关键一步', kw: ['移项'] }, keyPoints: null, capturedAt: now },
    Q2: { id: 'Q2', kp: 'MATH.H1.ALG.002', subject: 'MATH', type: '填空', stem: '计算 3+4',
          answer: '7', keyStep: { prompt: '关键一步', kw: ['相加'] }, keyPoints: null, capturedAt: now }
  },
  events: [
    { t: now - 90000000, e: 'captured', qid: 'Q1', kp: 'MATH.H1.ALG.001', subject: 'MATH' },
    { t: now - 80000000, e: 'cause_tagged', qid: 'Q1', cause: 'calc' },
    { t: now - 70000000, e: 'practice_done', qid: 'Q1', kp: 'MATH.H1.ALG.001', ok: true, text: '移项得 x=2' },
    { t: now - 60000000, e: 'captured', qid: 'Q2', kp: 'MATH.H1.ALG.002', subject: 'MATH' },
    { t: now - 50000000, e: 'practice_done', qid: 'Q2', kp: 'MATH.H1.ALG.002', ok: false, text: '' }
  ],
  knowledge: {}, media: {}
};

const derived = createDerived(ZD, snapshot);
// subjectOverview 需要 subjectId 参数，返回对象（前期契约）
const overview = derived.subjectOverview('MATH');
check('学科总览算法可用（换源后）', overview && overview.captured === 2 && overview.kpCount > 0, JSON.stringify(overview));
// questionDetail 返回字段是 qid（前期契约）
const detail = derived.questionDetail('Q1');
check('题目详情算法可用', detail && detail.qid === 'Q1' && detail.practiceOk === 1, JSON.stringify(detail && { qid: detail.qid, ok: detail.practiceOk }));
const home = derived.homeStats();
check('首页统计可用', home && typeof home === 'object');
const heat = derived.streakStats();
check('连续天数算法可用', heat && typeof heat === 'object');

// 判分函数仍是原版确定性逻辑
check('判分：命中关键词判对', derived._ZD.gradeKeyStep(snapshot.questions.Q1, '移项得到x=2').ok === true);
check('判分：未命中判错', derived._ZD.gradeKeyStep(snapshot.questions.Q1, '不知道').ok === false);
check('判分：缺 kw 不抛异常（兜底）', (() => {
  try { const r = derived._ZD.gradeKeyStep({ type: '填空', keyStep: {} }, '任意'); return r.noRubric === true; }
  catch (e) { return false; }
})());

// ---------- 4. 新规则：三次达标 ----------
section('4. 掌握度新规则（三次达标）');
const snap3 = {
  profile: {}, questions: {}, knowledge: {}, media: {},
  events: [
    { t: 1, e: 'practice_done', kp: 'K3', ok: true },
    { t: 2, e: 'practice_done', kp: 'K3', ok: true },
    { t: 3, e: 'practice_done', kp: 'K3', ok: true },
    { t: 4, e: 'practice_done', kp: 'K2', ok: true },
    { t: 5, e: 'practice_done', kp: 'K2', ok: true }
  ]
};
const d3 = createDerived(ZD, snap3);
const mastered = d3.masteredKps();
check('三次达标计入掌握', MASTER_TIMES === 3 && mastered.length === 1 && mastered[0].kp === 'K3', JSON.stringify(mastered));
const ranks = d3.rankSources();
check('榜单战力数据源 = 净掌握', ranks.power === 1, JSON.stringify(ranks));
check('五维赛道均有数值', ['power','equip','guild','partner','dungeon'].every(k => typeof ranks[k] === 'number'));

// ---------- 5. 导出导入与失败路径 ----------
section('5. 导出导入与失败路径');
const exported = await src.exportAll();
check('导出含全部数据', exported.events.length === 2 && !!exported.questions.Q1 && !!exported.profile);
const src2 = new LocalDataSource(makeMemoryStorage());
await src2.init();
await src2.importAll(exported);
const evs2 = await src2.getEvents(0);
check('导入后数据一致', evs2.length === 2 && (await src2.getQuestions()).Q1.answer === 'x=2');

// 存储写满显式失败
const full = new LocalDataSource({
  getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); }, removeItem: () => {}
});
await full.init();
let fullErr = null;
try { await full.appendEvent({ e: 'x' }); } catch (e) { fullErr = e; }
check('存储写满显式抛错（不静默）', !!fullErr && errorKind(fullErr) === 'quota');

// 无效导入显式失败
let impErr = null;
try { await src2.importAll(null); } catch (e) { impErr = e; }
check('无效导入显式抛错', !!impErr && errorKind(impErr) === 'unknown');

// 云适配器必须显式注入客户端
let cloudErr = null;
try { new CloudDataSource(null); } catch (e) { cloudErr = e; }
check('云适配器无客户端时拒绝构造（不伪造环境）', !!cloudErr);

// ---------- 汇总 ----------
console.log('\n========================================');
console.log(`第一阶段验证：通过 ${passed} / 失败 ${failed}`);
console.log('========================================');
process.exit(failed === 0 ? 0 : 1);
