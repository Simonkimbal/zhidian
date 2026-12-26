// 知点小程序 · AI 能力（WorkBuddy 免密钥 LLM / 自带 API Key 双引擎）
const { cloud, ensureSession } = require('./cloud');
const store = require('./store');
const customAi = require('./custom-ai');

const SYSTEM = '你是「知点」，一名耐心的高中学科辅导老师，覆盖数学、物理、化学、地理、英语。' +
  '规则：答案先给确定结论，再用一句话点出关键转折；讲题由概念到方法分级提示，不提前给完整答案；' +
  '只基于题目本身作答，不编造学生作答或历史记录；转录试卷时逐字照抄；保持简洁。' +
  '你不会保存或记忆用户提交的内容。';

let modelPromise = null;
let activeModel = null;
let modelListPromise = null;
let customClient = null;
let customSig = '';

/* 引擎选择：自带 AI 配置完整时优先接管，配置变更后自动重建客户端。
   否则走 WorkBuddy 免密钥网关（仍需要登录会话）。 */
function customEnabled() { return customAi.isEnabled(); }
function customChain() {
  const c = customAi.read();
  return [c.vision || c.model];
}
function activeClient(engine) {
  const c = customAi.read();
  // engine 显式指定时用于「刷新答案换一家」，未指定时沿用当前默认引擎。
  const useCustom = engine ? engine === 'custom' : customAi.isEnabled(c);
  if (useCustom) {
    if (!customAi.isEnabled(c)) throw makeError('自带 AI 配置不完整，请到设置页检查', 'customAuth');
    const sig = customAi.signature(c);
    if (!customClient || customSig !== sig) {
      customClient = customAi.makeClient(c);
      customSig = sig;
    }
    return customClient;
  }
  customClient = null;
  customSig = '';
  return cloud;
}

/* 多模型候选链：沿用前期真实横评结论（方案C），不是随手挑模型。
   deepseek-v4.1-flash 识别 2.6s、答案正确、零重试，远优于 auto（答案卡 49s）与 hy4std（两次超时）。
   单模型 15s 超时（成功模型最慢 7.6s，留足余量），挂起即换下一个；全链失败也不喂内置样例。 */
const MODEL_CHAIN = ['deepseek-v4.1-flash', 'glm-5.3-flash', 'deepseek-v4-pro'];
/* 圈画专用链（网页版横评定论）：deepseek-v4.1-flash 实测圈画 0 条（LaTeX 片段匹配不上），
   glm-5.3-flash / deepseek-v4-pro 实测能出 5 条；圈画优先这两个纯文本转录模型。 */
const ANNOTATE_CHAIN = ['glm-5.3-flash', 'deepseek-v4-pro', 'deepseek-v4.1-flash'];
const CHAT_TIMEOUT = 15000;

function errorMessage(err) {
  if (!err) return 'AI 调用失败';
  if (err.error && err.error.message) return err.error.message;
  return err.message || String(err);
}

/* 错误分类：决定换模型还是直接给登录出口（沿用前期 errorKind） */
function errorKind(err) {
  if (!err) return 'unknown';
  const code = err.code || (err.error && err.error.code) || '';
  const kind = err.kind || code || '';
  // 自带 AI 的失败不能引导用户去登录 WorkBuddy：地址/密钥问题重试或换登录都无用。
  if (kind === 'customAuth' || kind === 'customDomain') return kind;
  if (/login_required|unauthenticated|unauthorized|need_login/i.test(String(kind))) return 'needLogin';
  if (kind && /^(timeout|network|format|content|cancelled)$/i.test(String(kind))) return String(kind).toLowerCase();
  const msg = errorMessage(err);
  if (/url not in domain list|合法域名|not in domain/i.test(msg)) return 'customDomain';
  if (/自带 AI 的 API Key|api key.*(无效|invalid)/i.test(msg)) return 'customAuth';
  if (/需要登录|请先登录|未登录|need\s*login|unauthenticated|unauthorized|401/i.test(msg)) return 'needLogin';
  if ((err.name === 'AbortError') || /abort/i.test(msg)) return 'cancelled';
  if (/响应超时|超时|timed?\s*out/i.test(msg)) return 'timeout';
  if (/解析失败|JSON|parse|格式/i.test(msg)) return 'format';
  if (/无法确定|条件不足|信息不足|答案未落在|缺少数/.test(msg)) return 'content';
  if (/网络|network|fetch|offline|econn|gateway|unavailable|HTTP\s*[45]\d\d|status[^\d]*[45]\d\d/i.test(msg)) return 'network';
  return 'unknown';
}

function makeError(msg, kind, extra) {
  const e = new Error(msg);
  e.kind = kind;
  if (extra) Object.keys(extra).forEach(function (k) { e[k] = extra[k]; });
  return e;
}

/* 可用模型清单（含服务端下线过滤） */
async function getModelList() {
  if (modelListPromise) return modelListPromise;
  modelListPromise = (async function () {
    const res = await cloud.llm.models.list();
    const list = Array.isArray(res) ? res : (res && res.data) || [];
    return list.filter(function (m) { return m && m.id && m.disabled !== true && m.enabled !== false; });
  })().catch(function (e) { modelListPromise = null; throw e; });
  return modelListPromise;
}

/* 候选链：以服务端清单为准过滤，模型下线自动跳过；清单里一个都没有则退回清单前三个 */
async function getChain(engine) {
  if (engine === 'custom' || (!engine && customEnabled())) return customChain();
  const list = await getModelList();
  if (!list.length) throw makeError('当前没有可用的 AI 模型', 'network');
  const ids = list.map(function (m) { return m.id; });
  // 视觉能力过滤（沿用网页版 _chain 定论 supportsImages !== false）：
  // 识别必须走多模态模型，纯文本模型看不到图、会编「如图所示」却答不出图形。
  const visionOk = list.filter(function (m) { return m.supportsImages !== false; }).map(function (m) { return m.id; });
  const chain = MODEL_CHAIN.filter(function (id) { return visionOk.indexOf(id) >= 0; });
  if (chain.length) return chain;
  const vision = list.filter(function (m) { return m.supportsImages === true; }).map(function (m) { return m.id; });
  const fallback = (vision.length ? vision : ids).slice(0, 3);
  return fallback.length ? fallback : ids.slice(0, 3);
}

/* 圈画专用链：按服务端清单过滤；圈画是纯文本片段标注，不强依赖视觉，
   但候选模型必须在清单里可用。清单缺失时退回预定义顺序。 */
async function getAnnotateChain(engine) {
  if (engine === 'custom' || (!engine && customEnabled())) return customChain();
  const list = await getModelList();
  if (!list.length) throw makeError('当前没有可用的 AI 模型', 'network');
  const ids = list.map(function (m) { return m.id; });
  const chain = ANNOTATE_CHAIN.filter(function (id) { return ids.indexOf(id) >= 0; });
  if (chain.length) return chain;
  return ids.slice(0, 3);
}

async function getModel() {
  if (customEnabled()) {
    activeModel = customChain()[0];
    return activeModel;
  }
  if (activeModel) return activeModel;
  if (modelPromise) return modelPromise;
  modelPromise = (async function () {
    const list = await getModelList();
    const found = list.filter(function (m) { return m.supportsImages === true; })[0] || list[0];
    if (!found) throw new Error('当前没有可用的 AI 模型');
    activeModel = found.id;
    return activeModel;
  })().catch(function (e) { modelPromise = null; throw e; });
  return modelPromise;
}

/* 单模型调用：15s 超时必须主动检查 timedOut。
   SDK 的 SSE 迭代器会吞掉 AbortError：abort 后生成器"正常结束"，旧实现把空串当成功，
   导致超时被误判成解析失败、求解阶段不换模型。这里在成功回调里检查标志位。 */
async function chatOnce(modelId, messages, opts, engine) {
  let timedOut = false;
  let timer = null;
  const params = {
    model: modelId,
    messages,
    stream: true,
    temperature: opts.temperature == null ? 0.3 : opts.temperature,
  };
  if (opts.json) params.response_format = { type: 'json_object' };
  if (opts.stream_options) params.stream_options = opts.stream_options;
  const timeoutPromise = new Promise(function (_, reject) {
    timer = setTimeout(function () {
      timedOut = true;
      reject(makeError('模型 ' + modelId + ' 响应超时（' + (CHAT_TIMEOUT / 1000) + ' 秒）', 'timeout'));
    }, CHAT_TIMEOUT);
  });
  const callPromise = (async function () {
    let text = '';
    const client = activeClient(engine);
    for await (const chunk of client.llm.chat.completions.create(params)) {
      const delta = chunk && chunk.choices && chunk.choices[0] && chunk.choices[0].delta;
      if (delta && delta.content) text += delta.content;
    }
    if (timedOut) throw makeError('模型 ' + modelId + ' 响应超时（' + (CHAT_TIMEOUT / 1000) + ' 秒）', 'timeout');
    return text.trim();
  })();
  try {
    return await Promise.race([callPromise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/* 跨模型链：逐个尝试，成功即返回；超时/异常/内容校验失败都换下一个。
   needLogin 是同一个原因，换模型无用，命中即短路给用户登录出口。
   opts.validate 抛错即视为该模型失败（内容不合格也换模型，直到拿到准确信息）。 */
async function chatChain(messages, opts) {
  opts = opts || {};
  // engine 可显式指定自带 AI / WorkBuddy，供「刷新答案直接换一家」使用；
  // 未指定时按默认引擎（自带 AI 完整则优先接管）。
  const useCustom = opts.engine ? opts.engine === 'custom' : customEnabled();
  // 自带 AI 用用户自己的 Key，不需要也不应检查 WorkBuddy 登录态。
  if (!useCustom) {
    const auth = await ensureSession();
    if (auth.error || !auth.session) throw makeError('使用 AI 需要先登录，请先在设置页完成微信登录', 'needLogin');
  }
  const chain = opts.model ? [opts.model]
    : (useCustom ? customChain() : (opts.annotate ? await getAnnotateChain('workbuddy') : await getChain('workbuddy')));
  if (!chain.length) throw makeError('没有可用的云端模型', 'network');
  let idx = 0;
  const errors = [];
  let hadTimeout = false;
  function fail(err) {
    const kind = errorKind(err);
    if (kind === 'cancelled') throw err;
    // 自带 AI 的密钥/域名问题换模型无用，直接把可操作的错误抛给界面。
    if (kind === 'customAuth' || kind === 'customDomain') {
      throw makeError(errorMessage(err), kind, { triedModels: chain.slice(0, idx) });
    }
    if (kind === 'needLogin') {
      throw makeError('该能力需要登录后使用，请先登录', 'needLogin', { triedModels: chain.slice(0, idx) });
    }
    if (kind === 'timeout') hadTimeout = true;
    errors.push(errorMessage(err));
    return next();
  }
  /* sameRetry=true 表示同一模型第二次尝试：乱码内容先原样再问一次，
     两次都不合格才由 fail() 换下一个模型/平台。 */
  function next(sameRetry) {
    if (!sameRetry && idx >= chain.length) {
      throw makeError('全部候选模型均失败：' + errors.join('；'), hadTimeout ? 'timeout' : 'network',
        { allFailed: true, triedModels: chain.slice() });
    }
    const modelId = sameRetry ? chain[idx - 1] : chain[idx++];
    if (typeof opts.onModel === 'function') opts.onModel(modelId, idx, chain.length);
    return chatOnce(modelId, messages, opts, useCustom ? 'custom' : 'workbuddy').then(function (text) {
      if (typeof opts.validate === 'function') return opts.validate(text);
      return text;
    }).catch(function (err) {
      // 内容乱码/无效答案：同一个 AI 再给一次机会，仍不合格才换 AI（用户可感知的优先级）。
      if (err && err.retrySame === true && !sameRetry) return next(true);
      return fail(err);
    });
  }
  return next();
}

async function chat(prompt, opts) {
  opts = opts || {};
  const messages = [{ role: 'system', content: opts.system || SYSTEM }];
  if (opts.context) messages.push({ role: 'user', content: opts.context });
  messages.push({ role: 'user', content: prompt });
  try {
    return await chatChain(messages, opts);
  } catch (e) {
    if (e && (e.kind === 'needLogin' || e.kind === 'customAuth' || e.kind === 'customDomain')) throw e;
    const err = makeError(errorMessage(e), errorKind(e), { triedModels: e && e.triedModels });
    throw err;
  }
}

function extractJson(raw) {
  if (!raw) return null;
  let s = String(raw).trim().replace(/^```(?:json)?/i, '').replace(/```$/g, '').trim();
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b < 0 || b < a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch (e) { return null; }
}

function readBase64(filePath) {
  return new Promise(function (resolve) {
    try {
      wx.getFileSystemManager().readFile({
        filePath, encoding: 'base64',
        success: function (res) { resolve(res.data); },
        fail: function () { resolve(''); },
      });
    } catch (e) { resolve(''); }
  });
}

function mapKp(name) {
  const list = store.D.KNOWLEDGE || [];
  if (!name) return list.length ? list[0].id : 'MATH.unk';
  let k = list.filter(function (x) { return x.name === name; })[0];
  if (k) return k.id;
  k = list.filter(function (x) { return x.name.indexOf(name) >= 0 || name.indexOf(x.name) >= 0; })[0];
  return k ? k.id : (list.length ? list[0].id : 'MATH.unk');
}
function mapSubject(name) {
  const s = String(name || '');
  const pairs = [['数学', 'MATH'], ['物理', 'PHYS'], ['化学', 'CHEM'], ['地理', 'GEO'], ['英语', 'ENGL']];
  for (let i = 0; i < pairs.length; i++) if (s.indexOf(pairs[i][0]) >= 0) return pairs[i][1];
  return 'MATH';
}

const TYPES = ['选择', '多选', '填空', '解答', '证明'];

/* AI 生成试题质量闸门：乱码、图片引用/缺失、结构不全的题一律不显示，退回 AI 重出。
 * 与识别回流契约同一思路：先结构化、再校验、不合格不落库不渲染。 */
const GARBLED_PATTERNS = [
  /\uFFFD/, /锟斤拷|烫烫烫|屯屯屯/, /&#\d{2,6};?/,
  /%[0-9A-Fa-f]{2}(?:%[0-9A-Fa-f]{2}){2,}/,
  /[A-Za-z0-9+/]{40,}={0,2}/,
  /\[(?:图片|图|image|img)\]/i, /!\[[^\]]*\]\([^)]*\)/, /data:image\/[a-z]+;base64/i,
  /\bnull\b|\bundefined\b|\[object Object\]/i,
  /(?:\?\s*){4,}/,
];
const IMAGE_CUE = /(如下图|下图|上图|左图|右图|图中|如图所示|见图片|见下图)/;
const READABLE = /[\u4e00-\u9fa5\u3000-\u303f\uff00-\uffefa-zA-Z0-9\s+\-*/=^_()（）\[\]【】{}，。！？、；：""''《》<>$%#@·°′″≤≥≠±√∂∫π∑∏∞→←↔∴∵∈∉⊆⊇∪∩∅⊥∥∠∽≌≈≡]/g;

function textQuality(value) {
  const s = String(value == null ? '' : value);
  if (!s.trim()) return '内容为空';
  for (let i = 0; i < GARBLED_PATTERNS.length; i++) {
    if (GARBLED_PATTERNS[i].test(s)) return '出现乱码 / 编码残留 / 图片占位符';
  }
  if (s.length >= 12) {
    const matched = s.match(READABLE);
    if (!matched || matched.length / s.length < 0.6) return '包含大量不可识别字符';
  }
  return '';
}

function validateVariant(q) {
  if (!q) return { ok: false, reason: 'AI 未返回结构化试题' };
  const stemBad = textQuality(q.stem);
  if (stemBad) return { ok: false, reason: '题干' + stemBad };
  if (String(q.stem).length < 4) return { ok: false, reason: '题干过短' };
  if (IMAGE_CUE.test(String(q.stem))) return { ok: false, reason: '题干引用了图片但图形缺失' };

  const type = TYPES.indexOf(q.type) >= 0 ? q.type : '解答';
  const needOptions = type === '选择' || type === '多选';
  const options = Array.isArray(q.options) ? q.options.filter(function (x) { return x != null && String(x).trim(); }) : [];
  if (needOptions && options.length < 2) return { ok: false, reason: '选择题选项不足 2 个' };
  if (options.length > 8) return { ok: false, reason: '选项数量异常' };
  for (let i = 0; i < options.length; i++) {
    const bad = textQuality(options[i]);
    if (bad) return { ok: false, reason: '选项 ' + (i + 1) + bad };
    if (String(options[i]).length > 200) return { ok: false, reason: '选项 ' + (i + 1) + ' 过长' };
  }
  const answerBad = textQuality(q.answer);
  if (answerBad) return { ok: false, reason: '答案' + answerBad };
  if (q.analysis && textQuality(q.analysis)) return { ok: false, reason: '解析出现乱码' };
  return { ok: true, reason: '' };
}

function normalizeQuestion(o) {
  if (!o || !o.stem) return null;
  return {
    id: null,
    kp: mapKp(o.kp),
    subject: mapSubject(o.subject),
    type: TYPES.indexOf(o.type) >= 0 ? o.type : '解答',
    stem: String(o.stem),
    options: Array.isArray(o.options) && o.options.length ? o.options : null,
    answer: o.answer || '',
    turn: o.turn || '',
    analysis: o.analysis || '',
    hints: Array.isArray(o.hints) ? o.hints.slice(0, 3) : [],
    keyStep: o.keyStep && Array.isArray(o.keyStep.kw) ? o.keyStep : { prompt: '写出关键一步', kw: [] },
    source: 'AI 识别',
  };
}

// 识别乱码判定：复用出题闸门的硬乱码模式（替换字符/编码残留/占位符/超长 Base64），
// 但不启用"可读字符比例"阈值，避免误杀公式密集的数学题。乱码题干一律不作为有效识别结果。
function recognitionGarbage(q) {
  if (!q) return true;
  const fields = [q.stem].concat(Array.isArray(q.options) ? q.options : []);
  for (let i = 0; i < fields.length; i++) {
    const s = String(fields[i] == null ? '' : fields[i]);
    for (let j = 0; j < GARBLED_PATTERNS.length; j++) {
      if (GARBLED_PATTERNS[j].test(s)) return true;
    }
  }
  return false;
}

// 识别结果校验：作为 validate 传入链——空内容/坏结构/乱码也算该模型失败，自动换下一个，
// 直到拿到可用的准确转录；全链失败才明确报错，绝不喂内置样例题、绝不展示乱码。
function validateRecognition(text) {
  if (!text || !String(text).trim()) throw makeError('识别结果为空', 'format');
  const o = extractJson(text);
  const arr = o && Array.isArray(o.questions) ? o.questions : (Array.isArray(o) ? o : []);
  const qs = arr.map(normalizeQuestion).filter(Boolean);
  if (!qs.length) throw makeError('没有从图片中识别到题目，请重拍或手动输入题干', 'content');
  for (let i = 0; i < qs.length; i++) {
    // retrySame：同一模型先重试一次，两次都乱码才由链切到下一个模型（原定论不被简化）。
    if (recognitionGarbage(qs[i])) throw makeError('识别题干为乱码，再用同一模型识别一次后换模型', 'format', { retrySame: true });
  }
  return qs;
}

/* 答案乱码闸门：识别阶段只查题干/选项，答案由求解阶段返回，
   旧实现没有任何文本校验，乱码会一路写进错题本。这里复用同一组乱码模式，
   短答案（如 "A"）不套可读比例阈值，避免误伤。返回空串表示合格。 */
function answerGarbled(q) {
  if (!q) return '答案为空';
  const fields = [['答案', q.answer], ['关键一步', q.turn], ['解析', q.analysis]];
  for (let i = 0; i < fields.length; i++) {
    const label = fields[i][0], value = fields[i][1];
    if (value == null || !String(value).trim()) continue;
    const s = String(value);
    // 答案里常有 LaTeX / 公式符号，不套"可读字符比例"阈值以免误杀，
    // 只命中硬乱码特征：替换字符、编码残留、超长 Base64、图片占位符等。
    let bad = '';
    for (let j = 0; j < GARBLED_PATTERNS.length; j++) {
      if (GARBLED_PATTERNS[j].test(s)) { bad = '出现乱码 / 编码残留 / 图片占位符'; break; }
    }
    if (bad) return label + bad;
  }
  if (!String(q.answer || '').trim()) return '答案为空';
  return '';
}

function validateAnswer(raw) {
  const o = extractJson(raw);
  if (!o || !o.answer) throw makeError('AI 没有返回有效答案', 'format', { retrySame: true });
  const bad = answerGarbled(o);
  if (bad) throw makeError(bad + '，同一模型重试后换 AI', 'format', { retrySame: true });
  return o;
}

// 识别：接收相册/拍照临时图片路径，返回题目列表；失败时明确报错，不静默喂样例题。
async function recognize(imagePath) {
  const base64 = await readBase64(imagePath);
  const prompt = '这是一张高中试卷上的题目照片。请逐字转录题号、题干与选项，不要解题、不要给答案。' +
    '只输出 JSON：{"questions":[{"stem":"从题号开始的原文","options":["A. ..."]或null,' +
    '"type":"选择/多选/填空/解答/证明","subject":"数学/物理/化学/地理/英语","kp":"知识点名称"}]}。';
  const content = [
    { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + base64 } },
    { type: 'text', text: prompt },
  ];
  return chat(JSON.stringify(content), { json: true, modelHint: 'vision' });
}

// 多模态识别：直接把 image_url 内容作为 user content 发送，走完整候选链。
async function recognizeImage(imagePath, opts) {
  opts = opts || {};
  const base64 = await readBase64(imagePath);
  if (!base64) throw makeError('图片读取失败，请换一张 JPG 图片重试', 'content');
  const prompt = '这是一道从试卷上单独切出来的题（用户已手动框好题面）。请只做一件事：逐字转录题干与选项。' +
    '规则：1) 从题号所在行开始，不得从半句开始、不得漏开头的字，逐字照抄不改写不概括；' +
    '2) 题干按原卷分段保留换行，每个选项（A. B. C. D. …）逐条完整转录，不能只写字母；' +
    '3) 不要解题、不要给答案、不要写解析、不要编造学生作答或卷面上没有的内容；' +
    '4) 带几何图/装置图的题，在题干末尾加「（见图）」即可，不要凭空描述图中细节，图形会在下一阶段连同题图一起交给解题模型；' +
    '5) 题面不完整、被截断、只露出半道题的，标 complete:false，其余标 true。' +
    '只输出 JSON：{"questions":[{"no":"题号数字，没有填空字符串",' +
    '"stem":"从题号开始的原文","options":["A. ..."]或null,' +
    '"type":"选择/多选/填空/解答/证明","subject":"数学/物理/化学/地理/英语","kp":"知识点名称","complete":true}]}。';
  const messages = [
    { role: 'system', content: SYSTEM },
    { role: 'user', content: [
      { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + base64 } },
      { type: 'text', text: prompt },
    ] },
  ];
  return chatChain(messages, {
    json: true,
    temperature: 0.2,
    validate: validateRecognition,
    onModel: opts.onModel,
  });
}

// 求解：网页版实测「只传文字带图题 0/3 全错，把该题原卷图一起传 6/6」。
// 因此支持第二个参数 image（单题原卷图），走多模态消息，并声明数值/图形以图为准。
async function answer(q, image, opts) {
  opts = opts || {};
  const no = q.no || (String(q.stem || '').match(/^\s*\(?(\d+)/) || [])[1] || '';
  let prompt = '这是试卷第 ' + (no || '?') + ' 题。\n题目转录：' + (q.stem || '') +
    (q.options && q.options.length ? ('\n选项：\n' + q.options.join('\n')) : '') + '\n';
  if (image) {
    prompt += '附图为该题所在的原卷图（可能带相邻题目的边角，请只解第 ' + (no || '?') + ' 题）。' +
      '图中标注的数值、图形、单位一律以图片为准；若转录文字与图中不一致，以图中内容为准。\n';
  }
  prompt += '请给出正确答案与简短解析，解析中写出关键计算式。选择题答案必须是给定选项中的字母或原文，不得凭空造选项。' +
    '答案与解析必须是清晰可读的文字，禁止输出乱码、编码残留、Base64 或图片占位符。' +
    '若信息不足确实无法作答，answer 填「无法确定」并置 uncertain:true，不要猜。' +
    '只输出 JSON：{"answer":"...","turn":"一句话关键转折","analysis":"...","uncertain":true或false}。' +
    '只基于上面的题目，不要编造学生的作答或历史答题记录。';
  let content = prompt;
  if (image) {
    const base64 = await readBase64(image);
    if (base64) content = [
      { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + base64 } },
      { type: 'text', text: prompt },
    ];
  }
  const messages = [
    { role: 'system', content: SYSTEM },
    { role: 'user', content: content },
  ];
  let used = '';
  // validateAnswer 作为链的校验闸门：乱码先在同一模型重试一次，仍乱码才换模型/引擎。
  const o = await chatChain(messages, {
    json: true, temperature: 0.3,
    validate: validateAnswer,
    engine: opts.engine, model: opts.model,
    onModel: function (id) { used = id; if (typeof opts.onModel === 'function') opts.onModel(id); },
  });
  o._ai = { engine: (opts.engine || (customEnabled() ? 'custom' : 'workbuddy')), model: used };
  return o;
}

/* 可用 AI 候选（供确认页手动"刷新答案"直接换一家）：
   自带 AI 优先（多模态/文本两个模型），其后是 WorkBuddy 的多模型链（需登录会话）。 */
async function aiCandidates() {
  const out = [];
  const cfg = customAi.read();
  if (customAi.isEnabled(cfg)) {
    const name = (customAi.PRESETS[cfg.preset] || customAi.PRESETS.custom).name;
    const ids = [];
    [cfg.vision || cfg.model, cfg.model].forEach(function (id) {
      if (id && ids.indexOf(id) < 0) ids.push(id);
    });
    ids.forEach(function (id) { out.push({ engine: 'custom', model: id, label: '自带 AI · ' + name + ' · ' + id }); });
  }
  try {
    const auth = await ensureSession();
    if (!auth.error && auth.session) {
      const chain = await getChain('workbuddy');
      chain.forEach(function (id) { out.push({ engine: 'workbuddy', model: id, label: 'WorkBuddy · ' + id }); });
    }
  } catch (e) { /* 无会话/清单拉取失败时只保留自带 AI 候选 */ }
  return out;
}

/* 题干圈画 + 线索栏诊断（L1）：对齐网页版 model.annotate。
 * 只在用户录入并打开详情时按需调用，识别阶段绝不触发；复用同一云端调用通道。
 * annotations 的 text 必须是题干原文片段（sanitizeAnnotations 做命中校验），
 * cue/selfTest 走同一通道顺带产出——客观题有值，主观题空串回退通用文案。
 * 不解题、不给答案、不输出 SVG/HTML。 */
async function annotate(q, image) {
  if (!image) return { ok: false, error: '本题没有原卷图，跳过题干标注' };
  const stem = String(q.stem || '');
  const no = q.no || (String(stem).match(/^\s*\(?(\d+)/) || [])[1] || '';
  const prompt = '这是试卷第 ' + (no || '?') + ' 题的原卷裁剪图与转录文字。请只做「题干圈画标注」，不要解题、不要给答案、不要写解析。\n' +
    '题目转录：' + stem +
    (q.options && q.options.length ? ('\n选项：\n' + q.options.join('\n')) : '') + '\n' +
    '任务：在题干里找出对审题最关键的元素并标注，类别只用这五种之一：' +
    '「已知条件」「所求目标」「关键数值」「隐含条件」「考点词」。\n' +
    '规则：每条标注的 text 必须是上面题目转录里一字不差连续出现的原文片段（不要改写、不要概括、不要补写），' +
    '前端会按原文精确定位，匹配不上的标注会被丢弃；优先标最关键的 3~6 处；一句 note 点出这处为什么关键（不超过 20 字）。' +
    '没有可标的就给空数组，绝不编造题干里没有的文字。以图中内容为准，转录与图冲突时按图判断该标哪里，但 text 仍用转录原文。\n' +
    '另外，若这是客观题（选择/多选/填空），再给线索栏两项：cue 用一句话点出这类题最可能的卡点或入手处' +
    '（不超过 24 字，用「可能」「常见」「留意」措辞，不要断言学生错在哪，不要解题、不要给答案）；' +
    'selfTest 给一句可独立重做的自测提示（不超过 20 字，不要暴露答案）。主观题这两项一律填空字符串。\n' +
    '只输出 JSON：{"annotations":[{"text":"题干里一字不差的原文片段","kind":"已知条件|所求目标|关键数值|隐含条件|考点词","note":"一句说明"}],' +
    '"cue":"可能原因或入手处，主观题填空串","selfTest":"自测提示，主观题填空串"}。';
  let imgUrl = image;
  if (!/^data:/.test(imgUrl) && !/^https?:\/\//.test(imgUrl)) {
    const base64 = await readBase64(image);
    if (!base64) return { ok: false, error: '原卷图读取失败' };
    imgUrl = 'data:image/jpeg;base64,' + base64;
  }
  const messages = [
    { role: 'system', content: SYSTEM },
    { role: 'user', content: [
      { type: 'image_url', image_url: { url: imgUrl } },
      { type: 'text', text: prompt },
    ] },
  ];
  try {
    const raw = await chatChain(messages, { json: true, temperature: 0.2, annotate: true });
    const o = extractJson(raw);
    if (!o) throw new Error('题干标注结果无法解析');
    const clean = reflowGate.sanitizeAnnotations(o, stem);
    const diag = reflowGate.sanitizeDiagnosis(o, q);
    return { ok: true, annotations: clean, cue: diag.cue, selfTest: diag.selfTest };
  } catch (e) {
    return { ok: false, error: errorMessage(e) };
  }
}

async function explain(q, level) {
  const stage = (level || 0) + 1;
  const prompt = stage >= 3
    ? '题目：' + q.stem + '\n请给出完整解析与关键步骤。'
    : '题目：' + q.stem + '\n学生需要第 ' + stage + ' 级提示（共 3 级），只给这一级的简短提示，不要给完整答案。';
  return chat(prompt, {});
}

async function generateVariant(kpId, excludeStem) {
  const kp = store.kpById(kpId);
  const name = kp ? kp.name : kpId;
  let feedback = '';
  let lastReason = '未知原因';
  const base = '知识点：' + name + '。请出一道同知识点、同难度但内容不同的新题。' +
    '题干与选项必须全部用清晰的纯文字描述，不得引用图片/图表、不得出现乱码符号、Base64、Markdown 图片或占位符；' +
    '选择题至少给出 2 个选项并给出确定答案。只输出 JSON：' +
    '{"type":"选择/多选/填空/解答/证明","stem":"题干","options":["选项"]或null,' +
    '"answer":"答案","turn":"一句话关键转折","analysis":"解析"}。' +
    (excludeStem ? '\n参考原题（仅作难度参照，不要重复）：' + String(excludeStem).slice(0, 80) : '');
  // 校验不通过不渲染、不入库，把具体问题退回 AI 重出，最多 3 次。
  for (let attempt = 0; attempt < 3; attempt++) {
    const prompt = base + (feedback ? '\n上一版未通过质量校验：' + feedback + '。请换一道题重新生成，严格满足上述要求。' : '');
    const raw = await chat(prompt, { json: true, temperature: 0.2 });
    const q = normalizeQuestion(extractJson(raw));
    const check = validateVariant(q);
    if (check.ok) { q.kp = kpId; return q; }
    lastReason = check.reason;
    feedback = check.reason;
  }
  const err = new Error('AI 连续 3 次生成的试题未通过校验（' + lastReason + '），请重试');
  err.code = 'variant_invalid';
  throw err;
}

async function judge(q, chosenLetters) {
  // 先用标准答案做确定性判定，AI 只补充一句评价，避免把判分完全交给模型。
  const std = String(q.answer || '').replace(/[^A-Za-z]/g, '').toUpperCase().split('').sort().join('');
  const got = (chosenLetters || []).join('').toUpperCase().split('').sort().join('');
  const ok = std === got;
  let comment = ok ? '判题完成：答对了。' : '判题完成：答错了，正确答案 ' + (q.answer || '') + '。';
  const enabled = store.getState().settings.aiSkills && store.getState().settings.aiSkills.judge;
  if (enabled) {
    try {
      const prompt = '题目：' + q.stem + '\n学生答案：' + (got || '未答') + '\n正确答案：' + q.answer +
        '\n请用一句话点评错因或思路，不超过 30 字。';
      comment = (await chat(prompt, { temperature: 0.2 })) || comment;
    } catch (e) { /* 补充点评失败不影响判分 */ }
  }
  return { ok, std: q.answer, chosen: got, comment, turn: q.turn || '' };
}

async function ask(q, question) {
  const prompt = '这是错题：' + (q.stem || '') + '\n解析：' + (q.analysis || '') +
    '\n学生问：' + question + '\n请用 2~4 句话回答，先给结论再讲关键一步。';
  return chat(prompt, {});
}

/* 回流解析：外部 AI 回答文本 → 经回流契约闸门（extractJson → normalize → sanitize）→ 结构化结果。
 * 严格按 12-reflow-contract.md：识别阶段 answer/turn/analysis 留空，主观题 cue/selfTest 留空。
 * 提示词要求"以图为准"（带图时），这是前期实测正确率 100% vs 50% 的关键。 */
const reflowLib = require('./reflow');
const reflowGate = reflowLib.createReflow({ knowledge: store.D.KNOWLEDGE || [] });

async function reflowParse(rawText, ctx) {
  ctx = ctx || {};
  const prompt = reflowLib.buildReflowPrompt({ hasImage: !!ctx.hasImage });
  // 让平台 LLM 按固定模板把外部回答规整为 JSON
  let normalizedRaw = rawText;
  try {
    normalizedRaw = await chat(prompt + '\n\n用户提供的原始内容：\n' + String(rawText).slice(0, 6000), { json: true, temperature: 0.1 });
  } catch (e) {
    // 若 LLM 规整失败，退回对原文直接跑闸门（用户可能已贴的是 JSON）
  }
  return reflowGate.parseExternalAnswer(normalizedRaw, {
    mode: ctx.mode || 'solve',
    sourcePlatform: ctx.sourcePlatform || 'external-ai',
  });
}

module.exports = {
  chat, extractJson, recognize, recognizeImage, answer, annotate, explain,
  generateVariant, judge, ask, getModel, getChain,
  errorKind, MODEL_CHAIN, CHAT_TIMEOUT,
  recognitionGarbage, validateRecognition, answerGarbled, aiCandidates,
  reflowParse, reflowGate,
};
