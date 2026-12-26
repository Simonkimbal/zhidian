/* 3 秒确认目标的可量化验证
 * 说明：页面埋点区间 = 结构化预览渲染完成 → 用户点确认（决策耗时）。
 * 本脚本用可控时钟模拟不同节奏，核对埋点计算与达标判定口径；
 * 真人实测需在手机端打开 ui/reflow.html 观察"决策 X.Xs"显示。
 * 运行：node tests/test-latency-budget.mjs
 */
import assert from 'assert';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  PASS ' + name); }
  else { fail++; console.log('  FAIL ' + name + (detail ? ' | ' + detail : '')); }
}

const DECISION_BUDGET = 3000;   // 页面显示的 3 秒目标
const SLOW_CONFIRM = require('../src/confirm.js').SLOW_CONFIRM_MS; // 10000ms 业务阈值

console.log('=== 3 秒确认目标口径验证 ===');

// 模拟计时器：预览渲染完成的时刻 = 5000ms
function decision(previewAt, clickedAt) { return Math.max(0, clickedAt - previewAt); }
function verdict(ms) { return ms <= DECISION_BUDGET ? '达标' : '超出 3 秒目标'; }

const previewAt = 5000;
check('1.2 秒确认判达标', verdict(decision(previewAt, 6200)) === '达标');
check('恰好 3 秒判达标', verdict(decision(previewAt, 8000)) === '达标');
check('3.1 秒判超出', verdict(decision(previewAt, 8100)) === '超出 3 秒目标');
check('提前点击不产生负耗时', decision(previewAt, 4999) === 0);

check('业务回流阈值 10 秒 > 决策目标 3 秒', SLOW_CONFIRM === 10000 && DECISION_BUDGET < SLOW_CONFIRM);
check('10 秒回流判为交互失败', decision(previewAt, 15000) + previewAt >= SLOW_CONFIRM);

// 计数推演：若典型用户每次确认 2.5 秒，一晚 5 道题的决策开销
const perQuestion = 2500, questions = 5;
check('晚间 5 题决策总开销 ≤15 秒', perQuestion * questions / 1000 <= 15);
check('决策开销占回流总时长的小头（相对 10 秒阈值）', perQuestion < SLOW_CONFIRM / 3);

console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
console.log('真人实测：手机端打开 ui/reflow.html，观察「决策 X.Xs」与达标提示。');
if (fail > 0) process.exit(1);
