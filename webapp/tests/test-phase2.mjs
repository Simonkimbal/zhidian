/* 第二阶段验证：外部 AI 回流链路
 * 用真实风格的外部 AI 回答文本，逐条覆盖 12-reflow-contract.md 的硬约束。
 * 运行：node tests/test-phase2.mjs
 */
import { createRequire } from 'module';
import assert from 'assert';

const require = createRequire(import.meta.url);
const { loadCore, makeMemoryStorage } = require('./harness.js');
const reflowLib = require('../src/reflow.js');
const confirmLib = require('../src/confirm.js');
const sourceLib = require('../src/datasource.js');

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  PASS ' + name); }
  else { fail++; console.log('  FAIL ' + name + (detail ? ' | ' + detail : '')); }
}

// 前期真实知识点字典（保证 mapKp 走真实映射）
const { DATA } = loadCore(makeMemoryStorage());
const knowledge = DATA.KNOWLEDGE;

// ---- 输入：真实风格的外部 AI 回答（带围栏 + 前后废话）----
const AI_ANSWER = `好的，这道题我来分析一下。

\`\`\`json
{
  "stem": "已知函数 f(x)=x²-2x+3，求 f(x) 的最小值。",
  "subject": "高中数学",
  "kp": "二次函数的最值",
  "type": "解答",
  "diff": "中",
  "options": null,
  "answer": "最小值为 2",
  "turn": "配方得 f(x)=(x-1)²+2",
  "analysis": "将二次函数配方，(x-1)²≥0，故 f(x)≥2，当 x=1 时取等。",
  "hints": ["先配方", "利用平方非负", "代入顶点"],
  "keyStep": {"prompt": "关键一步是什么？", "kw": ["配方", "(x-1)²"]},
  "keyPoints": [{"k": "配方", "kw": ["(x-1)²"]}, {"k": "最小值", "kw": ["2"]}],
  "annotations": [
    {"kind": "已知条件", "text": "f(x)=x²-2x+3", "note": "已知函数"},
    {"kind": "所求目标", "text": "最小值", "note": "求什么"},
    {"kind": "关键数值", "text": "AI 编造的不存在的文字", "note": "应被丢弃"}
  ],
  "cue": "这是解答题，线索栏应为空",
  "selfTest": "不应出现"
}
\`\`\`

希望对你有帮助！`;

console.log('\n=== 1. extractJson：去围栏 + 截 {} ===');
const obj = reflowLib.extractJson(AI_ANSWER);
check('带围栏和废话能提取 JSON', obj && obj.stem.indexOf('f(x)') >= 0);
check('非 JSON 返回 null 而不抛异常', reflowLib.extractJson('这不是 JSON') === null);
check('空输入返回 null', reflowLib.extractJson('') === null);

console.log('\n=== 2. parseExternalAnswer：solve 模式结构化 ===');
const r = reflowLib.createReflow({ knowledge });
const parsed = r.parseExternalAnswer(AI_ANSWER, {
  sourcePlatform: 'deepseek', mode: 'solve', startedAt: 1000
});
check('解析成功', parsed.ok === true, parsed.message);
check('答案来自外部 AI 且非空', parsed.question && parsed.question.answer === '最小值为 2');
check('来源平台被记录', parsed.question.source_platform === 'deepseek');
check('知识点映射到真实 id', parsed.question.kp && parsed.question.kp !== 'MATH.unk', parsed.question.kp);
check('学科映射为 MATH', parsed.question.subject === 'MATH');
check('keyStep.kw 过滤后保留字符串', JSON.stringify(parsed.question.keyStep.kw) === JSON.stringify(['配方', '(x-1)²']));

console.log('\n=== 3. 防编造闸门：detect 模式一律留空 ===');
const detectedRaw = JSON.stringify({
  stem: '第 3 题：求 f(x)=x²-2x+3 的最小值', no: '3',
  subject: '数学', type: '解答', answer: 'AI 不该给的答案',
  turn: '不该给的转折', analysis: '不该给的解析',
  annotations: [], cue: '', selfTest: ''
});
const detected = r.parseExternalAnswer(detectedRaw, { sourcePlatform: 'doubao', mode: 'detect' });
check('识别模式解析成功', detected.ok === true);
check('answer 留空', detected.question.answer === '');
check('turn/analysis 留空', detected.question.turn === '' && detected.question.analysis === '');
check('题号拼回题干', detected.question.stem.indexOf('3.') === 0, detected.question.stem);
check('source_mode 为 detect', detected.question.source_mode === 'detect');

console.log('\n=== 4. keyStep.kw 缺失兜底（防 gradeKeyStep 抛异常）===');
const noKwRaw = JSON.stringify({
  stem: '已知 x=2，求 x+1', subject: '数学', type: '填空',
  answer: '3', keyStep: { prompt: '算一下' }
});
const noKw = r.parseExternalAnswer(noKwRaw, { sourcePlatform: 'qianwen' });
let gradeResult = null, gradeThrew = false;
try { gradeResult = r.gradeKeyStep(noKw.question, '3'); } catch (e) { gradeThrew = true; }
check('kw 缺失不抛异常', !gradeThrew);
check('kw 兜底为空数组', Array.isArray(noKw.question.keyStep.kw) && noKw.question.keyStep.kw.length === 0);
check('给出 NO_RUBRIC 告警', noKw.warnings.indexOf('NO_RUBRIC') >= 0);
check('判分返回 noRubric=true', gradeResult && gradeResult.noRubric === true);

console.log('\n=== 5. 圈画白名单：原文命中 + 去重叠 ===');
check('命中的圈画保留', parsed.annotations.some(a => a.text === 'f(x)=x²-2x+3'));
check('编造文字被丢弃', !parsed.annotations.some(a => a.text.indexOf('编造') >= 0));
check('圈画带原文位置 pos', parsed.annotations.every(a => parsed.question.stem.indexOf(a.text) === a.pos));
check('ANNOTATION_DROPPED 告警', parsed.warnings.indexOf('ANNOTATION_DROPPED') >= 0);

console.log('\n=== 6. 线索栏：主观题留空、客观题夹紧 ===');
check('解答题 cue/selfTest 一律空', parsed.diagnosis.cue === '' && parsed.diagnosis.selfTest === '');
const objectiveRaw = JSON.stringify({
  stem: '下列哪个选项正确？', subject: '数学', type: '选择',
  options: ['A', 'B'], answer: 'A',
  cue: '<script>alert(1)</script>' + 'x'.repeat(50),
  selfTest: '检查单位'
});
const objParsed = r.parseExternalAnswer(objectiveRaw, { sourcePlatform: 'deepseek' });
check('客观题保留线索', objParsed.diagnosis.cue.length > 0);
check('cue 长度夹紧到 24', objParsed.diagnosis.cue.length <= 24);
check('HTML 尖括号被过滤', objParsed.diagnosis.cue.indexOf('<') < 0);

console.log('\n=== 7. 失败分类与失败卡 ===');
const formatFail = r.parseExternalAnswer('模型说无法确定', {});
check('格式错误分类为 format', formatFail.ok === false && formatFail.errorKind === 'format');
check('失败卡有人话文案', typeof formatFail.message === 'string' && formatFail.message.length > 0);
const contentFail = r.parseExternalAnswer(JSON.stringify({ stem: '只有题干' }), {});
check('缺答案分类为 content', contentFail.ok === false && contentFail.errorKind === 'content');
check('超时分类', r.classifyFailure({ message: 'Request timed out' }) === 'timeout');
check('登录态分类', r.classifyFailure({ kind: 'unauthenticated' }) === 'needLogin');

console.log('\n=== 8. 提示词：以图为准 ===');
const promptWithImage = reflowLib.buildReflowPrompt({ hasImage: true });
const promptNoImage = reflowLib.buildReflowPrompt({ hasImage: false });
check('带图提示词要求以图为准', promptWithImage.indexOf('以图为准') >= 0 && promptWithImage.indexOf('图片与文字冲突') >= 0);
check('无图提示词禁止补写', promptNoImage.indexOf('不补写') >= 0);
check('提示词禁止编造作答', promptWithImage.indexOf('绝不编造学生的作答') >= 0);

console.log('\n=== 9. 一键确认入库：字段对齐 9 张表 ===');
const src = new sourceLib.LocalDataSource(makeMemoryStorage());
await src.init();
const confirm = confirmLib.createConfirm(src);
const result = await confirm.confirmReflow(parsed, {
  edits: { cause: 'concept', sub: '公式记混', kp: parsed.question.kp },
  sourcePlatform: 'deepseek', sourceRole: 'child',
  startedAt: 1000, now: 4500, uid: 'u_test'
});
check('确认成功', result.ok === true);
const row = (await src.getQuestions())[result.qid];
check('题本写入成功', !!row);
check('字段用 snake_case 对齐表结构', row.key_step && Array.isArray(row.key_step.kw) && Array.isArray(row.annotations));
check('diagnosis 落库', row.diagnosis && typeof row.diagnosis === 'object');
check('source_platform 落库', row.source_platform === 'deepseek');
check('captured_at 使用传入时间', row.captured_at === 4500);

console.log('\n=== 10. 事件流：append-only + 新字段 ===');
const events = await src.getEvents(0);
check('写入 3 个事件', events.length === 3, '实际 ' + events.length);
check('事件顺序为 captured → cause_tagged → reflow_done',
  events.map(e => e.e).join(',') === 'captured,cause_tagged,reflow_done');
check('事件带 uid', events.every(e => e.uid === 'u_test'));
check('事件带 source_platform', events.every(e => e.source_platform === 'deepseek'));
check('事件带 source_role', events.every(e => e.source_role === 'child'));
check('事件带 confirm_latency', events.every(e => e.confirm_latency === 3500));
check('耗时未超阈值', result.slowConfirm === false);

const slow = await confirm.confirmReflow(parsed, {
  edits: { cause: 'calc' }, sourcePlatform: 'doubao',
  startedAt: 0, now: 12000, uid: 'u_test'
});
check('超过 10 秒标记 slowConfirm', slow.slowConfirm === true);
check('事件仍带真实耗时', slow.events.every(e => e.confirm_latency === 12000 || e.confirm_latency == null));

console.log('\n=== 11. 未解析成功时拒绝入库 ===');
let threw = false;
try { await confirm.confirmReflow(formatFail, {}); } catch (e) { threw = e.message === 'PARSE_FAILED'; }
check('PARSE_FAILED 抛出', threw);

console.log('\n=== 12. 提示词与回流的端到端重放 ===');
// 模拟平台 LLM 按模板输出后的内容再次走管线，验证幂等
const replay = r.parseExternalAnswer(
  '```json\n' + JSON.stringify({
    stem: parsed.question.stem, subject: parsed.question.subject,
    kp: '二次函数的最值', type: parsed.question.type,
    answer: parsed.question.answer, keyStep: parsed.question.keyStep,
    keyPoints: parsed.question.keyPoints,
    annotations: parsed.annotations.map(a => ({ kind: a.kind, text: a.text, note: a.note }))
  }) + '\n```',
  { sourcePlatform: 'doubao' }
);
check('重放解析仍成功', replay.ok === true);
check('重放后圈画仍命中原文', replay.annotations.length === parsed.annotations.length);

console.log('\n=== 结果 ===');
console.log(`通过 ${pass} 项，失败 ${fail} 项`);
if (fail > 0) process.exit(1);
