/* 知点 webapp · AI 适配层
 * 统一接口（与《知点-产品需求共识》一致）：
 *   recognize()      识别：学科/题干/知识点（多模态）
 *   answer()         直接给答案 + 一句话关键转折
 *   explain()        分级提示（讲题，学生控速）
 *   generateVariant() 换数据变式题
 * 两个实现：
 *   CloudModel —— WorkBuddy 云服务免密钥 LLM；开通后调用 ZD.model.initCloud(publicConfig) 即切换。
 *   SimModel   —— 模拟引擎：内置样例轮换，全流程可离线跑通，界面必须标注「模拟模式」。
 * 未连接云端时自动回落 SimModel，绝不静默伪装成真实 AI。
 */
(function () {
  'use strict';

  var D = window.ZD_DATA;

  /* ---------------- 模拟引擎 ---------------- */
  var SimModel = {
    name: 'sim',
    _cursor: 0,

    _delay: function (ms) {
      return new Promise(function (res) { setTimeout(res, ms); });
    },

    /* 识别：演示环境下「拍到的题」从样例库轮换取出（照片内容本身不参与识别）。
       多题演示：生成 2–3 道，题干前缀加序号（1. 2. 3.），让选题页能用题号标识。 */
    recognize: function () {
      var self = this;
      var demoIncomplete = /[?&]demoIncomplete\b/.test(window.location.search || '');
      return this._delay(600).then(function () {
        var n = 2 + Math.floor(Math.random() * 2); // 2 或 3 道
        if (demoIncomplete) n = 3; // 预览「不完整题被自动隐藏」：固定 3 道，末道标不完整
        var questions = [];
        for (var i = 0; i < n; i++) {
          var q = D.QUESTIONS[(self._cursor + i) % D.QUESTIONS.length];
          questions.push({
            id: null,
            kp: q.kp, type: q.type, diff: q.diff,
            stem: (i + 1) + '. ' + q.stem,
            options: q.options || null,
            answer: q.answer, turn: q.turn, analysis: q.analysis,
            hints: q.hints, keyStep: q.keyStep, keyPoints: q.keyPoints || null,
            source: 'sim（样例轮换）'
          });
        }
        if (demoIncomplete && questions.length > 1) questions[questions.length - 1].complete = false;
        self._cursor += n;
        return { ok: true, source: 'sim', confidence: 0.9, questions: questions };
      });
    },

    answer: function (q) {
      return this._delay(400).then(function () {
        return { ok: true, answer: q.answer, turn: q.turn, analysis: q.analysis };
      });
    },

    /* 分级提示：每次调用给下一级，学生控速；最后一级后仍可要完整解析 */
    explain: function (q, level) {
      return this._delay(300).then(function () {
        var hints = q.hints || [];
        if (level < hints.length) return { ok: true, level: level + 1, total: hints.length, text: hints[level], done: false };
        return { ok: true, level: level, total: hints.length, text: '完整解析：' + (q.analysis || ''), done: true };
      });
    },

    /* 模拟模式绝不伪造 AI 圈画结果，也绝不联网。界面只显示「模拟模式不生成」注记。 */
    annotate: function () {
      return this._delay(120).then(function () {
        return { ok: false, simulated: true, error: '模拟模式不生成题干标注' };
      });
    },

    /* 变式题：优先从同知识点题库取另一道（真换题，不是换数字占位） */
    generateVariant: function (kpId, excludeQid) {
      return this._delay(500).then(function () {
        var pool = [];
        for (var i = 0; i < D.QUESTIONS.length; i++) {
          var q = D.QUESTIONS[i];
          if (q.kp === kpId && q.id !== excludeQid) pool.push(q);
        }
        if (!pool.length) {
          /* 同知识点没有第二道时，从全库随机取并如实标注 */
          pool = D.QUESTIONS.filter(function (x) { return x.id !== excludeQid; });
        }
        var q = pool[Math.floor(Math.random() * pool.length)];
        return {
          ok: true,
          question: {
            id: null,
            kp: q.kp, type: q.type, diff: q.diff,
            stem: q.stem, options: q.options || null,
            answer: q.answer, turn: q.turn, analysis: q.analysis,
            hints: q.hints, keyStep: q.keyStep, keyPoints: q.keyPoints || null,
            source: 'sim（变式）'
          }
        };
      });
    }
  };

  /* ---------------- 合规边界（版权安全，呼应 IP 研判） ----------------
   * 云端调用只承载「用户私有内容的一次性推理」：
   *  1) 题面/图片只进入本会话的 LLM 请求，永不落地、永不训练、绝不进入任何跨用户聚合/公共池；
   *  2) 不读取、不上传 ZD.state.questions / media 之外的任何本地数据；
   *  3) 失败一律回落 SimModel，绝不静默伪装成真实 AI（见 fallbackToSim）。
   * 商业化接入公共题库/组卷时，必须另起「双池」后端，绝不在本客户端把用户内容并入共享层。 */
  var SYSTEM_PROMPT = '你是「知点」，一名耐心的高中（高一至高三）学科辅导老师，覆盖数学、物理、化学、地理、英语。' +
    '规则：一、答案先给确定结论，再用一句话点出关键转折；二、讲题时由概念到方法分级提示，不要过早给完整答案；' +
    '三、只基于题目本身作答，不编造知识点；四、转录试卷时逐字照抄，不改写、不概括、不补写；' +
    '五、绝不编造学生的作答、历史答案或做错记录，题目上没写的内容一律不写；六、保持简洁。' +
    '你不会保存或记忆任何用户提交的内容，每次都当作独立请求。';

  function extractJson(raw) {
    if (!raw) return null;
    var s = String(raw).trim().replace(/^```(?:json)?/i, '').replace(/```$/g, '').trim();
    var start = s.indexOf('{'), end = s.lastIndexOf('}');
    if (start < 0 || end < 0 || end < start) return null;
    try { return JSON.parse(s.slice(start, end + 1)); } catch (e) { return null; }
  }
  function errMsg(err) { return err && err.message ? err.message : String(err); }

  /* 答案乱码闸门：与小程序共用同一组硬乱码特征。答案里常有 LaTeX / 公式符号，
     不套"可读字符比例"阈值，避免把正常公式误判成乱码。 */
  var GARBLED_PATTERNS = [
    /\uFFFD/, /锟斤拷|烫烫烫|屯屯屯/, /&#\d{2,6};?/,
    /%[0-9A-Fa-f]{2}(?:%[0-9A-Fa-f]{2}){2,}/,
    /[A-Za-z0-9+/]{40,}={0,2}/,
    /\[(?:图片|图|image|img)\]/i, /!\[[^\]]*\]\([^)]*\)/, /data:image\/[a-z]+;base64/i,
    /\bnull\b|\bundefined\b|\[object Object\]/i,
    /(?:\?\s*){4,}/,
  ];
  function answerGarbled(q) {
    if (!q) return '答案为空';
    var fields = [['答案', q.answer], ['关键一步', q.turn], ['解析', q.analysis]];
    for (var i = 0; i < fields.length; i++) {
      var value = fields[i][1];
      if (value == null || !String(value).trim()) continue;
      var s = String(value), bad = '';
      for (var j = 0; j < GARBLED_PATTERNS.length; j++) {
        if (GARBLED_PATTERNS[j].test(s)) { bad = '出现乱码 / 编码残留 / 图片占位符'; break; }
      }
      if (bad) return fields[i][0] + bad;
    }
    if (!String(q.answer || '').trim()) return '答案为空';
    return '';
  }
  /* 题干乱码闸门：识别阶段同样先同一模型重试一次，两次乱码才换模型。 */
  function recognitionGarbage(q) {
    if (!q) return true;
    var fields = [q.stem].concat(Array.isArray(q.options) ? q.options : []);
    for (var i = 0; i < fields.length; i++) {
      var s = String(fields[i] == null ? '' : fields[i]);
      for (var j = 0; j < GARBLED_PATTERNS.length; j++) {
        if (GARBLED_PATTERNS[j].test(s)) return true;
      }
    }
    return false;
  }
  function validateAnswer(raw) {
    var o = extractJson(raw);
    if (!o || !o.answer) throw new Error('AI 没有返回有效答案');
    var bad = answerGarbled(o);
    if (bad) {
      var e = new Error(bad + '，同一模型重试后换 AI');
      e.retrySame = true;
      throw e;
    }
    return o;
  }

  /* 错误分类：决定「重试还是提示重拍」，也决定给用户看哪句人话。
     - needLogin：云端要求 WorkBuddy 登录态（手机浏览器无会话）→ 去登录，换模型无用；
     - timeout：单模型 15 秒无响应（含全链超时）→ 明确提示超时，把重拍/重切作为主出口；
     - network：网络断开、网关 5xx、SDK 未初始化等传输问题 → 可重试；
     - format：流式输出被截断、不是合法 JSON → 最多重试一次；
     - content：模型明确说无法确定、答案不在选项内 → 重试同一个图没有意义，交给上层复核或重拍；
     - cancelled：用户主动取消，不是失败。 */
  function errorKind(err) {
    /* SDK 的 unauthenticated 归一到 needLogin，交给上层统一给登录出口 */
    if (err && (err.kind === 'unauthenticated' || err.kind === 'unauthorized')) return 'needLogin';
    if (err && err.kind) return err.kind;
    var msg = errMsg(err);
    /* 必须排在 network 之前：「该能力需要登录后使用」不含网络词，旧逻辑会归 unknown，
       而链汇总又统一打 network，导致用户只看到「没连上」，找不到登录入口。 */
    if (/需要登录|请先登录|未登录|need\s*login|unauthenticated|unauthorized|401/i.test(msg)) return 'needLogin';
    if ((err && err.name === 'AbortError') || /abort/i.test(msg)) return 'cancelled';
    if (/响应超时|超时|timed?\s*out/i.test(msg)) return 'timeout';
    if (/解析失败|JSON|parse|格式/i.test(msg)) return 'format';
    if (/无法确定|条件不足|信息不足|答案未落在|缺少数/.test(msg)) return 'content';
    if (/网络|network|fetch|offline|econn|gateway|unavailable|HTTP\s*[45]\d\d|status[^\d]*[45]\d\d/i.test(msg)) return 'network';
    return 'unknown';
  }

  /* 云端返回的学科名 → 本地 SUBJECTS id（不知道时退回数学，不再让物理题被记成数学） */
  function mapSubject(name) {
    var s = String(name || '');
    var pairs = [['数学', 'MATH'], ['物理', 'PHYS'], ['化学', 'CHEM'], ['地理', 'GEO'], ['英语', 'ENGL']];
    for (var i = 0; i < pairs.length; i++) if (s.indexOf(pairs[i][0]) >= 0) return pairs[i][1];
    var up = s.toUpperCase();
    var ids = ['MATH', 'PHYS', 'CHEM', 'GEO', 'ENGL'];
    for (var j = 0; j < ids.length; j++) if (up.indexOf(ids[j]) >= 0) return ids[j];
    return 'MATH';
  }

  /* 阶段①随题返回的垂直位置（0–100 的百分比），供前端把整页图裁成单题图。
     模型估计不需精确：前端会加余量，裁偏了还会用整页图重试一次。无效值一律丢弃。 */
  function normBox(o) {
    var y0 = Number(o.y0), y1 = Number(o.y1);
    if (!isFinite(y0) || !isFinite(y1)) return null;
    if (y0 < 0 || y1 > 100 || y1 <= y0 || (y1 - y0) > 100) return null;
    return { y0: y0, y1: y1 };
  }

  /* 阶段①「题号目录」规整：只承载 OCR 结果，不带答案/解析/提示。
     stem 强制以题号开头，供选题页 extractQNumber / pickIdentifiers 按题号标识；
     题干、选项逐字保留，后续阶段②只对用户选中的题补答案。 */
  function normalizeDetected(o) {
    if (!o || !o.stem) return null;
    var TYPES = ['选择', '多选', '填空', '解答', '证明'];
    var no = String(o.no == null ? '' : o.no).replace(/[.、)）\s]/g, '').trim();
    var stem = String(o.stem).trim();
    if (no && !/^\s*\(?\d+\s*[.、)）]/.test(stem)) stem = no + '. ' + stem;
    return {
      no: no,
      box: normBox(o),
      kp: mapKp(o.kp),
      subject: mapSubject(o.subject),
      type: TYPES.indexOf(o.type) >= 0 ? o.type : '解答',
      diff: o.diff || '中',
      stem: stem,
      options: (Array.isArray(o.options) && o.options.length) ? o.options : null,
      complete: o.complete !== false,
      /* 阶段②（用户选题后）才填，这里一律留空：不编造答案、不编造「我的作答」 */
      answer: '', turn: '', analysis: '',
      hints: ['先回到定义与已知条件', '列出关键步骤再动笔', '对照解析完整复算'],
      keyStep: { prompt: '这道题的关键一步是什么？' },
      keyPoints: null,
      source: 'cloud',
      id: null
    };
  }

  /* SimModel 兜底：识别/讲题/出题失败时退回样例，并切回模拟模式（界面显式提示，不伪装） */
  function fallbackToSim(method, args) {
    if (window.ZD_MODEL) window.ZD_MODEL._fallbackToSim();
    switch (method) {
      case 'recognize': return SimModel.recognize();
      case 'explain': return SimModel.explain(args[0], args[1]);
      case 'generateVariant': return SimModel.generateVariant(args[0], args[1]);
      default: return Promise.resolve({ ok: false, fallback: 'sim' });
    }
  }

  /* 把云端可能返回的「知识点名称」映射到本地 KNOWLEDGE 的 id（找不到就退回首条） */
  function mapKp(name) {
    var list = (window.ZD_DATA && window.ZD_DATA.KNOWLEDGE) || [];
    if (!name) return list.length ? list[0].id : 'MATH.unk';
    for (var i = 0; i < list.length; i++) if (list[i].name === name) return list[i].id;
    for (var j = 0; j < list.length; j++) {
      if (list[j].name.indexOf(name) >= 0 || name.indexOf(list[j].name) >= 0) return list[j].id;
    }
    return list.length ? list[0].id : 'MATH.unk';
  }

  /* 把云端 JSON 规整成 app.js 既定期望的题结构（kp 统一成知识库 id） */
  function normalizeQuestion(o, forceKp) {
    if (!o || !o.stem || !o.answer) return null;
    var TYPES = ['选择', '多选', '填空', '解答', '证明'];
    var kp = forceKp || mapKp(o.kp);
    var hints = (o.hints && o.hints.length) ? o.hints
      : [o.analysis || '参考解析', o.analysis || '参考解析', o.analysis || '参考解析'];
    return {
      kp: kp,
      subject: mapSubject(o.subject),
      type: TYPES.indexOf(o.type) >= 0 ? o.type : '解答',
      diff: o.diff || '中',
      stem: o.stem,
      options: Array.isArray(o.options) ? o.options : null,
      answer: o.answer,
      turn: o.turn || '',
      analysis: o.analysis || '',
      hints: hints.slice(0, 3),
      keyStep: (function () {
        var ks = (o.keyStep && typeof o.keyStep === 'object') ? o.keyStep : {};
        /* 判分关键词必须保留：缺了会让 gradeKeyStep 读 kw.length 抛异常，提交无反应 */
        var kw = Array.isArray(ks.kw) ? ks.kw.filter(function (x) { return typeof x === 'string' && x.trim(); }) : [];
        return { prompt: ks.prompt || '这道题的关键一步是什么？', kw: kw.slice(0, 5) };
      })(),
      keyPoints: (function () {
        if (!Array.isArray(o.keyPoints) || !o.keyPoints.length) return null;
        var pts = [];
        for (var i = 0; i < o.keyPoints.length; i++) {
          var p = o.keyPoints[i];
          if (!p || typeof p !== 'object') continue;
          var kw = Array.isArray(p.kw) ? p.kw.filter(function (x) { return typeof x === 'string' && x.trim(); }) : [];
          if (!kw.length) continue;
          pts.push({ k: p.k || ('得分点 ' + (pts.length + 1)), kw: kw.slice(0, 5) });
        }
        return pts.length ? pts : null;
      })()
    };
  }

  /* ---------------- 多模型候选链（方案A，依据方案C真实横评结果确定）----------------
     方案C实测：tools/diag-model-bench.mjs 用用户真实试卷图逐模型跑 识别→答案→圈画。
     主链按「快且稳」排序：deepseek-v4.1-flash 识别 2.6s / 5086token / 答案正确 / 零重试，
       远优于 auto 黑盒（实测答案环节卡 49s、圈画卡 30s）与 hy4std（两次 30s 超时全失败）。
     圈画链单独排：deepseek-v4.1-flash 实测圈画 0 条（LaTeX 题干片段匹配不上），
       故圈画优先纯文本转录、实测能出 5 条的 glm-5.3-flash / deepseek-v4-pro。
     单模型超时从 30s 压到 15s：成功模型最慢 7.6s，15s 留足余量；挂起的模型 15s 即换下一个。
     任一模型失败（超时/异常）自动切下一个；全部失败才明确报错，绝不喂内置样例题。 */
  var MODEL_CHAIN = ['deepseek-v4.1-flash', 'glm-5.3-flash', 'deepseek-v4-pro'];
  var ANNOTATE_CHAIN = ['glm-5.3-flash', 'deepseek-v4-pro', 'fast-model'];
  var CHAT_TIMEOUT = 15000;
  /* 候选链是否仍以清单为准做一次存在性过滤：服务端若下线某模型，自动跳过，不写死依赖 */
  var MODEL_CHAIN_RAW = MODEL_CHAIN.concat(ANNOTATE_CHAIN).filter(function (x, i, a) { return a.indexOf(x) === i; });

  var CloudModel = {
    name: 'cloud',
    _client: null,
    _config: null,
    _model: null,
    _modelPromise: null,
    _controller: null,
    /* 真实用量：SDK 不提供单价/账单，但 stream_options.include_usage 能拿到本调用的 token 明细，
       供诊断与「改前/改后」量化；只留内存最近 20 条，不落盘、不上传。 */
    lastUsage: null,
    usageLog: [],

    initCloud: function (publicConfig) {
      if (!publicConfig || !publicConfig.endpoint || !publicConfig.publishableKey) return false;
      if (typeof window.WorkBuddyCloud === 'undefined') return false; // SDK 未加载（离线/被拦截）→ 保持 sim
      try {
        this._client = window.WorkBuddyCloud.createWorkBuddyCloud({
          endpoint: publicConfig.endpoint,
          publishableKey: publicConfig.publishableKey,
          oauthRelayBaseUrl: publicConfig.oauthRelayBaseUrl || undefined
        });
        this._config = publicConfig;
        return true;
      } catch (e) { this._client = null; return false; }
    },

    _require: function () {
      if (!this._client) throw new Error('云端未初始化（缺少 publicConfig 或 SDK）');
      return this._client;
    },

    /* ---------------- WorkBuddy 账号授权 ----------------
       桌面客户端由宿主注入会话；手机浏览器没有，必须走 SDK 自带的 OAuth relay。
       SDK 要求 HTTPS + sessionStorage 保存 PKCE，线上发布域两者都满足。 */
    authState: function () {
      var c = this._client;
      if (!c || !c.auth) return Promise.resolve({ loggedIn: false, name: '', error: '云端未初始化' });
      return c.auth.getSession().then(function (res) {
        if (res && res.error) return { loggedIn: false, name: '', error: errMsg(res.error) };
        var s = res && res.data;
        if (s && s.accessToken) return { loggedIn: true, name: (s.user && s.user.name) || '', error: '' };
        return { loggedIn: false, name: '', error: '' };
      }).catch(function (e) { return { loggedIn: false, name: '', error: errMsg(e) }; });
    },

    authSignIn: function (redirectTo) {
      var c = this._client;
      if (!c || !c.auth) return Promise.resolve({ ok: false, error: '云端未初始化' });
      return c.auth.signInWithOAuth({
        provider: 'workbuddy',
        redirectTo: redirectTo || (location.origin + location.pathname + location.search)
      }).then(function (res) {
        if (res && res.error) return { ok: false, error: errMsg(res.error) };
        if (res && res.data && res.data.url) return { ok: true, url: res.data.url };
        return { ok: false, error: '登录地址未返回，请稍后再试' };
      }).catch(function (e) { return { ok: false, error: errMsg(e) }; });
    },

    authHandleCallback: function () {
      var c = this._client;
      if (!c || !c.auth) return Promise.resolve({ ok: false, error: '云端未初始化' });
      var auth = c.auth;
      /* SDK 有两套回调，绝不能混：
         - handleWorkBuddyCallback：provider=workbuddy，靠 sessionStorage 里的 PKCE
           verifier 换 /v1/login-workbuddy；回调不带 provider_id=custom-oauth。
         - handleOAuthCallback：给 google/wechat 等，强制要求 provider_id=custom-oauth。
         两者「不是我的回调」都返回 {data:null,error:null}，必须识别为空而非成功。 */
      function judge(res) {
        if (!res) return { empty: true };
        if (res.error) return { error: errMsg(res.error) };
        if (res.data) return { ok: true };
        return { empty: true };
      }
      function invoke(name) {
        if (typeof auth[name] !== 'function') return Promise.resolve({ empty: true });
        return auth[name]().then(judge, function (e) { return { error: errMsg(e) }; });
      }
      /* 按回调参数分流：带 provider_id=custom-oauth 的是通用 OAuth，否则 WorkBuddy。
         顺序错了 WorkBuddy 方法会报「must not use provider_id=custom-oauth」，
         被误当成真实失败而不去试另一个方法。 */
      var search = (typeof location !== 'undefined' && location.search) ? location.search : '';
      var generic = /provider_id=custom-oauth/.test(search);
      var first = generic ? 'handleOAuthCallback' : 'handleWorkBuddyCallback';
      var second = generic ? 'handleWorkBuddyCallback' : 'handleOAuthCallback';
      return invoke(first).then(function (r) {
        if (r.ok || r.error) return r;   // 实质结果或真实失败：直接返回，别用另一个方法掩盖原因
        return invoke(second);           // 空结果：不是这个 provider 的回调，再试另一个
      }).then(function (r) {
        if (r.ok) return { ok: true };
        if (r.error) return { ok: false, error: r.error };
        return { ok: false, error: '回调没有产生登录会话，请重新发起登录（需与发起时同一个标签页）' };
      }).catch(function (e) { return { ok: false, error: errMsg(e) }; });
    },

    /* 拉取并缓存服务端模型清单；同时按候选链求出「实际可用」的识别链与圈画链。
       清单拉不到时返回 null，_chat 会退回内置候选链（真服务端下线模型时由 400 报错再跳过）。 */
    _modelList: function () {
      var self = this;
      if (this._modelPromise) return this._modelPromise;
      /* 清单请求本身也要有上限：它挂在识别链最前面，若一直不返回，用户会在拍照后
         还没进任何模型就白等。超时/失败都不致命——退回内置推荐链照常发识别。 */
      var listTimeout = 8000;
      var guard = new Promise(function (resolve) {
        var tm = setTimeout(function () { resolve(null); }, listTimeout);
        if (tm && typeof tm.unref === 'function') tm.unref();
      });
      this._modelPromise = Promise.race([
        this._require().llm.models.list(), guard
      ]).then(function (models) {
        self._available = models || [];
        return self._available;
      }).catch(function (e) { self._modelPromise = null; return null; }); // 清单失败不致命，用内置链
      return this._modelPromise;
    },
    /* 按服务端清单过滤候选链：保留链内且 supportsImages!==false、未 disabled 的模型；
       保留链内相对顺序。清单不可用则用内置链原样。 */
    _chain: function (kind) {
      /* 用户自配置第三方平台：模型链由 custom-ai.js 覆盖为配置模型，跳过内置链与清单过滤 */
      if (this._customChain && this._customChain.length) return this._customChain.slice();
      var raw = (kind === 'annotate') ? ANNOTATE_CHAIN : MODEL_CHAIN;
      var avail = this._available;
      if (!Array.isArray(avail) || !avail.length) return raw.slice();
      var ok = avail.filter(function (x) { return x && x.disabled !== true && x.supportsImages !== false; })
        .map(function (x) { return x.id; });
      var out = raw.filter(function (id) { return ok.indexOf(id) >= 0; });
      return out.length ? out : raw.slice();
    },
    /* 兼容旧诊断：返回识别链第一个模型 id。新逻辑不应依赖单一模型。 */
    _ensureModel: function () {
      var self = this;
      return this._modelList().then(function () {
        var chain = self._chain('recognize');
        self._model = chain[0] || null;
        return self._model;
      });
    },

    /* 流式收集：必须 stream:true；messages[0] 固定系统提示词。返回拼接后的全文。
       include_usage 拿本次真实 token；signal 让扫描页的「取消」能真正中断 SSE。 */
    /* 单次调用：指定 modelId，15 秒硬超时主动 abort（防止挂住白烧 token）。
       超时标记 kind='network'；用户主动取消（AbortError）原样抛给上层识别为 cancelled。 */
    _chatOnce: function (modelId, userContent, opts) {
      var self = this;
      var controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      this._controller = controller;
      var timedOut = false;
      var timer = setTimeout(function () {
        timedOut = true;
        if (controller) { try { controller.abort(); } catch (e) {} }
      }, CHAT_TIMEOUT);
      var messages = [{ role: 'system', content: SYSTEM_PROMPT }];
      messages.push({ role: 'user', content: userContent });
      var params = {
        model: modelId,
        messages: messages,
        stream: true,
        stream_options: { include_usage: true },
        temperature: (opts.temperature != null) ? opts.temperature : 0.3
      };
      if (controller) params.signal = controller.signal;
      if (opts.json) params.response_format = { type: 'json_object' };
      var text = '';
      var usage = null;
      var client = self._require();
      var p = (async function () {
        for await (var chunk of client.llm.chat.completions.create(params)) {
          var d = chunk && chunk.choices && chunk.choices[0] && chunk.choices[0].delta;
          if (d && d.content) text += d.content;
          if (chunk && chunk.usage) usage = chunk.usage;
        }
        return text;
      })();
      return p.then(function (v) {
        clearTimeout(timer);
        /* SDK 的 SSE 迭代器会吞掉 AbortError：abort 后生成器「正常结束」，这里拿到的是
           空串或半截文本，旧实现把它当成功返回，超时被下游误判成「解析失败」，求解阶段
           甚至不换模型。必须在成功回调里主动检查 timedOut，让 15 秒上限真正生效。 */
        if (timedOut) {
          var terr = new Error('模型 ' + modelId + ' 响应超时（' + (CHAT_TIMEOUT / 1000) + ' 秒）');
          terr.kind = 'timeout';
          throw terr;
        }
        self.lastUsage = usage;
        self.lastModel = modelId;
        if (usage) {
          self.usageLog.push({ t: Date.now(), model: modelId, prompt: usage.prompt_tokens,
            completion: usage.completion_tokens, total: usage.total_tokens });
          if (self.usageLog.length > 20) self.usageLog.shift();
        }
        return v;
      }, function (e) {
        clearTimeout(timer);
        if (timedOut) {
          var err = new Error('模型 ' + modelId + ' 响应超时（' + (CHAT_TIMEOUT / 1000) + ' 秒）');
          err.kind = 'timeout';
          throw err;
        }
        throw e;
      });
    },

    /* 跨模型链：按候选顺序逐个尝试，成功即返回；超时/异常换下一个；全部失败明确抛出。
       用户主动取消（AbortError）不换模型、不重试，直接上抛。opts.chain 可指定其他链（圈画用）。 */
    _chat: function (userContent, opts) {
      opts = opts || {};
      var self = this;
      return this._modelList().then(function () {
        /* _modelOverride 仅供诊断脚本强制单模型（横评/对照），生产代码不设置它；
           opts.model 由「刷新答案」指定换到的那一家 AI 的模型。 */
        var chain = opts.model ? [opts.model] : (self._modelOverride ? [self._modelOverride]
          : (opts.chain === 'annotate' ? self._chain('annotate') : self._chain('recognize')));
        if (!chain.length) { var ne = new Error('没有可用的云端模型'); ne.kind = 'network'; throw ne; }
        var idx = 0, errors = [], hadTimeout = false, needLogin = false;
        function fail(err) {
          if (err && (err.name === 'AbortError' || errorKind(err) === 'cancelled')) throw err; // 用户取消
          var kind = errorKind(err);
          /* 需要登录是「同一个原因」：换模型完全无用，还会把三遍同样的话拼在一起。
             命中即短路，并保留原始错误供上层给登录出口。 */
          if (kind === 'needLogin') {
            needLogin = true;
            var le = new Error('该能力需要登录后使用，请先登录');
            le.kind = 'needLogin'; le.cause = err; le.triedModels = chain.slice(0, idx);
            throw le;
          }
          /* 保留超时信号：全链都因超时失败时，汇总错误也标成 timeout，
             app 层据此显示「响应超时」而非笼统的「没连上」，并把重拍作为主出口。 */
          if (kind === 'timeout') hadTimeout = true;
          errors.push(errMsg(err));
          return next();
        }
        /* sameRetry=true：同一模型再问一次。乱码内容必须两次都不合格才换 AI。 */
        function next(sameRetry) {
          if (needLogin) throw new Error('该能力需要登录后使用，请先登录');
          if (!sameRetry && idx >= chain.length) {
            var e = new Error('全部候选模型均失败：' + errors.join('；'));
            e.kind = hadTimeout ? 'timeout' : 'network';
            e.allFailed = true;
            e.triedModels = chain.slice();
            throw e;
          }
          var modelId = sameRetry ? chain[idx - 1] : chain[idx++];
          /* 单模型 = 调用 + 校验，作为一个整体；任一步失败都走 fail() 换下一个。
             validate 抛错（乱码/空内容/坏 JSON）时，retrySame 先原模型重试一次。 */
          return self._chatOnce(modelId, userContent, opts).then(function (text) {
            if (typeof opts.validate !== 'function') return text;
            return opts.validate(text);
          }).catch(function (err) {
            if (err && err.retrySame === true && !sameRetry) return next(true);
            return fail(err);
          });
        }
        return next();
      });
    },

    /* 取消当前云端调用（扫描页「取消识别」用） */
    abort: function () {
      if (this._controller) { try { this._controller.abort(); } catch (e) {} this._controller = null; }
    },

    /* 阶段①：用户拍照后已手动切出单题，这里只做这一道的逐字转录，不解题、不分题、不估题位。
       整页分题环节已移到端侧切图页：图片 token 与耗时都大幅下降，用户也不必再选题。
       输出仍用 questions 数组（长度 1），兼容 filterComplete 与「重新识别题干」。 */
    recognize: function (dataUrl) {
      var self = this;
      /* 空图绝不静默回落模拟题库：选了相册图却解码失败时，旧行为直接返回样例题且无 fallback
         标记，用户看到与题干无关的题还以为识别成功。改为明确失败；app 层在 readAndPrepare
         之后已先拦截一次，这里是第二道防线。 */
      if (!dataUrl) return Promise.resolve({ ok: false, emptyImage: true,
        error: '图片数据为空，无法识别（可能是不支持的格式，如 iPhone 的 HEIC）' });
      var prompt = '这是一道从高中试卷上单独切出来的题（用户已手动框好题面）。请只做一件事：逐字转录这道题的题干与选项。' +
        '规则（必须遵守）：' +
        '1) 从题号所在行开始转录，不得从半句开始，不得漏掉开头的字；逐字照抄，不改写、不概括、不补写、不纠错。' +
        '2) 题干按原卷分段保留换行；选择题的每个选项（A. B. C. D. …）逐条完整转录，不能省略或只写字母。' +
        '3) 不要解题、不要给答案、不要写解析、不要写提示；不要编造学生的作答、错题记录或任何卷面上没有的内容。' +
        '4) 带图形、装置图、几何图的题，在题干末尾加「（见图）」即可，不要凭空描述图中细节；' +
        '   图形会在下一阶段连同本题图一起交给解题模型，这里不必用文字转述。' +
        '5) 题面不完整、被截断、只露出半道题的，标 complete:false；其余标 true。' +
        '只输出 JSON（不要代码围栏）：{"questions":[{"no":"题号数字，如 12；没有题号填空字符串",' +
        '"stem":"从题号开始、保留原卷分段的题干原文","options":["A. …","B. …"]或null,' +
        '"type":"选择/多选/填空/解答/证明","subject":"数学/物理/化学/地理/英语",' +
        '"kp":"最匹配的知识点名称","complete":true}]}。';
      var content = [
        { type: 'image_url', image_url: { url: dataUrl } },
        { type: 'text', text: prompt }
      ];
      var parse = function (raw) {
        var o = extractJson(raw);
        var arr = o && Array.isArray(o.questions) ? o.questions : (Array.isArray(o) ? o : null);
        if (!arr || !arr.length) throw new Error('云端没有找到题目');
        var qs = arr.map(normalizeDetected).filter(function (x) { return !!x; });
        if (!qs.length) throw new Error('云端题目录为空');
        for (var i = 0; i < qs.length; i++) {
          if (recognitionGarbage(qs[i])) {
            var ge = new Error('识别题干为乱码，同一模型重试后换模型');
            ge.retrySame = true;
            throw ge;
          }
        }
        return { ok: true, source: 'cloud', stage: 'detect', confidence: 0.9, questions: qs };
      };
      var isCancel = function (e, msg) {
        return e && (e.name === 'AbortError' || /abort/i.test(msg));
      };
      /* 跨模型候选链已内置在 _chat（15s 超时、失败自动换下一个模型），这里不再重复重试。
         parse 作为 validate 传入：某模型返回空内容/坏 JSON 也算该模型失败，自动换下一个。
         绝不 fallbackToSim 喂内置样例题——用户选了云端就是要真识别。 */
      return self._chat(content, { json: true, validate: parse }).then(function (result) {
        return result;
      }).catch(function (e) {
        var msg = errMsg(e);
        if (isCancel(e, msg)) return { ok: false, cancelled: true, error: '已取消' };
        /* 明确失败：不切 _active、不持久化 sim，下次调用仍走云端；由 app 层写日志、
           原地留人重试。返回 kind/error/模型链 供诊断追溯，不再让「诊断记录为空」。 */
        return { ok: false, cloudFailed: true, kind: errorKind(e),
          error: msg, triedModels: (e.triedModels || null) };
      });
    },

    /* 阶段②：只对用户选中的题求解。
       真实云端实测（tools/diag-answer.mjs、diag-page.mjs）：只传阶段①转录文字时带图题 0/3 全错，
       把该题原卷图一起传后 6/6，且能反过来纠正 OCR 转录误差；换更强模型零收益。
       故支持第二个参数 image（本地裁剪出的单题图，异常兜底时可直接传整页图）。
       不增加云端调用次数，只增加图片输入 token。 */
    _answerOnce: function (q, image, opts) {
      var self = this;
      opts = opts || {};
      var no = q.no || (String(q.stem || '').match(/^\s*\(?(\d+)/) || [])[1] || '';
      var prompt = '这是试卷第 ' + (no || '?') + ' 题。\n题目转录：' + (q.stem || '') +
        (q.options && q.options.length ? ('\n选项：\n' + q.options.join('\n')) : '') + '\n';
      if (image) {
        prompt += '附图为该题所在的原卷图（可能带相邻题目的边角，请只解第 ' + (no || '?') + ' 题）。' +
          '图中标注的数值、图形、单位一律以图片为准；若上面的转录文字与图中不一致，以图中内容为准。\n';
      }
      prompt += '请给出正确答案与简短解析，解析中写出关键计算式。' +
        '选择题答案必须是给定选项中的字母或选项原文，不得凭空造选项。' +
        '答案与解析必须是清晰可读的文字，禁止输出乱码、编码残留、Base64 或图片占位符。' +
        '若信息不足确实无法作答，answer 填「无法确定」并置 uncertain:true，不要猜。' +
        '只输出 JSON：{ "answer":"正确答案", "turn":"一句话关键转折", "analysis":"简短解析", "uncertain":true或false }。' +
        '只基于上面的题目，不要编造学生的作答或历史答题记录。';
      var content = image
        ? [{ type: 'image_url', image_url: { url: image } }, { type: 'text', text: prompt }]
        : prompt;
      return self._chat(content, { json: true, validate: validateAnswer, model: opts.model }).then(function (o) {
        return { ok: true, answer: o.answer, turn: o.turn || '',
          analysis: o.analysis || '', uncertain: o.uncertain === true };
      });
    },
    answer: function (q, image, opts) {
      var self = this;
      /* 跨模型候选链已内置在 _chat（15s 超时、超时/异常自动换下一个模型），
         这里不再叠加多轮重试，避免最坏 3 模型×3 轮=9 次调用。
         内容类（模型明确无法确定）交给 app 层用整页原图复核或提示重拍。 */
      return self._answerOnce(q, image, opts).catch(function (e) {
        var kind = errorKind(e);
        if (kind === 'cancelled') return { ok: false, cancelled: true, error: '已取消', kind: kind };
        return { ok: false, error: errMsg(e), kind: kind };
      });
    },

    /* 讲题完整解析（第 3 级）才带原卷裁剪图：带图题以前只看文字题干，
       模型看不到图形，只能写「连接 AC、过 D 作平行线」这类空描述。
       前两级是概念/方法切入，不带图，避免每次讲题多烧 3 份图片 token。 */
    explain: function (q, level, image) {
      var self = this;
      var stage = (level || 0) + 1;
      var total = 3;
      var last = stage >= total;
      var text = last
        ? ('题目：' + q.stem + '\n请给出这道题的完整解析（含关键步骤与思路）。')
        : ('题目：' + q.stem + '\n学生正在解题，需要第 ' + stage + ' 级提示（共 ' + total +
           ' 级）。第1级提示概念切入点，第2级提示方法步骤，请只给这一级的简短提示，不要给完整答案。');
      if (last && image) {
        text += '附图为该题原卷图，图中标注、图形与单位一律以图片为准；转录文字与图不一致时以图为准。' +
                '涉及辅助线时请结合图中已有点线说明，不要凭空假设图上没有的字母。';
      }
      var content = (last && image)
        ? [{ type: 'image_url', image_url: { url: image } }, { type: 'text', text: text }]
        : text;
      return self._chat(content, {}).then(function (s) {
        s = (s || '').trim();
        if (!s) throw new Error('云端讲题无内容');
        return { ok: true, level: stage, total: total, text: s, done: last };
      }).catch(function () { return fallbackToSim('explain', [q, level]); });
    },

    /* 题干圈画（L1）：只在用户录入并打开错题详情时按需调用，识别阶段绝不触发。
       复用原来「版式结构化」那一次云端调用通道，调用次数与 token 基本不变：
       只把任务从「抓表格/图形」换成「在题干上标出关键元素与考点」。
       不解题、不给答案、不输出 SVG/HTML。每条标注的 text 必须是题干里真实出现的原文片段，
       前端用 indexOf 精确定位后包红线/高亮，定位不到的直接丢弃——这是防 AI 编造的安全阀。 */
    annotate: function (q, image) {
      var self = this;
      if (!image) return Promise.resolve({ ok: false, error: '本题没有原卷图，跳过题干标注' });
      var stem = String(q.stem || '');
      var prompt = '这是试卷第 ' + (q.no || '?') + ' 题的原卷裁剪图与转录文字。请只做「题干圈画标注」，不要解题、不要给答案、不要写解析。\n' +
        '题目转录：' + stem +
        (q.options && q.options.length ? ('\n选项：\n' + q.options.join('\n')) : '') + '\n' +
        '任务：在题干里找出对审题最关键的元素并标注，帮助学生一眼看清题目骨架。类别只用这五种之一：' +
        '「已知条件」「所求目标」「关键数值」「隐含条件」「考点词」。\n' +
        '规则：每条标注的 text 必须是上面题目转录里一字不差连续出现的原文片段（不要改写、不要概括、不要补写），' +
        '前端会按原文精确定位，匹配不上的标注会被丢弃；优先标最关键的 3~6 处，不要整段都标；' +
        '一句 note 点出这处为什么关键（不超过 20 字）。没有可标的就给空数组，绝不编造题干里没有的文字。' +
        '以图中内容为准，转录与图冲突时按图判断该标哪里，但 text 仍用转录原文。\n' +
        /* 方案A：同一通道顺带产出「线索栏」两项，零新增调用。注意措辞——不解题、不给答案，
           只写「可能原因」；学生没有作答记录，不能下「因为你算错了」这类结论。
           主观题（非选择/多选/填空）两项固定空串，由前端保留通用兜底文案。 */
        '另外，若这是客观题（选择/多选/填空），再给线索栏两项：cue 用一句话点出这类题最可能的卡点或入手处' +
        '（不超过 24 字，用「可能」「常见」「留意」措辞，不要断言学生错在哪，不要解题、不要给答案）；' +
        'selfTest 给一句可独立重做的自测提示（不超过 20 字，不要暴露答案）。主观题这两项一律填空字符串。\n' +
        '只输出 JSON：{"annotations":[{"text":"题干里一字不差的原文片段","kind":"已知条件|所求目标|关键数值|隐含条件|考点词","note":"一句说明"}],' +
        '"cue":"可能原因或入手处，主观题填空串","selfTest":"自测提示，主观题填空串"}。';
      var content = [
        { type: 'image_url', image_url: { url: image } },
        { type: 'text', text: prompt }
      ];
      return self._chat(content, { json: true, chain: 'annotate' }).then(function (raw) {
        var o = extractJson(raw);
        var clean = (window.ZD && window.ZD.sanitizeAnnotations)
          ? window.ZD.sanitizeAnnotations(o, stem) : null;
        if (!clean) throw new Error('题干标注结果无法校验');
        var diag = (window.ZD && window.ZD.sanitizeDiagnosis)
          ? window.ZD.sanitizeDiagnosis(o, q) : { cue: '', selfTest: '' };
        return { ok: true, annotations: clean, cue: diag.cue, selfTest: diag.selfTest };
      }).catch(function (e) {
        return { ok: false, error: errMsg(e) };
      });
    },

    generateVariant: function (kpId, excludeQid) {
      var self = this;
      var kp = ((window.ZD_DATA && window.ZD_DATA.KNOWLEDGE) || []).filter(function (k) { return k.id === kpId; })[0];
      var kpName = kp ? kp.name : kpId;
      var src = null;
      try { src = kpId && excludeQid ? window.ZD.state.questions[excludeQid] : null; } catch (e) { src = null; }
      var prompt = '知识点：' + kpName + '。请出一道同知识点、同难度但内容不同的新题（换数据或换情境，不要与原题相同）。' +
        '只输出 JSON：{ "type":"题型(选择/多选/填空/解答/证明)", "stem":"题干", "options":["选项"]或null, ' +
        '"answer":"答案", "turn":"一句话关键转折", "analysis":"解析", "hints":["概念提示","方法提示","完整解析"], ' +
        '"keyStep":{"prompt":"写出关键一步的引导问句","kw":["关键一步的判定关键词1","关键词2"]}, "diff":"难度" }。' +
        '\n重要：keyStep.kw 必须给出 1~3 个判定用关键词（短词或短语，学生作答含其中任一即算写到关键一步），不得省略；' +
        '题型为「解答」时还要额外给 "keyPoints":[{"k":"得分点名称","kw":["该得分点判定关键词"]}]（至少 2 个得分点）。' +
        '这两组关键词只用于本地确定性判分，不要写成长句解析。';
      if (src && src.stem) prompt += '\n（参考原题，仅作难度与题型参照，新题须不同：' + src.stem.slice(0, 60) + '）';
      return self._chat(prompt, { json: true }).then(function (raw) {
        var q = normalizeQuestion(extractJson(raw), kpId);
        if (!q) throw new Error('云端出题解析失败');
        q.source = 'cloud';
        q.id = null;
        return { ok: true, question: q };
      }).catch(function () { return fallbackToSim('generateVariant', [kpId, excludeQid]); });
    }
  };

  /* ---------------- 门面：自动回落，绝不静默伪装 ---------------- */
  var Model = {
    _active: null,
    errorKind: errorKind,   // 界面层按同一口径决定「重试 / 重拍 / 提示」与文案
    /* 授权三件套转发给当前引擎：只有云端引擎有 SDK 客户端，模拟引擎直接说未初始化 */
    authState: function () {
      return this._active && this._active.authState
        ? this._active.authState() : Promise.resolve({ loggedIn: false, name: '', error: '当前不是云端引擎' });
    },
    authSignIn: function (url) {
      return this._active && this._active.authSignIn
        ? this._active.authSignIn(url) : Promise.resolve({ ok: false, error: '当前不是云端引擎' });
    },
    authHandleCallback: function () {
      return this._active && this._active.authHandleCallback
        ? this._active.authHandleCallback() : Promise.resolve({ ok: false, error: '当前不是云端引擎' });
    },
    /* 诊断用：最近真实云端调用的 token 明细（只读副本）。usageLog 挂在 CloudModel 上，
       门面统一暴露，便于判断「到底有没有真的调用过云端」，不再让诊断记录为空。 */
    getUsageTail: function (n) {
      var log = CloudModel.usageLog || [];
      return log.slice(-(n || 5));
    },

    init: function () {
      var explicit = !!(window.ZD && window.ZD.state && window.ZD.state.settings.aiModeExplicit);
      var saved = window.ZD && window.ZD.state ? window.ZD.state.settings.aiMode : null;
      /* 默认云端：配置就绪且用户没有显式选过模拟时，一律走真实 AI。
         修复：旧逻辑只在局部把 null 推断成 cloud，却没写回 state，
         导致 app 启动段按 state 里仍为 null 判断而跳过 initCloud，永久停在模拟题库。
         现在把推断结果写回 state，让后续所有按 state 判断的地方口径一致。 */
      if (!explicit && !saved && window.ZD_CLOUD) {
        saved = 'cloud';
        if (window.ZD && window.ZD.state) {
          window.ZD.state.settings.aiMode = 'cloud';
          window.ZD.save();
        }
      }
      this._active = saved === 'cloud' ? CloudModel : SimModel;
      if (saved === 'cloud' && !CloudModel._client) this._active = SimModel; // 未初始化则暂时回落，启动段会补 initCloud
      return this;
    },
    initCloud: function (publicConfig) {
      var ok = CloudModel.initCloud(publicConfig);
      if (ok) {
        this._active = CloudModel;
        if (window.ZD && window.ZD.state) { window.ZD.state.settings.aiMode = 'cloud'; window.ZD.save(); }
      } else {
        this._active = SimModel;
        /* 初始化失败（如 SDK 未加载）只切内存模拟，不持久化 sim：
           保持云端意图，下次调用会重试；由界面显式提示用户当前为模拟模式。 */
      }
      return this.mode();
    },
    _fallbackToSim: function (reason) {
      this._active = SimModel;
      /* 注意：单次调用失败只切回内存中的模拟模型，不持久化 aiMode=sim。
         否则一次网络/鉴权抖动就会永久关掉云端、且界面毫无提示，用户永远不知道 AI 没被调用。
         持久化的意图仍保持 cloud，下次调用/重载会重试；用户可手动在设置里切到模拟。 */
      return reason;
    },
    setMode: function (mode) {
      /* 用户主动在设置里选过模式：标记显式选择，迁移逻辑不再覆盖 */
      if (window.ZD && window.ZD.state) { window.ZD.state.settings.aiModeExplicit = true; }
      if (mode === 'cloud') {
        if (window.ZD_CLOUD) this.initCloud(window.ZD_CLOUD);
        else { if (window.ZD && window.ZD.state) { window.ZD.state.settings.aiMode = 'sim'; window.ZD.save(); } }
      } else {
        this._active = SimModel;
        if (window.ZD && window.ZD.state) { window.ZD.state.settings.aiMode = 'sim'; window.ZD.save(); }
      }
      return this.mode();
    },
    mode: function () { return this._active ? this._active.name : 'sim'; },
    isSim: function () { return this.mode() === 'sim'; },
    abort: function () { if (this._active === CloudModel) CloudModel.abort(); return this; },

    recognize: function (image) {
      return this._active.recognize(image).then(function (r) {
        /* 归一化：云端可能返回单题（question）或多题（questions），统一为列表 */
        if (r && r.ok && r.question && !r.questions) r.questions = [r.question];
        return r;
      }).catch(function (err) {
        return { ok: false, error: err && err.message, fallback: 'sim' };
      });
    },
    answer: function (q, image, opts) {
      return this._active.answer(q, image, opts).catch(function (err) {
        return { ok: false, error: err && err.message, kind: errorKind(err) };
      });
    },
    answerGarbled: answerGarbled,
    recognitionGarbage: recognitionGarbage,
    /* 手动刷新答案：临时切到指定引擎/模型，调用结束后恢复原来的引擎。
       自带 AI 与 WorkBuddy 之间真正换一家，而不是同一家重复问。 */
    answerWithEngine: function (q, image, engine, model) {
      var CAI = window.ZD_CUSTOM_AI;
      var wasCustom = !!(CloudModel._customChain && CloudModel._customChain.length);
      function restore() {
        if (wasCustom && CAI) CAI.install();
        else {
          CloudModel._customChain = null;
          CloudModel._client = null;
          CloudModel._config = null;
          CloudModel._available = null;
          CloudModel._modelPromise = null;
          if (window.ZD_CLOUD) Model.initCloud(window.ZD_CLOUD);
        }
      }
      if (engine === 'custom') {
        if (!CAI || !CAI.install()) return Promise.resolve({ ok: false, error: '自带 AI 未配置完整' });
      } else {
        CloudModel._customChain = null;
        CloudModel._client = null;
        CloudModel._config = null;
        CloudModel._available = null;
        CloudModel._modelPromise = null;
        if (!window.ZD_CLOUD || Model.initCloud(window.ZD_CLOUD) === 'sim') {
          restore();
          return Promise.resolve({ ok: false, error: 'WorkBuddy 云端不可用' });
        }
      }
      return CloudModel.answer(q, image, { model: model }).then(function (r) {
        restore(); return r;
      }, function (e) {
        restore(); throw e;
      });
    },
    /* 确认页刷新按钮的候选列表：自带 AI（多模态/文本）+ WorkBuddy 多模型链 */
    aiCandidates: function () {
      var out = [];
      var CAI = window.ZD_CUSTOM_AI;
      var cfg = CAI && CAI.getConfig();
      if (cfg && cfg.enabled && cfg.baseUrl && cfg.apiKey && cfg.model) {
        var name = (CAI.PRESETS[cfg.preset] || CAI.PRESETS.custom).name;
        var ids = [], v = cfg.visionModel || cfg.model;
        [v, cfg.model].forEach(function (id) { if (id && ids.indexOf(id) < 0) ids.push(id); });
        ids.forEach(function (id) { out.push({ engine: 'custom', model: id, label: '自带 AI · ' + name + ' · ' + id }); });
      }
      /* WorkBuddy 候选始终列出（只要云端配置在），这样自带 AI 正在用时也能一键换一家。 */
      if (window.ZD_CLOUD) {
        MODEL_CHAIN.forEach(function (id) { out.push({ engine: 'workbuddy', model: id, label: 'WorkBuddy · ' + id }); });
      }
      return out;
    },
    explain: function (q, level, image) {
      return this._active.explain(q, level, image).catch(function (err) {
        return { ok: false, error: err && err.message };
      });
    },
    annotate: function (q, image) {
      if (!this._active || typeof this._active.annotate !== 'function') {
        return Promise.resolve({ ok: false, error: '当前模式不支持题干标注' });
      }
      return this._active.annotate(q, image).catch(function (err) {
        return { ok: false, error: err && err.message };
      });
    },
    generateVariant: function (kpId, excludeQid) {
      return this._active.generateVariant(kpId, excludeQid).catch(function (err) {
        return { ok: false, error: err && err.message };
      });
    }
  };

  /* 暴露给 custom-ai.js：用户自配置第三方平台时注入兼容客户端并覆盖模型链。
     只读引用，不改变原有 cloud/sim 行为。 */
  Model._CloudModel = CloudModel;
  window.ZD_MODEL = Model;
})();
