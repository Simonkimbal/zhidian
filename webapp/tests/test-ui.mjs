/* UI 交互验证：用极简 DOM mock 在 Node 里跑 reflow.html 的内联 JS。
 * 目的：不依赖浏览器控制器，端到端验证"选样例 → 解析 → 选错因 → 确认入库"链路，
 * 并核对决策耗时埋点（3 秒目标）。
 * 运行：node tests/test-ui.mjs
 */
import fs from 'fs';
import vm from 'vm';
import { createRequire } from 'module';
import assert from 'assert';

const require = createRequire(import.meta.url);
const path = require('path');
const UI = path.resolve('ui');

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  PASS ' + name); }
  else { fail++; console.log('  FAIL ' + name + (detail ? ' | ' + detail : '')); }
}

// ---------- 极简 DOM mock ----------
function makeEl(id) {
  const el = {
    id, value: '', textContent: '', dataset: {},
    // innerHTML 赋值时同步清空 children，贴近真实 DOM 行为
    get innerHTML() { return el._html || ''; },
    set innerHTML(v) { el._html = String(v); if (v === '') el.children.length = 0; },
    _classes: new Set(), _listeners: {},
    get className() { return Array.from(el._classes).join(' '); },
    set className(v) { el._classes = new Set(String(v).split(/\s+/).filter(Boolean)); },
    classList: {
      add(c) { el._classes.add(c); },
      remove(c) { el._classes.delete(c); },
      contains(c) { return el._classes.has(c); },
      toggle(c, force) { if (force === undefined) force = !el._classes.has(c); force ? el._classes.add(c) : el._classes.delete(c); return force; }
    },
    addEventListener(ev, fn) { (el._listeners[ev] = el._listeners[ev] || []).push(fn); },
    appendChild(c) { el.children.push(c); return c; },
    querySelectorAll() { return []; },
    focus() {}, closest() { return null; },
    children: []
  };
  return el;
}

function makeDocument() {
  const els = {};
  const ids = ['themeBtn', 'platforms', 'rawInput', 'parseBtn', 'causeBtns', 'pvStem', 'pvAnswer',
    'pvKp', 'pvSubject', 'pvType', 'pvWarn', 'pvPlatform', 'pvTimer', 'confirmBtn',
    'failKind', 'failText', 'failRaw', 'failRetry', 'failResample', 'failManual',
    'doneSub', 'doneEvents', 'againBtn', 'stageInput', 'stagePreview', 'stageFail', 'stageDone'];
  ids.forEach(id => { els[id] = makeEl(id); });
  const sampleButtons = ['solve', 'objective', 'fail'].map(s => {
    const b = makeEl('sample_' + s); b.dataset.s = s; return b;
  });
  const platformButtons = ['deepseek', 'doubao', 'qianwen', 'other'].map(p => {
    const b = makeEl('platform_' + p); b.dataset.p = p; return b;
  });
  els.platforms.querySelectorAll = () => platformButtons;

  return {
    documentElement: { getAttribute() { return 'light'; }, setAttribute() {} },
    getElementById(id) { return els[id] || (els[id] = makeEl(id)); },
    querySelectorAll(sel) { return sel.includes('rf-sample') ? sampleButtons : []; },
    createElement() { return makeEl('dynamic'); },
    _els: els, _samples: sampleButtons, _platforms: platformButtons
  };
}

console.log('=== UI 交互链路验证 ===');

// 加载 vendor 脚本到沙箱
const sandbox = {
  console, Date, Math, JSON,
  performance: { now: () => Date.now() },
  localStorage: (() => { const m = {}; return { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: k => { delete m[k]; } }; })(),
  alert: () => {},
  setInterval: () => 1, clearInterval: () => {},
  setTimeout, clearTimeout
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
const doc = makeDocument();
sandbox.document = doc;
vm.createContext(sandbox);

for (const f of ['data.js', 'reflow.js', 'confirm.js', 'datasource.js']) {
  vm.runInContext(fs.readFileSync(path.join(UI, 'vendor', f), 'utf8'), sandbox, { filename: f });
}
check('vendor 模块全部挂载', !!(sandbox.ZD_DATA && sandbox.ZD_REFLOW && sandbox.ZD_CONFIRM && sandbox.ZD_SOURCE));

// 加载页面内联 JS
const html = fs.readFileSync(path.join(UI, 'reflow.html'), 'utf8');
const inline = [...html.matchAll(/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n');
vm.runInContext(inline, sandbox, { filename: 'reflow.html:inline' });
check('内联 JS 无异常执行', true);

const E = doc._els;
function fire(el, ev) { (el._listeners[ev] || []).forEach(fn => fn.call(el, { target: el })); }

// 1. 选解答题样例 → 解析
fire(doc._samples[0], 'click');
check('样例填入输入框', E.rawInput.value.includes('f(x)=x²-2x+3'));
fire(E.parseBtn, 'click');
check('结构化预览展示', !E.stagePreview._classes.has('hidden') && E.pvStem.textContent.includes('f(x)'));
check('答案展示', E.pvAnswer.textContent.includes('2'));
check('来源平台展示', E.pvPlatform.textContent.includes('deepseek'));
check('编造圈画告警出现', E.pvWarn.children.some(c => c.textContent.includes('防编造')));
check('错因按钮渲染 5 个', E.causeBtns.children.length === 5, '实际 ' + E.causeBtns.children.length);

// 2. 未选错因直接确认 → 被拦截（alert 不抛错，但不应入库）
fire(E.confirmBtn, 'click');
check('未选错因时 done 区不显示', E.stageDone._classes.has('hidden'));

// 3. 选错因 → 确认入库
const causeBtn = E.causeBtns.children[1]; // 计算失误
fire(causeBtn, 'click');
// 页面重渲染了错因按钮，需取新节点验证选中态
check('错因选中态', E.causeBtns.children[1]._classes.has('selected'));
fire(E.confirmBtn, 'click');

// async 入库：等待微任务
await new Promise(r => setTimeout(r, 50));
check('确认后展示完成页', !E.stageDone._classes.has('hidden'));
check('完成页含题号', E.doneSub.textContent.includes('q_'));
check('完成页含错因', E.doneSub.textContent.includes('计算失误'));
check('完成页含决策耗时', E.doneSub.textContent.includes('决策耗时'));
check('三个事件都展示', E.doneEvents.children.length === 3, '实际 ' + E.doneEvents.children.length);

// 4. 失败卡：解析失败样例
fire(E.againBtn, 'click');
E.rawInput.value = '这道题我暂时无法确定答案，图片不太清楚。';
fire(E.parseBtn, 'click');
check('失败卡展示', !E.stageFail._classes.has('hidden'));
check('失败卡有人话文案', E.failText.textContent.length > 0);
check('原始内容可展开', E.failRaw.textContent.includes('无法确定'));

// 5. 决策耗时阈值口径
const budget = sandbox.ZD_CONFIRM.SLOW_CONFIRM_MS;
check('慢确认阈值为 10000ms', budget === 10000);

console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
if (fail > 0) process.exit(1);
