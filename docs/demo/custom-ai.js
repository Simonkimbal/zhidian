/* 知点 · 第三方 AI 平台适配（用户自配置，API Key 模式）
 * 设计：把用户配置的 OpenAI 兼容平台包装成 WorkBuddyCloud SDK 形状
 *   { llm: { chat: { completions: { create(params) } }, models: { list() } }, auth: {...} }
 * 注入给 model.js 的 CloudModel，于是转录/求解/圈画/讲题/变式题的提示词与校验逻辑全部原样复用，
 * 只把「请求发到哪」从 WorkBuddy 免密钥网关换成用户自己的平台。
 *
 * 配置存在 localStorage 的 zd_ai_config：
 *   { enabled, baseUrl, apiKey, model, visionModel }  —— 均留在用户本机浏览器，不上传。
 * 支持预设：DeepSeek / 豆包(火山方舟) / 千问(百炼) / 自定义 OpenAI 兼容端点。
 */
(function (root) {
  'use strict';

  var CFG_KEY = 'zd_ai_config';
  var PRESETS = {
    deepseek: { name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', visionModel: '' },
    doubao: { name: '豆包（火山方舟）', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', model: '', visionModel: '' },
    qianwen: { name: '通义千问（百炼）', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus', visionModel: 'qwen-vl-plus' },
    custom: { name: '自定义（OpenAI 兼容）', baseUrl: '', model: '', visionModel: '' }
  };

  function ls() {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('__zd_p__', '1'); localStorage.removeItem('__zd_p__');
        return localStorage;
      }
    } catch (e) {}
    var m = {};
    return { getItem: function (k) { return k in m ? m[k] : null; },
      setItem: function (k, v) { m[k] = String(v); }, removeItem: function (k) { delete m[k]; } };
  }
  var storage = ls();

  function getConfig() {
    var raw = storage.getItem(CFG_KEY);
    if (!raw) return { enabled: false, preset: 'deepseek', baseUrl: '', apiKey: '', model: '', visionModel: '' };
    try { return JSON.parse(raw); } catch (e) { return { enabled: false }; }
  }
  function saveConfig(cfg) {
    storage.setItem(CFG_KEY, JSON.stringify(cfg));
    return cfg;
  }
  function clearConfig() { storage.removeItem(CFG_KEY); }

  function endpoint(baseUrl) {
    var b = String(baseUrl || '').trim().replace(/\/+$/, '');
    return b + '/chat/completions';
  }

  /* 构造 OpenAI 兼容的流式 create(params) → async iterable，形状对齐 SDK：
     产出 { choices:[{delta:{content:'...'}}], usage:{...} } 块，供 CloudModel._chatOnce 直接消费。 */
  function makeClient(cfg) {
    if (!cfg || !cfg.baseUrl || !cfg.apiKey) throw new Error('AI 平台地址或 API Key 未配置');
    var url = endpoint(cfg.baseUrl);

    function streamCreate(params) {
      return (async function* () {
        var body = Object.assign({}, params, { stream: true });
        var resp;
        try {
          resp = await fetch(url, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': 'Bearer ' + cfg.apiKey
            },
            body: JSON.stringify(body),
            signal: params.signal || undefined
          });
        } catch (e) {
          var ne = new Error('连接 AI 平台失败：' + (e && e.message || e));
          ne.kind = 'network'; throw ne;
        }
        if (!resp.ok) {
          var txt = '';
          try { txt = await resp.text(); } catch (e) {}
          var err = new Error('AI 平台返回 ' + resp.status + (txt ? '：' + txt.slice(0, 200) : ''));
          err.kind = resp.status === 401 || resp.status === 403 ? 'needLogin' : 'network';
          throw err;
        }
        // 非流式兜底（少数平台忽略 stream:true 直接返回完整 JSON）
        var ct = resp.headers && resp.headers.get ? (resp.headers.get('content-type') || '') : '';
        if (ct.indexOf('text/event-stream') < 0) {
          var data = await resp.json();
          var content = data && data.choices && data.choices[0] &&
            ((data.choices[0].message && data.choices[0].message.content) || data.choices[0].text) || '';
          yield { choices: [{ delta: { content: content } }], usage: data && data.usage || null };
          return;
        }
        // SSE 逐块解析
        var reader = resp.body.getReader();
        var decoder = new TextDecoder('utf-8');
        var buf = '', finalUsage = null;
        while (true) {
          var rd = await reader.read();
          if (rd.done) break;
          buf += decoder.decode(rd.value, { stream: true });
          var lines = buf.split('\n');
          buf = lines.pop() || '';
          for (var i = 0; i < lines.length; i++) {
            var line = lines[i].trim();
            if (!line || line.indexOf('data:') !== 0) continue;
            var payload = line.slice(5).trim();
            if (payload === '[DONE]') continue;
            var obj;
            try { obj = JSON.parse(payload); } catch (e) { continue; }
            if (obj && obj.usage) finalUsage = obj.usage;
            var d = obj && obj.choices && obj.choices[0] && (obj.choices[0].delta || obj.choices[0].message);
            if (d && d.content) yield { choices: [{ delta: { content: d.content } }], usage: obj.usage || null };
          }
        }
        if (finalUsage) yield { choices: [{ delta: { content: '' } }], usage: finalUsage };
      })();
    }

    return {
      llm: {
        chat: { completions: { create: streamCreate } },
        models: { list: function () {
          // 第三方平台无需模型清单：返回空，CloudModel._chain 会退回内置链；
          // 真正的模型 id 由 install() 覆盖模型链决定。
          return Promise.resolve([]);
        } }
      },
      auth: {
        getSession: function () { return Promise.resolve({ data: { accessToken: 'custom', user: { name: '自定义平台' } } }); },
        signInWithOAuth: function () { return Promise.resolve({ data: { url: '' } }); },
        handleWorkBuddyCallback: function () { return Promise.resolve({ data: null, error: null }); },
        handleOAuthCallback: function () { return Promise.resolve({ data: null, error: null }); }
      }
    };
  }

  /* 注入到 CloudModel：设置客户端 + 把模型链改成用户配置模型。
   * 返回 true 表示已接管；false 表示未启用/配置不全。 */
  function install() {
    var cfg = getConfig();
    if (!cfg.enabled || !cfg.baseUrl || !cfg.apiKey || !cfg.model) return false;
    var M = root.ZD_MODEL;
    var CM = M && M._CloudModel;
    if (!CM) return false;
    try {
      var client = makeClient(cfg);
      CM._client = client;
      CM._config = { custom: true, baseUrl: cfg.baseUrl, model: cfg.model };
      CM._available = null;
      CM._modelPromise = null;
      // 覆盖模型链为单一配置模型（识别与圈画都用它；有 visionModel 则多模态用它）
      CM._customChain = [cfg.visionModel || cfg.model];
      M._active = CM;
      return true;
    } catch (e) {
      return false;
    }
  }

  root.ZD_CUSTOM_AI = {
    CFG_KEY: CFG_KEY, PRESETS: PRESETS,
    getConfig: getConfig, saveConfig: saveConfig, clearConfig: clearConfig,
    makeClient: makeClient, install: install, endpoint: endpoint
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
