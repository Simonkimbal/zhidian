/* 知点 webapp · 核心层单测（Node vm，无浏览器）
 * 覆盖第一阶段优化：题型显示/内部值、错因顺序与自定义标签、
 * 同类错误次数（自然日去重）、五维筛选与时间倒序、备份兼容。
 * 用法：node webapp/tools/test-core.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const store = {};
const sandbox = {
  console, Date, JSON, Math, setTimeout, clearTimeout, Promise,
  localStorage: {
    getItem: k => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: k => { delete store[k]; }
  }
};
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'data.js'), 'utf8'), sandbox);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'core.js'), 'utf8'), sandbox);
const ZD = sandbox.ZD, D = sandbox.ZD_DATA;
ZD.init();

let pass = 0, fail = 0;
function t(name, ok, detail) {
  if (ok) pass++; else fail++;
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (detail ? '  [' + detail + ']' : ''));
}

/* 1. 题型 */
const typePairs = D.TYPES.map(x => x.value + '|' + x.name);
t('题型 5 项且显示名正确', JSON.stringify(typePairs) === JSON.stringify([
  '选择|单项选择', '多选|多项选择', '填空|填空', '解答|解答', '证明|证明'
]), typePairs.join(', '));
t('内部值仍兼容题库', D.QUESTIONS.every(q => D.TYPE_NAMES[q.type]), '');
t('证明有错因预置', Array.isArray(D.CAUSE_PRESET['证明']));

/* 2. 错因顺序与改名（2026-11-14 第二阶段：移除「公式定理用错」） */
const names = D.CAUSES.map(c => c.name);
t('一级错因为 5 个', names.length === 5, names.join('/'));
t('顺序与名称', names.join('|') === '概念混淆|计算失误|审题偏差|没有思路|其他（自定义）', names.join('|'));
t('公式定理用错已从可选项移除',
  names.indexOf('公式定理用错') < 0 && D.CAUSES.every(c => c.id !== 'formula'));
t('题型预置不再引用 formula',
  Object.keys(D.CAUSE_PRESET).every(k => D.CAUSE_PRESET[k].indexOf('formula') < 0));
t('历史标签保留只读显示名', D.LEGACY_CAUSE_NAMES.formula === '公式定理用错');
t('只有「其他」开放自定义', D.CAUSES.filter(c => c.custom).length === 1 && D.CAUSES[4].custom === true);
t('审题/计算不讲题，其余讲题',
  D.CAUSES.filter(c => !c.lecture).map(c => c.id).sort().join(',') === 'calc,read');

/* 3. 自定义标签库 */
t('初始标签库为空', ZD.customCauseMatches('').length === 0);
ZD.registerCustomCause('单位换算总错');
ZD.registerCustomCause('分类讨论漏情况');
ZD.registerCustomCause('Unit Error');
t('检索「单位」命中 1 条', ZD.customCauseMatches('单位').join() === '单位换算总错');
t('输入更细仍命中（子串）', ZD.customCauseMatches('单位换算').join() === '单位换算总错');
t('不匹配时结果渐缩为 0', ZD.customCauseMatches('完全无关').length === 0);
t('英文大小写不敏感', ZD.customCauseMatches('unit').join() === 'Unit Error');
t('空输入返回全部历史', ZD.customCauseMatches('').length === 3);
ZD.registerCustomCause('单位换算总错');
t('重复注册去重并提到最前', ZD.state.customCauses.length === 3 && ZD.state.customCauses[0] === '单位换算总错');
t('标签长度截断 20 字', ZD.registerCustomCause('一'.repeat(30)).length === 20);
t('空白标签被拒绝', ZD.registerCustomCause('   ') === null);

/* 4. 同类错误次数：同 kp + 同错因，按自然日去重 */
const DAY = 86400000, now = Date.now();
/* 「同一天的第二条」固定落在当天 13:00：不能用 now-2*DAY+3600000，
   否则 23 点后跑测试会跨零点，被按自然日去重多算一天（2026-11-14 实测）。 */
function noon(t) { var d = new Date(t); d.setHours(12, 0, 0, 0); return d.getTime(); }
function addQ(id, kp, type, ts, cause, subject) {
  ZD.state.questions[id] = {
    id: id, kp: kp, type: type, stem: '题干 ' + id, answer: 'A',
    turn: '关键是测试', keyStep: { prompt: '写关键一步', kw: ['关键'] }
  };
  ZD.state.events.push({ t: ts, e: 'captured', qid: id, kp: kp, subject: subject || 'MATH' });
  if (cause) ZD.state.events.push({ t: ts + 1, e: 'cause_tagged', qid: id, cause: cause });
}
addQ('T1', 'MATH.H1.ALG.004', '选择', now - 4 * DAY, 'calc');
addQ('T2', 'MATH.H1.ALG.004', '选择', now - 3 * DAY, 'calc');
addQ('T3', 'MATH.H1.ALG.004', '选择', now - 2 * DAY, 'calc');
addQ('T4', 'MATH.H1.ALG.004', '选择', noon(now - 2 * DAY) + 3600000, 'calc'); // 同一天，应去重
addQ('T5', 'MATH.H1.ALG.001', '填空', now - 1 * DAY, 'read');           // 高一上，另一组
const counts = ZD.repeatCounts();
const key1 = 'MATH.H1.ALG.004|calc', key2 = 'MATH.H1.ALG.001|read';
t('同一天重复不虚增（3 天 = 3 次）', counts[key1] === 3, String(counts[key1]));
t('另一独立组 = 1 次', counts[key2] === 1, String(counts[key2]));
t('次数分档 3 → 2–4', ZD.repeatBand(3) === '2-4');
t('次数分档 1 → 1 次', ZD.repeatBand(1) === '1');
t('次数分档 5 → 5 次及以上', ZD.repeatBand(5) === '5+' && ZD.repeatBand(20) === '5+');

/* 5. wrongbook：五维筛选 + 时间倒序 */
const all = ZD.wrongbook({ subject: 'MATH' });
t('共 5 条错题', all.length === 5, String(all.length));
t('按录入时间由近到远', all.every((x, i) => i === 0 || all[i - 1].capturedAt >= x.capturedAt));
t('按学段筛选（高一上）', ZD.wrongbook({ subject: 'MATH', grade: '高一上' }).length === 1);
t('按学段筛选（高一下）', ZD.wrongbook({ subject: 'MATH', grade: '高一下' }).length === 4);
t('按知识点筛选', ZD.wrongbook({ subject: 'MATH', kp: 'MATH.H1.ALG.001' }).length === 1);
t('按错因筛选', ZD.wrongbook({ subject: 'MATH', cause: 'calc' }).length === 4);
t('按同类次数筛选 2–4', ZD.wrongbook({ subject: 'MATH', repeat: '2-4' }).length === 4);
t('按同类次数筛选 1 次', ZD.wrongbook({ subject: 'MATH', repeat: '1' }).length === 1);
t('按状态筛选', ZD.wrongbook({ subject: 'MATH', status: 'active' }).length === 5);
t('按学科筛选（无数据）', ZD.wrongbook({ subject: 'PHYS' }).length === 0);
t('多维叠加生效', ZD.wrongbook({ subject: 'MATH', grade: '高一上', repeat: '1', cause: 'read' }).length === 1);
const t1 = all.filter(x => x.qid === 'T1')[0];
t('详情带学段/题型名/同类次数',
  t1.grade === '高一下' && t1.typeName === '单项选择' && t1.repeatCount === 3,
  JSON.stringify({ grade: t1.grade, type: t1.typeName, n: t1.repeatCount }));
t('causeLabel 普通标签显示一级名称', ZD.causeLabel({ cause: 'calc' }) === '计算失误');
t('causeLabel 自定义标签显示用户原话', ZD.causeLabel({ cause: 'unclear', sub: '单位换算总错' }) === '单位换算总错');
t('causeLabel 未标注不报错', ZD.causeLabel({ cause: null }) === '未选错因');

/* 6. 备份与清空 */
const backup = ZD.exportJSON();
ZD.importJSON(backup);
t('导出导入往返带标签库', ZD.state.customCauses.length === 4 && ZD.state.events.length === 10);
ZD.importJSON(JSON.stringify({ state: { events: [], questions: {} } }));
t('老备份缺 customCauses 自动补齐', Array.isArray(ZD.state.customCauses) && ZD.state.customCauses.length === 0);
ZD.state.customCauses = ['历史标签'];
ZD.resetBlank();
t('清空起点保留称呼/设置/标签库',
  ZD.state.customCauses.join() === '历史标签' && ZD.state.events.length === 0);

/* 7. 判分与选题不受新题型影响 */
t('证明题按关键一步判分（不用 AI）',
  ZD.gradeKeyStep({ type: '证明', keyStep: { kw: ['关键'] } }, '我写了关键').ok === true);
t('证明题未写关键一步判否',
  ZD.gradeKeyStep({ type: '证明', keyStep: { kw: ['关键'] } }, '没写').ok === false);
t('阶段自测仍只抽单向/多项选择',
  ZD.pickQuiz(['高一上', '高一下'], 5).every(q => q.type === '选择' || q.type === '多选'));

/* 8. 知识点分析：按自然日三段聚合 + 错因饼图 + 专题视图 */
const KP = 'MATH.H1.TRI.001';
const d0 = new Date();
const base = new Date(d0.getFullYear(), d0.getMonth(), d0.getDate(), 10, 0, 0).getTime();
function addSeriesQ(id, pra) {
  ZD.state.questions[id] = {
    id: id, kp: KP, type: '选择', stem: '图表 ' + id, answer: 'A',
    turn: '关键是测试', keyStep: { prompt: '写关键一步', kw: ['关键'] }
  };
  if (pra) ZD.state.questions[id].practiceOf = 'X1';
}
['X1', 'X2', 'X3'].forEach(id => addSeriesQ(id));
ZD.state.events.push({ t: base + 1000, e: 'captured', qid: 'X1', kp: KP, subject: 'MATH' });
ZD.state.events.push({ t: base + 2000, e: 'captured', qid: 'X2', kp: KP, subject: 'MATH' });
ZD.state.events.push({ t: base + 3000, e: 'cause_tagged', qid: 'X1', cause: 'concept' });
ZD.state.events.push({ t: base + 4000, e: 'cause_tagged', qid: 'X2', cause: 'calc' });
for (let i = 1; i <= 5; i++) {
  const id = 'XP' + i; addSeriesQ(id, true);
  ZD.state.events.push({ t: base + 5000 + i * 100, e: 'practice_started', qid: id, kp: KP });
  ZD.state.events.push({ t: base + 6000 + i * 100, e: 'practice_done', qid: id, kp: KP, ok: i <= 2 });
}
addSeriesQ('XP6', true);
ZD.state.events.push({ t: base + 9000, e: 'practice_started', qid: 'XP6', kp: KP }); // 未作答
ZD.state.events.push({ t: base - DAY + 1000, e: 'captured', qid: 'X3', kp: KP, subject: 'MATH' });
ZD.state.events.push({ t: base - DAY + 2000, e: 'cause_tagged', qid: 'X3', cause: 'concept' });

const series = ZD.kpDailySeries(KP);
t('按自然日分成 2 组', series.length === 2, series.map(s => s.date + ':' + s.total).join(' / '));
const today = series[series.length - 1];
t('当天柱高 = 2 录入 + 2 答对 + 3 答错 = 7',
  today.captured === 2 && today.ok === 2 && today.ng === 3 && today.total === 7,
  JSON.stringify({ c: today.captured, ok: today.ok, ng: today.ng, total: today.total }));
t('未作答训练题不计柱高', today.pending === 1 && today.total === 7, String(today.pending));
t('qids 列全当天 7 道题', today.qids.length === 7, String(today.qids.length));
t('按日期升序（前一天 1 道）', series[0].total === 1 && series[1].total === 7);

const pie = ZD.kpCausePie(KP);
t('饼图只统计拍录错题 3 道（训练题不计入）', pie.total === 3, String(pie.total));
t('饼图按 2 类错因分块', pie.parts.length === 2 &&
  pie.parts.find(p => p.id === 'concept').count === 2 &&
  pie.parts.find(p => p.id === 'calc').count === 1, JSON.stringify(pie.parts.map(p => p.id + ':' + p.count)));
t('饼图百分比合计 100', pie.parts.reduce((s, p) => s + p.percent, 0) === 100);

const normal = ZD.wrongbook({ subject: 'MATH', kp: KP });
t('默认错题本不含训练题', normal.length === 3 && normal.every(x => !x.isPractice), String(normal.length));
const topic = ZD.wrongbook({ subject: 'MATH', kp: KP, date: ZD.dayKey(base), includePractice: true });
t('专题视图含 7 道（2 录入 + 5 训练）',
  topic.length === 7 && topic.filter(x => x.isPractice).length === 5, String(topic.length));
t('未作答训练题不进专题列表（条数与柱高一致）', topic.every(x => x.qid !== 'XP6'));
t('专题视图按时间由近到远', topic.every((x, i) => i === 0 || topic[i - 1].capturedAt >= x.capturedAt));
t('训练题详情带判定状态', topic.filter(x => x.isPractice).every(x => x.causeLabel.indexOf('训练·') === 0));
t('按错因筛选 concept', ZD.wrongbook({ subject: 'MATH', kp: KP, cause: 'concept' }).length === 2);
t('按未选错因筛选', ZD.wrongbook({ subject: 'MATH', kp: KP, cause: 'untagged' }).length === 0);

/* 历史 formula：事件流 append-only，只保留只读显示，不改旧记录 */
addSeriesQ('X4');
ZD.state.events.push({ t: base + 10000, e: 'captured', qid: 'X4', kp: KP, subject: 'MATH' });
ZD.state.events.push({ t: base + 11000, e: 'cause_tagged', qid: 'X4', cause: 'formula' });
t('历史 formula 显示原名', ZD.causeLabel({ cause: 'formula' }) === '公式定理用错');
t('历史 formula 在饼图如实成块', ZD.kpCausePie(KP).parts.some(p => p.id === 'formula' && p.name === '公式定理用错'));
t('历史 formula 仍可筛出', ZD.wrongbook({ subject: 'MATH', kp: KP, cause: 'formula' }).length === 1);

/* 拍照方向：EXIF 解析 / 转正矩阵 / 防重复旋转（横拍照片竖排显示的根因修复） */
/* 构造一个最小 JPEG：SOI + APP1(Exif, orientation=6, 小端) + SOF0(原始 4032×3024) + EOI */
function makeExifJpeg(orientation, rawW, rawH) {
  var tiff = [0x49,0x49,0x2A,0x00, 0x08,0,0,0]; // II, 42, IFD0@8
  tiff.push(0x01,0x00);                          // 1 个条目
  tiff.push(0x12,0x01, 0x03,0x00, 0x01,0,0,0);   // tag 0x0112, SHORT, count 1
  tiff.push((orientation & 0xff), (orientation >> 8) & 0xff, 0,0); // value
  tiff.push(0,0,0,0);                            // next IFD
  var exif = [0x45,0x78,0x69,0x66,0,0];          // "Exif\0\0"
  exif = exif.concat(tiff);
  var app1Len = exif.length + 2;
  var app1 = [0xFF,0xE1, (app1Len>>8)&0xff, app1Len&0xff].concat(exif);
  var sof = [0xFF,0xC0, 0x00,0x0B, 0x08, (rawH>>8)&0xff, rawH&0xff,
             (rawW>>8)&0xff, rawW&0xff, 0x01, 0x01,0x11,0x00];
  var bytes = [0xFF,0xD8].concat(app1, sof, [0xFF,0xD9]);
  return new Uint8Array(bytes).buffer;
}
t('exifInfo 解析方向 6 与原始宽高（横拍竖存）', (function () {
  var o = ZD.exifInfo(makeExifJpeg(6, 4032, 3024));
  return o.orientation === 6 && o.width === 4032 && o.height === 3024;
})());
t('exifInfo 非 JPEG / 空 buffer 安全返回默认', (function () {
  var a = ZD.exifInfo(null), b = ZD.exifInfo(new Uint8Array([1,2,3]).buffer);
  var c = ZD.exifInfo(new Uint8Array([0xFF,0xD8,0xFF,0xD9]).buffer);
  return a.orientation === 1 && b.orientation === 1 && c.orientation === 1 && c.width === 0;
})());
t('uprightSpec 方向 6/8 宽高互换，1/3 不变', (function () {
  var s6 = ZD.uprightSpec(6, 4032, 3024);
  var s8 = ZD.uprightSpec(8, 4032, 3024);
  var s1 = ZD.uprightSpec(1, 4032, 3024);
  var s3 = ZD.uprightSpec(3, 4032, 3024);
  return s6.width === 3024 && s6.height === 4032 && s6.m.join(',') === '0,1,-1,0,3024,0' &&
    s8.width === 3024 && s8.height === 4032 &&
    s1.width === 4032 && s1.height === 3024 && s1.m.join(',') === '1,0,0,1,0,0' &&
    s3.width === 4032 && s3.height === 3024 && s3.m.join(',') === '-1,0,0,-1,4032,3024';
})());
t('uprightSpec 非法方向归 1', (function () {
  var s = ZD.uprightSpec(99, 10, 20);
  return s.orientation === 1 && s.width === 10 && s.height === 20;
})());
t('browserAppliedExif 只在宽高互换时判已转向（防重复旋转）', (function () {
  var f = ZD.browserAppliedExif;
  return f(6, 4032, 3024, 3024, 4032) === true &&   // 浏览器已按 EXIF 转好
    f(6, 4032, 3024, 4032, 3024) === false &&       // 浏览器没转，需自己转
    f(1, 4032, 3024, 4032, 3024) === false &&       // 方向1永远不需转
    f(6, 0, 0, 3024, 4032) === false;               // 无原始尺寸时保守不重复转
})());

/* 9. 活跃热力图：全局按日聚合 / 强度分档 / 网格补零 / 连续天数（纯本地派生） */
t('heatLevel 分档边界正确', ZD.heatLevel(0) === 0 && ZD.heatLevel(1) === 1 &&
  ZD.heatLevel(2) === 2 && ZD.heatLevel(4) === 3 && ZD.heatLevel(7) === 4 &&
  ZD.heatLevel(999) === 4, [0,1,2,4,7,999].map(n => ZD.heatLevel(n)).join(','));
t('heatLevel 负数与空值归 0', ZD.heatLevel(-3) === 0 && ZD.heatLevel(null) === 0 && ZD.heatLevel('x') === 0);
t('activityByDay 聚合全局事件（含非 kp 事件）', (function () {
  var by = ZD.activityByDay();
  var todayRec = by.filter(x => x.date === ZD.dayKey(base))[0];
  /* 当天已有 2 录入 + 5 答对/答错 + 3 cause_tagged + captured X4 等：total 必为正且分科不丢 */
  return !!todayRec && todayRec.captured >= 3 && todayRec.total > todayRec.captured;
})());
t('activityByDay 按日期升序', (function () {
  var by = ZD.activityByDay();
  return by.every((x, i) => i === 0 || by[i-1].date <= x.date);
})());
t('heatmapGrid 补零且不含未来日期', (function () {
  var by = ZD.activityByDay();
  var _bd = new Date(base);
  var now = new Date(_bd.getFullYear(), _bd.getMonth(), _bd.getDate(), 12, 0, 0).getTime();
  var g = ZD.heatmapGrid(by, 4, now);
  var keys = g.cells.map(c => c.date);
  var uniq = new Set(keys);
  function ms(k) { var p = k.split('-').map(Number); return new Date(p[0], p[1]-1, p[2]).getTime(); }
  return g.cells.length >= 22 && g.cells.length <= 35 && uniq.size === keys.length &&
    keys.every(k => ms(k) <= ms(g.today)) && keys[keys.length - 1] === g.today && g.max >= 1;
})());
t('heatmapGrid 网格从第 0 列首日周日起连续', (function () {
  var _bd = new Date(base);
  var now = new Date(_bd.getFullYear(), _bd.getMonth(), _bd.getDate(), 12, 0, 0).getTime();
  var g = ZD.heatmapGrid([], 2, now);
  var p0 = g.cells[0].date.split('-').map(Number);
  /* 对齐整周后格数会 >= weeks*7；首日必须是周日，末日是今天，逐日连续 */
  var contiguous = g.cells.every((c, i) => i === 0 ||
    (function (a, b) { var x=a.split('-').map(Number), y=b.split('-').map(Number);
      return new Date(y[0],y[1]-1,y[2]).getTime() - new Date(x[0],x[1]-1,x[2]).getTime() === 86400000;
    })(g.cells[i-1].date, c.date));
  return new Date(p0[0], p0[1]-1, p0[2]).getDay() === 0 &&
    g.cells.length >= 14 && g.cells.length <= 21 && g.cells[g.cells.length-1].date === g.today && contiguous;
})());
/* 热力图自适应周数：窄屏少显示几周，格子尺寸不变，保证一屏放下（无需横滑看最新日期） */
t('heatmapWeeksForWidth 窄屏收缩、宽屏封顶 26 周', (function () {
  var f = ZD.heatmapWeeksForWidth;
  var phone = f(358, 13, 3, 22, 4);   // 390px 视口可用宽
  var small = f(288, 13, 3, 22, 4);   // 320px 视口可用宽
  var wide = f(528, 13, 3, 22, 4);    // 560px 容器可用宽
  /* 每列占 16px，phone: floor((358-26)/16)=20 → -1=19；small: floor((288-26)/16)=16 → 15 */
  return phone > small && phone >= 8 && phone <= 26 && wide === 26 &&
    small >= 8 && f(0) === 26 && f(null) === 26;
})());
t('heatmapWeeksForWidth 各档宽度都能一屏放下', (function () {
  var cell = 13, gap = 3, left = 22, rightPad = 4;
  return [288, 320, 358, 420, 528].every(function (avail) {
    var w = ZD.heatmapWeeksForWidth(avail, cell, gap, left, rightPad);
    /* 最坏情况对齐整周多一列，也要 <= 可用宽 */
    return left + (w + 1) * (cell + gap) + rightPad <= avail;
  });
})());
t('streakStats 连续天数与活跃天数', (function () {
  var _bd = new Date(base);
  var mk = n => new Date(_bd.getFullYear(), _bd.getMonth(), _bd.getDate() - n, 12, 0, 0).getTime();
  var days = [{date: ZD.dayKey(mk(0)), total: 2}, {date: ZD.dayKey(mk(1)), total: 1},
    {date: ZD.dayKey(mk(2)), total: 3}, {date: ZD.dayKey(mk(5)), total: 1}];
  var st = ZD.streakStats(days, mk(0));
  return st.current === 3 && st.longest === 3 && st.activeDays === 4;
})());
t('streakStats 今天无记录从昨天起算', (function () {
  var _bd = new Date(base);
  var mk = n => new Date(_bd.getFullYear(), _bd.getMonth(), _bd.getDate() - n, 12, 0, 0).getTime();
  var days = [{date: ZD.dayKey(mk(1)), total: 1}];
  return ZD.streakStats(days, mk(0)).current === 1;
})());

/* 10. 线索栏诊断白名单（方案A，与 annotate 同通道产出） */
t('sanitizeDiagnosis 客观题保留并夹紧', (function () {
  var d = ZD.sanitizeDiagnosis({ cue: '  可能是  这里 <b>越界</b>  ', selfTest: '  自己重做一遍看看  ' }, { type: '选择' });
  return d.cue.indexOf('<') < 0 && d.cue.indexOf('可能是') === 0 &&
    d.selfTest === '自己重做一遍看看' && d.cue.length <= 24 && d.selfTest.length <= 20;
})(), JSON.stringify(ZD.sanitizeDiagnosis({ cue: '可能是这里越界' }, { type: '选择' })));
t('sanitizeDiagnosis 主观题留空、填空属客观题保留', (function () {
  var d1 = ZD.sanitizeDiagnosis({ cue: '有值' }, { type: '解答' });
  var d2 = ZD.sanitizeDiagnosis({ cue: '有值' }, { type: '证明' });
  var d3 = ZD.sanitizeDiagnosis({ cue: '有值' }, { type: '填空' });
  return d1.cue === '' && d2.cue === '' && d3.cue === '有值';
})());
t('sanitizeDiagnosis 空对象/缺题安全返回空', (function () {
  var a = ZD.sanitizeDiagnosis(null, { type: '选择' });
  var b = ZD.sanitizeDiagnosis({}, null);
  return a.cue === '' && a.selfTest === '' && b.cue === '' && b.selfTest === '';
})());

t('hasOptionContent 识别纯标号空壳选项', (function () {
  var empties = ['A.', 'A', 'B、', 'C．', 'D:', '（E）', '(F)', ' G ', 'H；', ''];
  return empties.every(function (s) { return ZD.hasOptionContent(s) === false; });
})(), '纯 A./B/（C）等应判空');
t('hasOptionContent 保留有实质内容的选项', (function () {
  var fulls = ['A. 3+2i', 'B、x>1', 'C．图象如图', 'D see figure', 'x>0', 'A.2', '（A）正确'];
  return fulls.every(function (s) { return ZD.hasOptionContent(s) === true; });
})(), '带文字/数字/符号的真选项应保留');

/* 11. 详情页数据层：补拍图 / 优先星 / 抽取答对 / 抽题优先 */
t('补拍图存取带溯源事件', (function () {
  var before = ZD.state.events.length;
  ZD.setAnswerPhoto('VP1', 'data:image/jpeg;base64,AAAA');
  var ok = ZD.getAnswerPhoto('VP1') === 'data:image/jpeg;base64,AAAA' &&
    ZD.state.events.length === before + 1 && ZD.state.events[before].e === 'answer_photo_saved';
  ZD.removeAnswerPhoto('VP1');
  return ok && !ZD.getAnswerPhoto('VP1') && ZD.state.events[before + 1].e === 'answer_photo_removed';
})());
t('补拍图随备份导出导入', (function () {
  ZD.setAnswerPhoto('VP2', 'data:image/jpeg;base64,BBBB');
  ZD.importJSON(ZD.exportJSON());
  return ZD.getAnswerPhoto('VP2') === 'data:image/jpeg;base64,BBBB';
})());
t('老备份缺 media 自动补齐', (function () {
  ZD.importJSON(JSON.stringify({ state: { events: [], questions: {} } }));
  return !!ZD.state.media && typeof ZD.state.media === 'object' && !ZD.getAnswerPhoto('VP2');
})());
t('星星以最后一个事件为准', (function () {
  ZD.setPriority('S1', true); ZD.setPriority('S1', false); ZD.setPriority('S1', true);
  return ZD.isPriority('S1') && ZD.priorityQids().indexOf('S1') >= 0;
})());
t('取消星星移出优先组题', (function () {
  ZD.setPriority('S1', false);
  return !ZD.isPriority('S1') && ZD.priorityQids().indexOf('S1') < 0;
})());
t('*／* 分母=抽取次数 分子=答对次数', (function () {
  ZD.recordPicked('S2', 'quiz'); ZD.recordPicked('S2', 'practice');
  ZD.recordAnswered('S2', true); ZD.recordAnswered('S2', false);
  var s = ZD.qStats('S2');
  return s.picked === 2 && s.right === 1 && s.recent.length === 2 && s.recent[0].ok === false;
})());
t('带星题优先进入自测且不独占整场', (function () {
  var grades = D.QUIZ_STAGES[0].grades;
  var q0 = D.QUESTIONS.filter(function (q) {
    var kp = ZD.kpById(q.kp);
    return (q.type === '选择' || q.type === '多选') && kp && grades.indexOf(kp.grade) >= 0;
  })[0];
  if (!q0) return true;
  var copy = JSON.parse(JSON.stringify(q0)); copy.id = 'SZ1';
  ZD.state.questions.SZ1 = copy;
  ZD.setPriority('SZ1', true);
  var qs = ZD.pickQuiz(grades, 5);
  return qs.some(function (q) { return q.id === 'SZ1'; }) && qs.length >= 3 && qs.length <= 5;
})());
t('questionDetail 带原始作答 / 补拍需求 / 优先级 / 统计', (function () {
  var qid = 'SD1';
  ZD.state.questions[qid] = {
    id: qid, kp: KP, type: '证明', stem: '证明题题干', answer: '略',
    turn: '关键转折', analysis: '完整解析', keyStep: { prompt: '写出关键一步', kw: ['关键'] }
  };
  ZD.state.events.push({ t: Date.now(), e: 'captured', qid: qid, kp: KP, subject: 'MATH', myAnswer: '' });
  ZD.setPriority(qid, true); ZD.recordPicked(qid, 'quiz'); ZD.recordAnswered(qid, true);
  var d = ZD.questionDetail(qid);
  return d.needsPhoto && d.priority && d.stats.picked === 1 && d.stats.right === 1;
})());

/* 12. 录入去重与错误次数 */
t('录入去重：题干归一化完全一致才命中', (function () {
  ZD.importJSON(JSON.stringify({ state: { events: [], questions: {} } }));
  var qid = 'DUP1';
  ZD.state.questions[qid] = { id: qid, kp: KP, type: '选择', stem: '  函数 f(x)=2x   的奇偶性  ', answer: 'A' };
  ZD.state.events.push({ t: Date.now(), e: 'captured', qid: qid, kp: KP, subject: 'MATH' });
  var hitSame = ZD.findExistingQuestion('函数 F(X)=2X 的奇偶性', KP);
  var noHit = ZD.findExistingQuestion('完全不同的题干', KP);
  return hitSame === qid && noHit === null;
})());
t('录入去重：已在错题本则记一次错误 +1', (function () {
  var qid = 'DUP1';
  var before = ZD.questionDetail(qid).errorCount;
  ZD.append('recorded_again', { qid: qid, kp: KP, t: Date.now() });
  var after = ZD.questionDetail(qid).errorCount;
  return before === 1 && after === before + 1;
})());

/* 13. 多题识别：选题页标识（题号优先，否则前 8 字） */
t('题号提取：主干最前面数字', (function () {
  return ZD.extractQNumber('1. 求函数奇偶性') === '1' &&
    ZD.extractQNumber('(2) 化简表达式') === '2' &&
    ZD.extractQNumber('没有题号的题干') === null;
})());
t('选题标识：都有题号用题号', (function () {
  var l = ZD.pickIdentifiers([
    { stem: '1. 求 f(x)=2x 的奇偶性' }, { stem: '2. 解不等式' }, { stem: '3. 求积分' }
  ]);
  return JSON.stringify(l) === JSON.stringify(['1', '2', '3']);
})());
t('选题标识：无一致题号用前 8 字', (function () {
  var l = ZD.pickIdentifiers([
    { stem: '三角函数求值与化简的综合题' }, { stem: '向量数量积的坐标运算' }, { stem: '数列求和的错位相减' }
  ]);
  return l.length === 3 && l.every(function (s) { return s.length >= 8 && s.length <= 9; }) &&
    l[0].indexOf('三角函数') === 0;
})());
t('选题标识：混合规格回退前 8 字', (function () {
  var l = ZD.pickIdentifiers([{ stem: '1. 求奇偶性' }, { stem: '没有前缀的题' }]);
  return l.length === 2 && l[0].length > 0 && l[1].length > 0;
})());
t('不完整题过滤：只保留 complete!==false 的题', (function () {
  var qs = [
    { stem: '1. 完整题' }, { stem: '2. 不完整', complete: false }, { stem: '3. 也完整' }
  ];
  var kept = ZD.filterComplete(qs);
  return kept.length === 2 && kept[0].stem === '1. 完整题' && kept[1].stem === '3. 也完整';
})());
t('不完整题过滤：空/undefined 安全', (function () {
  return ZD.filterComplete(null).length === 0 && ZD.filterComplete([]).length === 0 &&
    ZD.filterComplete([{ stem: 'x' }]).length === 1;
})());

/* 题图通道：一次拍照存一份整页原图，同批题共用 key；随备份往返、老备份自动补齐 */
t('题图写入/读取返回落库结果', (function () {
  var ok = ZD.setFigure('FTEST', 'data:image/jpeg;base64,TEST2');
  return ok === true && ZD.getFigure('FTEST') === 'data:image/jpeg;base64,TEST2' &&
    ZD.getFigure('MISSING') === '';
})());
t('题图随导出导入往返', (function () {
  ZD.importJSON(ZD.exportJSON());
  return ZD.getFigure('FTEST') === 'data:image/jpeg;base64,TEST2';
})());
t('老备份缺 figures 自动补齐', (function () {
  ZD.importJSON(JSON.stringify({ state: { events: [], questions: {} } }));
  return !!ZD.state.figures && typeof ZD.state.figures === 'object' &&
    ZD.getFigure('FTEST') === '';
})());

/* 15. 去原卷题号 + 跨卷判重（2026-11-15g）：错题本里的题是本地题库素材 */
t('去题号：常见原卷编号全剥离', (function () {
  return ZD.stripQNumber('7. 如图，求电流') === '如图，求电流' &&
    ZD.stripQNumber('12、化简下列式子') === '化简下列式子' &&
    ZD.stripQNumber('(2) 求函数值域') === '求函数值域' &&
    ZD.stripQNumber('（3）写出反应方程式') === '写出反应方程式' &&
    ZD.stripQNumber('1．2024 年真题') === '2024 年真题' &&
    ZD.stripQNumber('7.如图，求电流') === '如图，求电流';
})());
t('去题号：只动开头，不误删正文', (function () {
  return ZD.stripQNumber('12、(1) 求电流；(2) 求电压') === '(1) 求电流；(2) 求电压' &&
    ZD.stripQNumber('3.14 取 π 的近似值') === '3.14 取 π 的近似值' &&
    ZD.stripQNumber('如图，求电流') === '如图，求电流' &&
    ZD.stripQNumber('7. 如图，\n求电流') === '如图，\n求电流' &&
    ZD.stripQNumber(null) === '' && ZD.stripQNumber('') === '';
})());
t('归一化：不同卷子题号不同仍判为同题', (function () {
  return ZD.normalizeStem('7. 如图，求电流') === ZD.normalizeStem('12、如图，求电流') &&
    ZD.normalizeStem('7. 如图，求电流') !== ZD.normalizeStem('7. 如图，求电压');
})());
t('判重：跨卷同题命中已有错题', (function () {
  ZD.state = {
    questions: { Q1: { stem: '7. 如图，求电流', kp: 'PHYS.1' } },
    events: [{ e: 'captured', qid: 'Q1' }],
    figures: {}, media: {}, customCauses: [],
    profile: { name: '我' }, settings: { theme: 'auto', aiMode: 'sim', aiModeExplicit: true }
  };
  return ZD.findExistingQuestion('12、如图，求电流', 'PHYS.1') === 'Q1' &&
    ZD.findExistingQuestion('（3）另一道完全不同的题', 'PHYS.1') === null;
})());

/* 拍后本地质检（纯算法层，不依赖浏览器） */
function grayOf(fn, w, h) {
  const g = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) g[y * w + x] = fn(x, y);
  return g;
}
t('质检：棋盘图判为清晰、均匀灰判为无边缘', (function () {
  const W = 80, H = 80;
  const chess = grayOf((x, y) => ((x + y) % 2 ? 0 : 255), W, H);
  const flat = grayOf(() => 128, W, H);
  const a = ZD.qaMetrics(chess, W, H), b = ZD.qaMetrics(flat, W, H);
  return a.sharp > 200 && b.sharp === 0 && a.luma > 120 && b.luma === 128;
})());
t('质检：亮度取平均且与清晰度分开算', (function () {
  const m = ZD.qaMetrics(grayOf(() => 40, 40, 40), 40, 40);
  return m.luma === 40 && m.sharp === 0;
})());
t('质检：降噪把高频噪点的方差压下来（真机噪点不漏检的关键）', (function () {
  const W = 60, H = 60;
  /* 确定性的伪随机噪点，避免每次跑数值不同 */
  const noisy = grayOf((x, y) => 128 + (((x * 37 + y * 91) % 17) - 8) * 6, W, H);
  const raw = ZD.qaSharpness(noisy, W, H);
  const sm = ZD.qaMetrics(noisy, W, H);
  const denoised = ZD.qaSharpness(ZD.qaDenoise(noisy, W, H), W, H);
  return raw > 0 && denoised < raw * 0.5 && sm.sharp === Math.round(denoised);
})());
t('质检判定：清晰正常图不拦、糊图拦、暗图拦', (function () {
  const good = ZD.qaJudge({ sharp: 232, luma: 242 });
  const blur = ZD.qaJudge({ sharp: 7, luma: 241 });
  const dark = ZD.qaJudge({ sharp: 16, luma: 62 });
  return good.level === 'good' && good.reasons.length === 0 &&
    blur.level === 'bad' && /糊/.test(blur.text) &&
    dark.level === 'bad' && /暗/.test(dark.text) && dark.ok === false;
})());
t('质检判定：暗图不再重复报「糊」；反光实测值不拦、边缘值只软提示', (function () {
  const dark = ZD.qaJudge({ sharp: 16, luma: 62 });
  const glare = ZD.qaJudge({ sharp: 135, luma: 246 });   // diag-qa 实测的反光样张数值
  const edge = ZD.qaJudge({ sharp: 100, luma: 200 });
  return !/糊/.test(dark.text) && glare.level === 'good' &&
    edge.level === 'soft' && /糊/.test(edge.text);
})());
t('质检判定：取不到指标（解码失败）一律放行，绝不卡住拍照', (function () {
  const r = ZD.qaJudge(null);
  return r.level === 'good' && r.ok === true && r.reasons.length === 0;
})());

/* ---- 解析分段 / 结构化白名单 ---- */
t('解析分段：(1)(2)(3) 各起一段，正文里引用 (1) 不误拆', (function () {
  const s = '(1) 先求定义域 x > 0，代入 (1) 式。\n(2) 再求导，令导数为零。\n(3) 比较端点值得最大值。';
  const a = ZD.splitSubAnswers(s);
  return a.length === 3 && /^先求定义域/.test(a[0]) && /代入 \(1\) 式/.test(a[0]) &&
    /^再求导/.test(a[1]) && /^比较端点/.test(a[2]);
})());
t('解析分段：无子问编号时原样一段；空文本返回空数组', (function () {
  const a = ZD.splitSubAnswers('由欧姆定律得 I = E/R，代入数值即可。');
  return a.length === 1 && a[0].indexOf('欧姆定律') >= 0 && ZD.splitSubAnswers('').length === 0;
})());
t('解析分段：支持 ①② 与 1. 2. 之类编号', (function () {
  const a = ZD.splitSubAnswers('① 设未知量\n② 列方程\n③ 解方程');
  const b = ZD.splitSubAnswers('1. 列式\n2. 计算\n3. 作答');
  return a.length === 3 && b.length === 3 && /^列式/.test(b[0]);
})());
t('圈画白名单：类别枚举 + 原文精确定位 + note 夹紧', (function () {
  const stem = '已知 a=3，求 x 的最大值；图中隐含 x>0。';
  const r = ZD.sanitizeAnnotations({
    annotations: [
      { text: 'a=3', kind: '已知条件', note: 'N'.repeat(80) },
      { text: 'x 的最大值', kind: '所求目标', note: '目标' },
      { text: '关键', kind: '关键数值' },
      { text: 'x>0', kind: '隐含条件', note: '别漏' }
    ],
    evil: '<script>alert(1)</script>'
  }, stem);
  return r.length === 3 && r[0].kind === '已知条件' && r[0].note.length === 20 &&
    r[0].pos === stem.indexOf('a=3') && r[1].kind === '所求目标' &&
    r[2].kind === '隐含条件' && r.evil === undefined;
})());
t('圈画白名单：题干里没有的片段、非法类别、重叠标注一律丢弃', (function () {
  const stem = '已知 a=3，求 x';
  const r = ZD.sanitizeAnnotations({
    annotations: [
      { text: '这句话题干里没有', kind: '考点词' },        // 匹配不到 → 丢
      { text: 'a=3', kind: '乱编类别' },                   // 类别非法 → 丢
      { text: 'a=3', kind: '已知条件' },                   // 收
      { text: '=3，', kind: '关键数值' },                  // 与上一条重叠 → 丢
      { text: 'x', kind: '所求目标' }                      // 不重叠 → 收
    ]
  }, stem);
  return r.length === 2 && r[0].text === 'a=3' && r[1].text === 'x';
})());
t('圈画白名单：非对象输入返回空数组，不抛异常', (function () {
  return ZD.sanitizeAnnotations(null, 'x').length === 0 &&
    ZD.sanitizeAnnotations('oops', 'x').length === 0;
})());

/* 16. 图片过大不跳过：写盘失败 → 本地压缩重试（2026-11-16k）
   用可控的 save 限额模拟 localStorage 配额触顶，压缩器用确定性 stub。 */
const realSave = ZD.StorageAdapter.save;
function limitSave(limit) {
  ZD.StorageAdapter.save = function (st) {
    if (JSON.stringify(st).length > limit) return false;
    return realSave.call(ZD.StorageAdapter, st);
  };
}
t('题图写入失败回滚，不在内存里留大图', (function () {
  ZD.state.figures.ROLLBACK = 'OLD';
  limitSave(0);
  const ok = ZD.setFigure('ROLLBACK', 'NEW-BIG');
  ZD.StorageAdapter.save = realSave;
  return ok === false && ZD.getFigure('ROLLBACK') === 'OLD';
})());
let smartR = null, failR = null, shrinkN = 0;
await (async function () {
  delete ZD.state.figures.SMART;
  const base = JSON.stringify(ZD.state).length;
  limitSave(base + 200);
  ZD.compressImage = () => Promise.resolve('data:image/jpeg;base64,' + 'S'.repeat(80));
  smartR = await ZD.saveImageResilient('figure', 'SMART', 'data:image/jpeg;base64,' + 'B'.repeat(20000));
  ZD.StorageAdapter.save = realSave;
  ZD.compressImage = null;
})();
t('写盘放不下时自动压缩后保存成功，且不留原大图',
  smartR.ok === true && smartR.compressed === true &&
  ZD.getFigure('SMART').indexOf('data:image/jpeg') === 0 && ZD.getFigure('SMART').length < 200);
await (async function () {
  delete ZD.state.figures.FAIL;
  const base = JSON.stringify(ZD.state).length;
  limitSave(base + 50);
  failR = await ZD.saveImageResilient('figure', 'FAIL', 'data:image/jpeg;base64,' + 'C'.repeat(20000));
  ZD.StorageAdapter.save = realSave;
})();
t('压缩器不可用时明确失败且不残留大图',
  failR.ok === false && failR.reason === 'quota' && ZD.getFigure('FAIL') === '');
await (async function () {
  ZD.state.figures.BIGOLD = 'data:image/jpeg;base64,' + 'O'.repeat(300000);
  ZD.compressImage = () => Promise.resolve('data:image/jpeg;base64,' + 'S'.repeat(80));
  shrinkN = await ZD.shrinkStoredImages('figure', 'SMART');
  ZD.compressImage = null;
})();
t('历史超大图只降质不删除，其它题图引用不变',
  shrinkN >= 1 && ZD.getFigure('BIGOLD').length < 200 && ZD.getFigure('SMART').length > 0);

/* 11. 扫描草稿与本地诊断日志（l 版：失败不丢现场、可追溯） */
const draftObj = { figure: 'data:image/jpeg;base64,' + 'T'.repeat(100),
  questions: [{ no: '3', stem: '已知…' }], selected: [true, false], idx: 0 };
t('草稿可写入读回并带时间戳',
  ZD.setDraft(draftObj) === true && ZD.getDraft().t > 0 && ZD.getDraft().questions.length === 1);
t('草稿可清除', ZD.clearDraft() === true && ZD.getDraft() === null);
for (let i = 0; i < 35; i++) ZD.logError({ stage: 'answer-network', msg: 'Network error #' + i });
t('错误日志上限 30 条且保留最新',
  ZD.state.errorLog.length === 30 && /#34$/.test(ZD.state.errorLog[29].msg));
t('错误日志不进事件流', ZD.state.events.every(e => e.e !== 'logError'));
t('旧备份导入补齐草稿与日志字段', (() => {
  const r = ZD.importJSON(JSON.stringify({ app: 'zhidian',
    state: { events: [], questions: {}, settings: { aiMode: 'sim' } } }));
  return r.ok && ZD.getDraft() === null && Array.isArray(ZD.state.errorLog);
})());

/* 12. P2 无障碍设置随状态持久化与老备份补齐（m 版） */
t('无障碍设置默认 motion=null / contrast=false', (() => {
  const r = ZD.importJSON(JSON.stringify({ app: 'zhidian', state: {
    events: [], questions: {}, settings: { aiMode: 'sim' } } }));
  return r.ok && ZD.state.settings.motion === null && ZD.state.settings.contrast === false;
})());
t('无障碍设置按用户选择原样往返', (() => {
  ZD.state.settings.motion = 'reduce';
  ZD.state.settings.contrast = true;
  const json = ZD.exportJSON();
  ZD.state.settings.motion = null;
  ZD.state.settings.contrast = false;
  const r = ZD.importJSON(json);
  return r.ok && ZD.state.settings.motion === 'reduce' && ZD.state.settings.contrast === true;
})());

/* 13. 自定义知识点说法（o 版：显示别名，不改统计主键） */
t('新状态含空 customKps 库', (() => {
  const r = ZD.importJSON(JSON.stringify({ app: 'zhidian', state: {
    events: [], questions: {}, settings: {} } }));
  return r.ok && Array.isArray(ZD.state.customKps) && ZD.state.customKps.length === 0;
})());
ZD.registerCustomKp('均值不等式求最值');
ZD.registerCustomKp('受力分析隔离法');
ZD.registerCustomKp('Unit');
t('知识点说法子串检索', ZD.customKpMatches('均值').join() === '均值不等式求最值');
t('知识点说法大小写不敏感', ZD.customKpMatches('unit').join() === 'Unit');
t('知识点说法空输入给全部', ZD.customKpMatches('').length === 3);
ZD.registerCustomKp('均值不等式求最值');
t('说法库去重并提到最前', ZD.state.customKps.length === 3 && ZD.state.customKps[0] === '均值不等式求最值');
t('说法截断 24 字 / 空白拒绝',
  ZD.registerCustomKp('一'.repeat(30)).length === 24 && ZD.registerCustomKp('  ') === null);
t('kpLabel：有自定义说法优先显示', ZD.kpLabel({ kp: 'MATH.H1.ALG.007', kpCustom: '均值求最值' }) === '均值求最值');
t('kpLabel：无说法回退内置名', ZD.kpLabel({ kp: 'MATH.H1.ALG.007', kpCustom: '' }) === '基本不等式');
t('kpLabel：未知 kp 回退 id', ZD.kpLabel({ kp: 'MATH.X', kpCustom: '' }) === 'MATH.X');
t('自定义说法随备份往返', (() => {
  const json = ZD.exportJSON();
  const before = ZD.state.customKps.slice();
  ZD.state.customKps = [];
  const r = ZD.importJSON(json);
  return r.ok && ZD.state.customKps.join() === before.join();
})());
t('清空起点保留说法库', (() => {
  ZD.state.profile = { name: '我' };
  ZD.resetBlank();
  return ZD.state.customKps.length > 0 && ZD.state.events.length === 0;
})());
t('kpCustom 只入题目快照、不动统计主键', (() => {
  // 构造一道带说法的题，确认 kpLabel 显示说法而 kp / 统计分组仍按内置 id
  ZD.state.questions['KPC1'] = { id: 'KPC1', kp: 'MATH.H1.ALG.007', kpCustom: '均值求最值',
    type: '选择', stem: '题干', answer: 'A' };
  ZD.state.events.push({ t: Date.now(), e: 'captured', qid: 'KPC1', kp: 'MATH.H1.ALG.007', subject: 'MATH' });
  const det = ZD.questionDetail('KPC1');
  return det.kpLabel === '均值求最值' && det.q.kp === 'MATH.H1.ALG.007' &&
    ZD.kpCausePie('MATH.H1.ALG.007').total === 1;
})());

/* 14. 自建知识点（末层真节点：独立 id / 分层树 / 进事件流 / 参与统计） */
function freshState() {
  const r = ZD.importJSON(JSON.stringify({ app: 'zhidian', state: {
    events: [], questions: {}, settings: {} } }));
  return r.ok;
}
t('新状态含空 knowledgeExt 库', (() => {
  freshState();
  return Array.isArray(ZD.state.knowledgeExt) && ZD.state.knowledgeExt.length === 0;
})());
t('自建节点：不带学科前缀、无父/空名一律拒绝', (() => {
  freshState();
  return ZD.createCustomKp('测试', '') === null &&
    ZD.createCustomKp('  ', 'MATH.H1.FUN.001') === null &&
    ZD.createCustomKp('x', 'NOT.EXIST') === null;
})());
t('自建节点：带学科前缀的稳定 id + 继承 grade/subject', (() => {
  freshState();
  const node = ZD.createCustomKp('函数概念辨析', 'MATH.H1.FUN.001');
  const builtin = ZD.kpById('MATH.H1.FUN.001');
  return node && node.id === 'MATH.CUSTOM.001' && node.parent === 'MATH.H1.FUN.001' &&
    node.grade === builtin.grade && node.subject === 'MATH' && node.createdAt > 0;
})());
t('自建节点：同父同名幂等、不同名序号递增', (() => {
  freshState();
  const a = ZD.createCustomKp('辨析', 'MATH.H1.FUN.001');
  const a2 = ZD.createCustomKp('辨析', 'MATH.H1.FUN.001');
  const b = ZD.createCustomKp('另一个', 'MATH.H1.FUN.001');
  return a.id === a2.id && ZD.state.knowledgeExt.length === 2 && b.id === 'MATH.CUSTOM.002';
})());
t('自建节点：递归挂在另一个自建节点下（末层可继续加）', (() => {
  freshState();
  const a = ZD.createCustomKp('父', 'MATH.H1.FUN.001');
  const b = ZD.createCustomKp('子', a.id);
  return b.parent === a.id && b.id === 'MATH.CUSTOM.002' &&
    ZD.customKpChildren(a.id).length === 1;
})());
t('kpTree：unit 分组 + 自建节点作为子节点挂对位置', (() => {
  freshState();
  ZD.createCustomKp('辨析', 'MATH.H1.FUN.001');
  const tree = ZD.kpTree('MATH');
  let found = null;
  tree.forEach(g => g.nodes.forEach(n => { if (n.id === 'MATH.H1.FUN.001') found = n; }));
  /* 子节点 = 内置细叶（leaf:true，排在前面）+ 自建节点；自建必须挂在最后 */
  const last = found && found.children[found.children.length - 1];
  return !!found && found.children.length >= 2 &&
    found.children.some(c => c.leaf === true) &&
    !!last && last.name === '辨析';
})());
t('kpById 能命中自建节点（学情/出题取 grade 不落空）', (() => {
  freshState();
  const node = ZD.createCustomKp('辨析', 'MATH.H1.FUN.001');
  const got = ZD.kpById(node.id);
  return got && got.name === '辨析' && !!got.grade;
})());
t('自建节点录入后：进 captured 事件 + 学情三档 + 错因饼图同口径', (() => {
  freshState();
  const node = ZD.createCustomKp('辨析', 'MATH.H1.FUN.001');
  ZD.state.questions['CX1'] = { id: 'CX1', kp: node.id, type: '选择', stem: '题干', answer: 'A' };
  ZD.state.events.push({ t: Date.now(), e: 'captured', qid: 'CX1', kp: node.id, subject: 'MATH' });
  ZD.state.events.push({ t: Date.now() + 1, e: 'cause_tagged', qid: 'CX1', cause: 'concept', sub: null });
  const det = ZD.questionDetail('CX1');
  const ov = ZD.subjectOverview('MATH');
  const builtinMath = D.KNOWLEDGE.filter(function (k) { return k.id.indexOf('MATH.') === 0; }).length;
  const leavesMath = (D.KP_LEAVES || []).filter(function (k) { return k.id.indexOf('MATH.') === 0; }).length;
  return det.kpLabel === '辨析' && det.q.kp === node.id &&
    ZD.kpStatus()[node.id].count === 1 &&
    ZD.kpCausePie(node.id).total === 1 &&
    ov.kpCount === builtinMath + leavesMath + 1 && ov.captured === 1;
})());
t('自建节点：subjectOf 按前缀归类（练习事件只带 kp 也能归学科）', (() => {
  freshState();
  const node = ZD.createCustomKp('辨析', 'MATH.H1.FUN.001');
  return ZD.subjectOf(node.id) === 'MATH';
})());
t('自建节点：有题目引用 / 有子节点时拒绝删除', (() => {
  freshState();
  const a = ZD.createCustomKp('父', 'MATH.H1.FUN.001');
  const b = ZD.createCustomKp('子', a.id);
  /* a 有子节点 → 拒绝； b 有题目引用 → 拒绝；叶子无引用 → 可删 */
  const ra = ZD.removeCustomKp(a.id);
  ZD.state.questions['CX2'] = { id: 'CX2', kp: b.id };
  const rb = ZD.removeCustomKp(b.id);
  delete ZD.state.questions['CX2'];
  const rdel = ZD.removeCustomKp(b.id);
  return ra.ok === false && ra.reason === 'haschildren' &&
    rb.ok === false && rb.reason === 'referenced' && rdel.ok === true;
})());
t('自建节点随备份往返 + 清空起点保留', (() => {
  freshState();
  ZD.createCustomKp('辨析', 'MATH.H1.FUN.001');
  const json = ZD.exportJSON();
  const before = ZD.state.knowledgeExt.slice();
  ZD.state.knowledgeExt = [];
  const r = ZD.importJSON(json);
  ZD.resetBlank();
  return r.ok && ZD.state.knowledgeExt.length === 1 &&
    ZD.state.knowledgeExt[0].id === before[0].id;
})());
t('旧备份无 knowledgeExt 字段可安全导入', (() => {
  const r = ZD.importJSON(JSON.stringify({ app: 'zhidian', state: {
    events: [], questions: {}, settings: {}, customKps: ['老说法'] } }));
  return r.ok && Array.isArray(ZD.state.knowledgeExt) && ZD.state.knowledgeExt.length === 0 &&
    ZD.state.customKps.length === 1;
})());
t('损坏的 knowledgeExt 项导入时被过滤', (() => {
  const r = ZD.importJSON(JSON.stringify({ app: 'zhidian', state: {
    events: [], questions: {}, settings: {},
    knowledgeExt: [{ id: 'MATH.CUSTOM.001', name: '好' }, { id: 'BAD', name: '' }, null] } }));
  return r.ok && ZD.state.knowledgeExt.length === 1;
})());

/* ---- 第15组：内置细叶（菁优同颗粒度）---- */
t('内置细叶数据存在、id 带父前缀、parent 指向内置 kp', (() => {
  const leaves = D.KP_LEAVES || [];
  if (leaves.length < 100) return false;
  return leaves.every(l => l.parent && l.id.indexOf(l.parent + '.L') === 0 &&
    !!ZD.kpById(l.parent) && !ZD.kpById(l.parent).leaf);
})());
t('kpById 命中内置细叶并给出 grade/unit', (() => {
  const l = ZD.kpById('MATH.H1.FUN.001.L02');
  return !!l && l.name === '函数的定义域' && l.grade === '高一上' && l.unit === '函数';
})());
t('kpTree 把内置细叶挂在父节点下（leaf 标记、排自建之前）', (() => {
  freshState();
  const tree = ZD.kpTree('MATH');
  let parent = null;
  tree.forEach(g => g.nodes.forEach(n => { if (n.id === 'MATH.H1.FUN.001') parent = n; }));
  if (!parent) return false;
  const leaves = parent.children.filter(c => c.leaf === true);
  /* 再加一个自建节点，验证它排在细叶之后 */
  const custom = ZD.createCustomKp('辨析', 'MATH.H1.FUN.001');
  const tree2 = ZD.kpTree('MATH');
  let p2 = null;
  tree2.forEach(g => g.nodes.forEach(n => { if (n.id === 'MATH.H1.FUN.001') p2 = n; }));
  return leaves.length === 6 && leaves.some(c => c.name === '函数的定义域') &&
    !!custom && p2.children[p2.children.length - 1].id === custom.id;
})());
t('内置细叶可录入：进事件流 + 学情三档 + 错因饼图 + subjectOverview 计数', (() => {
  freshState();
  ZD.state.questions['LF1'] = { id: 'LF1', kp: 'MATH.H1.FUN.001.L02', type: '选择', stem: '题干', answer: 'A' };
  ZD.state.events.push({ t: Date.now(), e: 'captured', qid: 'LF1', kp: 'MATH.H1.FUN.001.L02', subject: 'MATH' });
  ZD.state.events.push({ t: Date.now() + 1, e: 'cause_tagged', qid: 'LF1', cause: 'concept', sub: null });
  const det = ZD.questionDetail('LF1'), ov = ZD.subjectOverview('MATH');
  const total = D.KNOWLEDGE.filter(k => k.id.indexOf('MATH.') === 0).length +
    D.KP_LEAVES.filter(k => k.id.indexOf('MATH.') === 0).length;
  return det.kpLabel === '函数的定义域' && ZD.subjectOf(det.q.kp) === 'MATH' &&
    ZD.kpStatus()['MATH.H1.FUN.001.L02'].count === 1 &&
    ZD.kpCausePie('MATH.H1.FUN.001.L02').total === 1 && ov.kpCount === total;
})());
t('细叶下仍可继续自建子节点（递归层级不停在叶子）', (() => {
  freshState();
  const n = ZD.createCustomKp('定义域易错点', 'MATH.H1.FUN.001.L02');
  return !!n && n.id === 'MATH.CUSTOM.001' && ZD.kpById(n.id).parent === 'MATH.H1.FUN.001.L02';
})());

/* 15. 名称相似度：新建词条 >50% 提示的数据基础（纯本地计算） */
t('kpSimilarity：同名为 1、无关为 0、近名超过 50%',
  ZD.kpSimilarity('函数的定义域', '函数的定义域') === 1 &&
  ZD.kpSimilarity('集合', '函数') === 0 &&
  ZD.kpSimilarity('函数的定义域', '函数的定义域及其求法') > 0.5);
t('findSimilarKp：近名命中已有细叶、按相似度降序、只取同学科', (function () {
  freshState();
  var sims = ZD.findSimilarKp('函数的概念', 'MATH', 5, 0.5);
  return sims.length >= 1 && sims[0].score >= 0.99 &&
    sims.every(function (s) { return String(s.id).indexOf('MATH.') === 0; });
})());
t('findSimilarKp：无关名称不误报', (function () {
  freshState();
  return ZD.findSimilarKp('量子纠缠态叠加原理', 'MATH', 5, 0.5).length === 0;
})());

/* 16. 判分防御：云端题缺判分关键词时不再抛异常导致提交「没反应」（真机反馈回归） */
t('gradeKeyStep：缺 kw / kw 非数组不抛异常，标记 noRubric', (function () {
  try {
    var a = ZD.gradeKeyStep({ keyStep: { prompt: '写出关键一步' } }, '任意作答');
    var b = ZD.gradeKeyStep({ keyStep: { prompt: '写出关键一步', kw: '实部' } }, '实部');
    var c = ZD.gradeKeyStep({}, '任意作答');
    return a.noRubric === true && b.noRubric === true && c.noRubric === true &&
      a.ok === false && b.ok === false && c.ok === false;
  } catch (e) { console.log('  异常：' + e.message); return false; }
})());
t('gradeKeyStep：kw 正常时仍按关键词判分（回归）', (function () {
  var g = ZD.gradeKeyStep({ keyStep: { prompt: '写出关键一步', kw: ['实部', '虚部'] } }, '先取实部');
  return g.ok === true && g.noRubric === false && g.hits.length === 1;
})());
t('gradeKeyStep：解答题 keyPoints 正常/缺 kw 都不抛异常', (function () {
  try {
    var good = ZD.gradeKeyStep({ type: '解答', keyPoints: [{ k: 'A', kw: ['甲'] }, { k: 'B', kw: ['乙'] }] }, '先甲后乙');
    var bad = ZD.gradeKeyStep({ type: '解答', keyPoints: [{ k: 'A' }] }, '先甲后乙');
    return good.ok === true && good.hits.length === 2 && good.noRubric === false &&
      bad.noRubric === true && bad.ok === false;
  } catch (e) { console.log('  异常：' + e.message); return false; }
})());

/* 17. 整页原卷留档：PAGE key 与 FIG key 共存、随备份往返、老题缺字段降级 */
t('整页原卷留档：PAGE/FIG 双 key 共存且随备份往返', (function () {
  try {
    var obj = JSON.parse(ZD.exportJSON());
    var qid = 'Ctest-page-archive';
    obj.state.questions[qid] = {
      id: qid, kp: 'MATH.H1.FUN.001', type: '选择', stem: '回看测试题', options: null,
      figureKey: 'FIG-' + qid, pageFigureKey: 'PAGE-' + qid
    };
    obj.state.figures['FIG-' + qid] = 'data:image/jpeg;base64,FIGDATA';
    obj.state.figures['PAGE-' + qid] = 'data:image/jpeg;base64,PAGEDATA';
    var r = ZD.importJSON(JSON.stringify(obj));
    var q = ZD.state.questions[qid];
    return r.ok === true && !!q &&
      q.figureKey === 'FIG-' + qid && q.pageFigureKey === 'PAGE-' + qid &&
      ZD.getFigure('FIG-' + qid).indexOf('FIGDATA') > 0 &&
      ZD.getFigure('PAGE-' + qid).indexOf('PAGEDATA') > 0;
  } catch (e) { console.log('  异常：' + e.message); return false; }
})());
t('老题缺 pageFigureKey 时读图安全返回空串', ZD.getFigure('') === '' && ZD.getFigure(undefined) === '');

/* 18. 从错题本移除：题目 / 事件 / 派生练习 / 独占题图一起清，共用整页图保留 */
t('移除错题：题目·事件·派生练习与独占题图一起清掉，共用整页图保留', (function () {
  try {
    var tag = 'Ctest-rm-' + Date.now();
    var qid = tag, pid = tag + '-p', keep = 'keep-' + tag, shared = 'PAGE-shared-' + tag;
    ZD.state.questions[qid] = { id: qid, kp: 'MATH.H1.FUN.001', type: '选择', stem: '待删题',
      options: null, figureKey: 'FIG-' + tag, pageFigureKey: shared };
    ZD.state.questions[pid] = { id: pid, kp: 'MATH.H1.FUN.001', type: '选择', stem: '派生练习题',
      options: null, practiceOf: qid };
    ZD.state.questions[keep] = { id: keep, kp: 'MATH.H1.FUN.001', type: '选择', stem: '同页另一题',
      options: null, pageFigureKey: shared };
    ZD.state.figures['FIG-' + tag] = 'data:1';
    ZD.state.figures[shared] = 'data:2';
    ZD.append('captured', { qid: qid, kp: 'MATH.H1.FUN.001', subject: 'MATH' });
    ZD.append('captured', { qid: keep, kp: 'MATH.H1.FUN.001', subject: 'MATH' });
    ZD.append('cause_tagged', { qid: qid, cause: 'calc' });
    ZD.append('practice_started', { qid: pid, kp: 'MATH.H1.FUN.001' });
    ZD.append('practice_done', { qid: pid, kp: 'MATH.H1.FUN.001', ok: true });
    ZD.append('priority_on', { qid: qid });
    var before = ZD.wrongbook({}).length;
    var r = ZD.removeQuestion(qid);
    var leaked = ZD.state.events.filter(function (ev) {
      return (ev.qid === qid || ev.qid === pid) && ev.e !== 'removed';
    }).length;
    var audit = ZD.state.events.some(function (ev) { return ev.e === 'removed' && ev.qid === qid; });
    return r.ok === true && r.practice === 1 && r.removed === 2 &&
      !ZD.state.questions[qid] && !ZD.state.questions[pid] && !!ZD.state.questions[keep] &&
      leaked === 0 && audit &&
      ZD.getFigure('FIG-' + tag) === '' && ZD.getFigure(shared) === 'data:2' &&
      ZD.wrongbook({}).length === before - 1 && ZD.isPriority(qid) === false;
  } catch (e) { console.log('  异常：' + e.message); return false; }
})());
t('移除不存在的题返回 not_found，不抛异常', (function () {
  try { return ZD.removeQuestion('no-such-qid').reason === 'not_found'; }
  catch (e) { return false; }
})());

console.log('\n=== 核心层单测: ' + pass + '/' + (pass + fail) + ' 通过 ===');
process.exit(fail ? 1 : 0);
