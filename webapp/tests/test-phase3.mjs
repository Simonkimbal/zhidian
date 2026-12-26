/* 第三阶段验证：组卷 / 打印排版 / 重做闭环 / 掌握度 / 家长报告 */
import assert from 'node:assert';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

const quiz = require('../src/quiz.js');
const printpaper = require('../src/printpaper.js');
const redo = require('../src/redo.js');
const { LocalDataSource } = require('../src/datasource.js');

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; }
  else { fail++; console.log('FAIL', name, detail !== undefined ? JSON.stringify(detail) : ''); }
}

const DAY = 86400000;
const now = Date.now();

// ---------- 1. 组卷 ----------
const questions = {
  Q1: { id: 'Q1', kp: 'K1', subject: 'MATH', type: '选择', stem: '1. 解方程 x+1=2', options: ['1','2','3','4'], answer: 'A', cause: '计算失误', keyStep: { kw: ['x=1'] } },
  Q2: { id: 'Q2', kp: 'K1', subject: 'MATH', type: '选择', stem: '2. 解方程 x+1=2', options: ['1','2','3','4'], answer: 'B', cause: '概念不清' }, // 同源 Q1
  Q3: { id: 'Q3', kp: 'K1', subject: 'MATH', type: '解答', stem: '3. 求 x 的值', answer: 'x=1', cause: '计算失误' },
  Q4: { id: 'Q4', kp: 'K2', subject: 'MATH', type: '选择', stem: '4. 求面积', options: ['1','2'], answer: 'A', cause: '概念不清' },
  Q5: { id: 'Q5', kp: 'K3', subject: 'CN', type: '选择', stem: '5. 字词', options: ['甲','乙'], answer: '甲', cause: '审题偏差' }
};
const events = [
  { e: 'captured', qid: 'Q1', kp: 'K1', t: now - 6 * DAY },
  { e: 'captured', qid: 'Q1', kp: 'K1', t: now - 5 * DAY }, // 同题不同日，Q1 错 2 天
  { e: 'captured', qid: 'Q2', kp: 'K1', t: now - 4 * DAY },
  { e: 'captured', qid: 'Q4', kp: 'K2', t: now - 3 * DAY },
  { e: 'captured', qid: 'Q5', kp: 'K3', t: now - 2 * DAY }
];

const stats = quiz.buildStats(events, questions);
check('按自然日去重统计错题天数', stats.wrongDays.Q1 === 2, stats.wrongDays);

const fixedRnd = () => 0.5;
const p1 = quiz.buildPaper(questions, events, { kp: 'K1', n: 10, rnd: fixedRnd });
check('按薄弱点筛选', p1.questions.every(q => q.kp === 'K1'), p1.questions);
check('同源去重生效', p1.excluded.dup === 1, p1.excluded);
check('题号连续', p1.questions.every((q, i) => q.no === i + 1));
check('优先题加权（错得多的排前权重高）', p1.questions.some(q => q.qid === 'Q1'));

const p2 = quiz.buildPaper(questions, events, { subject: 'CN', n: 5, rnd: fixedRnd });
check('按学科筛选', p2.questions.length === 1 && p2.questions[0].qid === 'Q5', p2.questions);

const p3 = quiz.buildPaper(questions, events, { cause: '计算失误', n: 5, rnd: fixedRnd });
check('按错因筛选', p3.questions.every(q => q.cause === '计算失误'), p3.questions);

// 已掌握的默认排除
const withMastered = events.concat([
  { e: 'practice_done', kp: 'K2', ok: true, t: now - 4 * DAY },
  { e: 'practice_done', kp: 'K2', ok: true, t: now - 3 * DAY },
  { e: 'practice_done', kp: 'K2', ok: true, t: now - 2 * DAY }
]);
const p4 = quiz.buildPaper(questions, withMastered, { subject: 'MATH', n: 10, rnd: fixedRnd });
check('已掌握知识点默认不进卷', !p4.questions.some(q => q.kp === 'K2') && p4.excluded.mastered === 1, p4);

// ---------- 2. 打印排版 ----------
const html = printpaper.renderPaper(p1, { title: '巩固卷', stamp: '2026-12-01' });
check('打印 HTML 含 A4 声明', html.includes('@page { size: A4'));
check('打印 HTML 含 break-inside:avoid', html.includes('break-inside:avoid'));
check('打印 HTML 答案另起一页', html.includes('page-break-before:always'));
check('打印 HTML 题号连续渲染', html.includes('1. ') && html.includes('2. '));
check('打印 HTML 含答题区', html.includes('zd-answer-area'));
check('打印 HTML 含答案页', html.includes('参考答案'));
check('打印 HTML 转义脚本注入', !printpaper.renderPaper({ questions: [{ no:1, qid:'X', stem:'<script>x</script>', answer:'a' }] }).includes('<script>x</script>'));

// ---------- 3. 判分（搬自 gradeKeyStep）----------
const g1 = redo.gradeKeyStep({ type: '选择', keyStep: { kw: ['x=1'] } }, '所以 x=1');
check('选择/填空关键词判分命中', g1.ok === true, g1);
const g2 = redo.gradeKeyStep({ type: '选择', keyStep: { kw: ['x=1'] } }, '不知道');
check('判分未命中', g2.ok === false, g2);
const g3 = redo.gradeKeyStep({ type: '解答', keyPoints: [{ k:'步骤1', kw:['设'] }, { k:'步骤2', kw:['代入'] }, { k:'步骤3', kw:['得'] }] }, '设未知数，代入求解');
check('解答题命中过半得分点', g3.ok === true, g3);
const g4 = redo.gradeKeyStep({ type: '选择', keyStep: {} }, '任意答案');
check('kw 缺失不抛异常且标 noRubric', g4.noRubric === true && g4.ok === false, g4);
const g5 = redo.gradeKeyStep({ type: '选择', keyStep: { kw:['a'] } }, '   ');
check('空作答判错', g5.ok === false && g5.detail === '没有作答', g5);

// ---------- 4. 连续三次达标（答错打断）----------
check('连续3次答对达标', redo.masteryAfter([], 'K9', true) === false); // 只有1次
const seq3 = [
  { e:'practice_done', kp:'K9', ok:true, t:now-3*DAY },
  { e:'practice_done', kp:'K9', ok:true, t:now-2*DAY }
];
check('连击累计到3达标', redo.masteryAfter(seq3, 'K9', true) === true);
const broken = [
  { e:'practice_done', kp:'K9', ok:true, t:now-4*DAY },
  { e:'practice_done', kp:'K9', ok:false, t:now-3*DAY },
  { e:'practice_done', kp:'K9', ok:true, t:now-2*DAY }
];
check('答错打断连击不达标', redo.masteryAfter(broken, 'K9', true) === false);
const gap = [
  { e:'practice_done', kp:'K9', ok:true, t:now-10*DAY },
  { e:'practice_done', kp:'K9', ok:true, t:now-9*DAY },
  { e:'practice_done', kp:'K9', ok:true, t:now-8*DAY }
];
check('历史连击达标后保持（去重由submit保证）', redo.masteryAfter(gap, 'K9', false) === true);

// ---------- 5. 端到端：数据源 + 重做闭环 ----------
const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const src = new LocalDataSource(storage);
await src.init();
await src.putQuestion(questions.Q1);
const r = redo.createRedo(src);
const meta = { uid:'u1', sourceRole:'child', now: now - 1000 };

const photo = await r.savePhoto('Q1', 'data:image/jpeg;base64,xxx', meta);
check('回传照片写入 media', photo.ok === true && photo.mediaKey.startsWith('REDO-Q1'), photo);
const media = await src.getMedia();
check('media 可按 key 取回', !!media[photo.mediaKey]);

const sub1 = await r.submit(questions.Q1, 'x=1', meta);
check('重做判分命中', sub1.grade.ok === true, sub1.grade);
check('写入 practice_done 事件', sub1.events.some(e => e.e === 'practice_done'));
check('事件含 source_role', sub1.events[0].payload.source_role === 'child');

const evs1 = await src.getEvents();
check('判分确定性（不调用AI）', evs1.some(e => e.e === 'practice_done' && e.payload.hits.length > 0));

const report1 = await r.parentReport();
check('家长报告统计本周重做', report1.weekRedo === 1, report1);
check('家长报告给出建议', typeof report1.advice === 'string' && report1.advice.length > 0);

// 三次达标端到端（同一题连续三次）
await r.submit(questions.Q1, 'x=1', { ...meta, now: now - 800 });
const sub3 = await r.submit(questions.Q1, 'x=1', { ...meta, now: now - 600 });
check('第三次答对落 mastered 事件', sub3.events.some(e => e.e === 'mastered'), sub3.events);
const evs2 = await src.getEvents();
check('mastered 不重复落', evs2.filter(e => e.e === 'mastered').length === 1);

// 答错打断
await r.submit(questions.Q1, '不知道', { ...meta, now: now - 400 });
const sub4 = await r.submit(questions.Q1, 'x=1', { ...meta, now: now - 200 });
check('答错后重新计数不立即达标', !sub4.events.some(e => e.e === 'mastered'));

console.log(`\n第三阶段：通过 ${pass} 项` + (fail ? `，失败 ${fail} 项` : '，全部通过'));
if (fail) process.exit(1);
