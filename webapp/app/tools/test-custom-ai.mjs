/* 第三方 AI 平台适配验证：配置读写、预设、OpenAI 兼容客户端、模型链覆盖、注入 */
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; } else { fail++; console.log('FAIL', name, detail !== undefined ? JSON.stringify(detail) : ''); }
}

// ---- 沙箱：加载 model.js（需 ZD_DATA/core）+ custom-ai.js ----
const store = {};
const sandbox = {
  console, Date, JSON, Math, setTimeout, clearTimeout, Promise, TextDecoder,
  AbortController,
  fetch: null, // 测试里注入
  localStorage: {
    getItem: k => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: k => { delete store[k]; }
  }
};
sandbox.window = sandbox; sandbox.globalThis = sandbox;
vm.createContext(sandbox);
for (const f of ['data.js', 'core.js', 'model.js', 'custom-ai.js']) {
  vm.runInContext(fs.readFileSync(path.join(APP, f), 'utf8'), sandbox, { filename: f });
}
const CAI = sandbox.ZD_CUSTOM_AI;
const M = sandbox.ZD_MODEL;

check('模块挂载', !!CAI && !!M && !!M._CloudModel);

// ---- 配置读写 ----
CAI.clearConfig();
let cfg = CAI.getConfig();
check('默认未启用', cfg.enabled === false, cfg);
CAI.saveConfig({ enabled: true, preset: 'deepseek', baseUrl: 'https://api.deepseek.com/v1',
  apiKey: 'sk-test', model: 'deepseek-chat', visionModel: '' });
cfg = CAI.getConfig();
check('配置保存读回', cfg.apiKey === 'sk-test' && cfg.model === 'deepseek-chat', cfg);
check('预设齐全', ['deepseek','doubao','qianwen','custom'].every(k => !!CAI.PRESETS[k]));
check('URL 拼接去尾斜杠', CAI.endpoint('https://x/v1/') === 'https://x/v1/chat/completions');

// ---- 客户端：mock fetch 返回 SSE 流 ----
function sseResp(chunks, status = 200) {
  const enc = new TextEncoder();
  const all = chunks.map(c => 'data: ' + JSON.stringify(c) + '\n\n').join('') + 'data: [DONE]\n\n';
  const bytes = enc.encode(all);
  let off = 0;
  return {
    ok: status === 200, status,
    headers: { get: k => (k === 'content-type' ? 'text/event-stream' : null) },
    body: { getReader: () => ({
      read: async () => {
        if (off >= bytes.length) return { done: true };
        const take = bytes.slice(off, Math.min(off + 64, bytes.length));
        off += take.length;
        return { done: false, value: take };
      }
    }) },
    text: async () => 'err'
  };
}
sandbox.fetch = async (url, opts) => {
  check('fetch URL 正确', url === 'https://api.deepseek.com/v1/chat/completions', url);
  check('Authorization Bearer', (opts.headers.Authorization || '') === 'Bearer sk-test', opts.headers);
  const body = JSON.parse(opts.body);
  check('提示词透传 system', body.messages[0].role === 'system' && /结论|提示|转录|编造/.test(body.messages[0].content), body.messages[0]);
  check('请求为流式', body.stream === true);
  return sseResp([
    { choices: [{ delta: { content: '{"stem":' } }] },
    { choices: [{ delta: { content: '"解不等式"}' } }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }
  ]);
};
const client = CAI.makeClient(cfg);
let text = '';
for await (const chunk of client.llm.chat.completions.create({
  model: 'deepseek-chat', messages: [{ role: 'system', content: '先结论再转折；分级提示；逐字转录；不编造学生作答' }, { role: 'user', content: '题目' }],
  stream: true
})) { if (chunk.choices[0].delta.content) text += chunk.choices[0].delta.content; }
check('流式拼接还原完整 JSON', text === '{"stem":"解不等式"}', text);

// ---- 非流式兜底 ----
sandbox.fetch = async () => ({
  ok: true, status: 200,
  headers: { get: () => 'application/json' },
  json: async () => ({ choices: [{ message: { content: '完整答案' } }], usage: { total_tokens: 8 } })
});
const client2 = CAI.makeClient(cfg);
let text2 = '';
for await (const c of client2.llm.chat.completions.create({ model: 'x', messages: [], stream: true })) {
  text2 += c.choices[0].delta.content || '';
}
check('非流式兜底出内容', text2 === '完整答案', text2);

// ---- 鉴权失败分类 ----
sandbox.fetch = async () => ({ ok: false, status: 401, headers: { get: () => '' }, text: async () => 'invalid key' });
const client3 = CAI.makeClient(cfg);
let kind = '';
try { for await (const c of client3.llm.chat.completions.create({ model: 'x', messages: [] })) {} }
catch (e) { kind = e.kind; }
check('401 归类 needLogin', kind === 'needLogin', kind);

// ---- 注入：覆盖模型链并接管 ----
sandbox.fetch = async () => sseResp([]);
CAI.saveConfig({ enabled: true, preset: 'qianwen', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  apiKey: 'sk-q', model: 'qwen-plus', visionModel: 'qwen-vl-plus' });
const installed = CAI.install();
check('install 成功', installed === true);
check('模型链被覆盖为多模态模型', M._CloudModel._chain('recognize')[0] === 'qwen-vl-plus', M._CloudModel._chain('recognize'));
check('客户端已注入', !!M._CloudModel._client && !!M._CloudModel._client.llm);
check('活动模型切到 CloudModel', M.mode() === 'cloud', M.mode());

// 未启用时不接管
CAI.saveConfig({ enabled: false });
check('未启用 install 返回 false', CAI.install() === false);

console.log(`\n第三方 AI 适配：通过 ${pass} 项` + (fail ? `，失败 ${fail} 项` : '，全部通过'));
if (fail) process.exit(1);
