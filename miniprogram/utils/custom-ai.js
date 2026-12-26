// 知点小程序 · 自带 AI 平台适配（用户自配置 API Key，OpenAI 兼容）
// 设计：只替换「请求发到哪里」，识别 / 求解 / 圈画 / 讲题 / 出题 / 回流的提示词与校验闸门全部复用 utils/model.js。
// 密钥独立存在 wx.setStorageSync，不进入 store.state，因此不会随 zd_states 同步到云端。
// 小程序wx.request只能请求后台配置的合法域名：预设平台可提前配置，自定义地址需在小程序后台登记。

const STORAGE_KEY = 'zd_custom_ai_v1';

const PRESETS = {
  deepseek: { name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', vision: '' },
  doubao: { name: '豆包（火山方舟）', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', model: '', vision: '' },
  qianwen: { name: '通义千问（百炼）', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus', vision: 'qwen-vl-plus' },
  custom: { name: '自定义（OpenAI 兼容）', baseUrl: '', model: '', vision: '' },
};

function defaults() {
  return { enabled: false, preset: 'deepseek', baseUrl: '', key: '', model: '', vision: '' };
}

function normalize(o) {
  const d = defaults();
  if (!o || typeof o !== 'object') return d;
  return {
    enabled: !!o.enabled,
    preset: PRESETS[o.preset] ? o.preset : 'custom',
    baseUrl: String(o.baseUrl || '').trim(),
    key: String(o.key || '').trim(),
    model: String(o.model || '').trim(),
    vision: String(o.vision || '').trim(),
  };
}

function read() {
  try {
    const raw = wx.getStorageSync(STORAGE_KEY);
    if (!raw) return defaults();
    return normalize(typeof raw === 'string' ? JSON.parse(raw) : raw);
  } catch (e) { return defaults(); }
}

function save(cfg) {
  const c = normalize(cfg);
  try { wx.setStorageSync(STORAGE_KEY, c); } catch (e) {}
  return c;
}

function clear() {
  try { wx.removeStorageSync(STORAGE_KEY); } catch (e) {}
}

function isEnabled(cfg) {
  const c = cfg || read();
  return !!(c.enabled && c.baseUrl && c.key && c.model);
}

function maskKey(key) {
  const s = String(key || '');
  if (!s) return '';
  if (s.length <= 8) return s.slice(0, 2) + '***';
  return s.slice(0, 4) + '***' + s.slice(-4);
}

function signature(cfg) {
  const c = cfg || read();
  return [c.enabled, c.baseUrl, c.key, c.model, c.vision].join('|');
}

/* 迁移旧版写在 state.settings.customAi 的配置：
   旧配置可能已经随云同步上传过，迁移后由调用方 store.save() 把净化后的 state 重新写回云端。 */
function migrateFromState(state) {
  const legacy = state && state.settings && state.settings.customAi;
  if (!legacy) return false;
  const cur = read();
  if (!isEnabled(cur) && legacy.key) {
    save({
      enabled: !!(legacy.baseUrl && legacy.model),
      preset: legacy.preset || 'custom',
      baseUrl: legacy.baseUrl,
      key: legacy.key,
      model: legacy.model,
      vision: legacy.vision || '',
    });
  }
  delete state.settings.customAi;
  return true;
}

function endpointOf(baseUrl) {
  const b = String(baseUrl || '').trim().replace(/\/+$/, '');
  return /\/chat\/completions$/.test(b) ? b : b + '/chat/completions';
}

/* 非流式请求：小程序端 fetch/SSE 的 chunk 解码兼容性差，OpenAI 兼容平台普遍支持 stream:false。
   返回 Promise<完整 JSON>，再由 create() 包装成 SDK 形状的 async iterable。 */
function request(cfg, params) {
  return new Promise(function (resolve, reject) {
    const body = Object.assign({}, params, { stream: false });
    delete body.signal;
    wx.request({
      url: endpointOf(cfg.baseUrl),
      method: 'POST',
      header: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + cfg.key },
      data: body,
      timeout: 18000,
      success: function (res) {
        const code = res && res.statusCode;
        if (code >= 200 && code < 300) { resolve(res && res.data); return; }
        let txt = '';
        try { txt = typeof res.data === 'string' ? res.data : JSON.stringify(res.data || {}); } catch (e) {}
        txt = String(txt || '').slice(0, 160);
        if (code === 401 || code === 403) {
          const e1 = new Error('自带 AI 的 API Key 无效或没有权限访问该模型：' + txt);
          e1.kind = 'customAuth';
          reject(e1);
          return;
        }
        const e2 = new Error('自带 AI 平台返回 ' + code + (txt ? '：' + txt : ''));
        if (code === 400 && /response_format|json_object|json mode/i.test(txt)) {
          e2.kind = 'format';
          e2.retryWithoutFormat = true;
        } else if (code === 429) {
          e2.kind = 'network';
          e2.message = '自带 AI 平台额度或频率受限：' + txt;
        } else e2.kind = 'network';
        reject(e2);
      },
      fail: function (err) {
        const msg = (err && err.errMsg) || '请求失败';
        const e = new Error('连接自带 AI 平台失败：' + msg);
        e.kind = /domain list|合法域名|not in domain/i.test(msg) ? 'customDomain' : 'network';
        reject(e);
      },
    });
  });
}

/* 返回形状对齐 WorkBuddy SDK：{ llm: { chat: { completions: { create } }, models: { list } } } */
function makeClient(cfg) {
  const c = normalize(cfg);
  if (!isEnabled(c)) throw new Error('自带 AI 配置不完整');

  function create(params) {
    return {
      [Symbol.asyncIterator]: async function* () {
        let data;
        try {
          data = await request(c, params);
        } catch (e) {
          if (e && e.retryWithoutFormat && params && params.response_format) {
            const p2 = Object.assign({}, params);
            delete p2.response_format;
            data = await request(c, p2);
          } else throw e;
        }
        const choice = data && data.choices && data.choices[0];
        const content = choice && ((choice.message && choice.message.content) || choice.text) || '';
        yield { choices: [{ delta: { content: String(content) } }], usage: (data && data.usage) || null };
      },
    };
  }

  return {
    llm: {
      chat: { completions: { create } },
      models: { list: function () { return Promise.resolve([]); } },
    },
  };
}

module.exports = {
  STORAGE_KEY, PRESETS, defaults, read, save, clear, isEnabled, maskKey, signature,
  migrateFromState, endpointOf, makeClient,
};
