/* 知点 · 外部 AI 回流解析管线（第二阶段）
 *
 * 设计原则（见 shaping/12-reflow-contract.md）：
 *  1. 解析函数原样搬自前期 model.js / core.js，只把 window.ZD_DATA 依赖改成 deps 注入；
 *  2. 严格顺序 extractJson → normalizeQuestion/normalizeDetected → sanitizeAnnotations/sanitizeDiagnosis；
 *  3. 识别阶段绝不编造 answer/turn/analysis，主观题不给 cue/selfTest；
 *  4. keyStep.kw 兜底为 []，防止 gradeKeyStep 抛异常；
 *  5. 新增 sourcePlatform / sourceMode / confirmLatency，服务端字段由 datasource 覆盖。
 *
 * 双环境：浏览器挂 window.ZD_REFLOW，Node 用 require()。
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.ZD_REFLOW = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // ---------- 1. JSON 提取（model.js:115-121，直接搬）----------
  function extractJson(raw) {
    if (!raw) return null;
    var s = String(raw).trim().replace(/^```(?:json)?/i, '').replace(/```$/g, '').trim();
    var start = s.indexOf('{'), end = s.lastIndexOf('}');
    if (start < 0 || end < 0 || end < start) return null;
    try { return JSON.parse(s.slice(start, end + 1)); } catch (e) { return null; }
  }

  // ---------- 2. 学科 / 知识点映射（model.js:148-159, 208-216，直接搬）----------
  function mapSubject(name) {
    var s = String(name || '');
    var pairs = [['数学', 'MATH'], ['物理', 'PHYS'], ['化学', 'CHEM'], ['地理', 'GEO'], ['英语', 'ENGL']];
    for (var i = 0; i < pairs.length; i++) if (s.indexOf(pairs[i][0]) >= 0) return pairs[i][1];
    var up = s.toUpperCase();
    var ids = ['MATH', 'PHYS', 'CHEM', 'GEO', 'ENGL'];
    for (var j = 0; j < ids.length; j++) if (up.indexOf(ids[j]) >= 0) return ids[j];
    return 'MATH';
  }

  function makeMapKp(knowledge) {
    var list = knowledge || [];
    return function mapKp(name) {
      if (!name) return list.length ? list[0].id : 'MATH.unk';
      for (var i = 0; i < list.length; i++) if (list[i].name === name) return list[i].id;
      for (var j = 0; j < list.length; j++) {
        if (list[j].name.indexOf(name) >= 0 || name.indexOf(list[j].name) >= 0) return list[j].id;
      }
      return list.length ? list[0].id : 'MATH.unk';
    };
  }

  function normBox(o) {
    var y0 = Number(o.y0), y1 = Number(o.y1);
    if (!isFinite(y0) || !isFinite(y1)) return null;
    if (y0 < 0 || y1 > 100 || y1 <= y0 || (y1 - y0) > 100) return null;
    return { y0: y0, y1: y1 };
  }

  // ---------- 3. 识别草稿规整（model.js:170-194，直接搬 + 来源字段）----------
  function makeNormalizeDetected(mapKp) {
    var TYPES = ['选择', '多选', '填空', '解答', '证明'];
    return function normalizeDetected(o, opts) {
      if (!o || !o.stem) return null;
      opts = opts || {};
      var no = String(o.no == null ? '' : o.no).replace(/[.、)）\s]/g, '').trim();
      var stem = String(o.stem).trim();
      if (no && !/^\s*\(?\d+\s*[.、)）]/.test(stem)) stem = no + '. ' + stem;
      return {
        no: no,
        box: normBox(o),
        kp: opts.forceKp || mapKp(o.kp),
        subject: mapSubject(o.subject),
        type: TYPES.indexOf(o.type) >= 0 ? o.type : '解答',
        diff: o.diff || '中',
        stem: stem,
        options: (Array.isArray(o.options) && o.options.length) ? o.options : null,
        complete: o.complete !== false,
        // 防编造核心闸门：识别阶段一律留空
        answer: '', turn: '', analysis: '',
        hints: ['先回到定义与已知条件', '列出关键步骤再动笔', '对照解析完整复算'],
        keyStep: { prompt: '这道题的关键一步是什么？', kw: [] },
        keyPoints: null,
        source: opts.sourcePlatform || 'cloud',
        source_platform: opts.sourcePlatform || null,
        source_mode: 'detect',
        id: null
      };
    };
  }

  // ---------- 4. 求解结果规整（model.js:219-255，直接搬 + 来源字段）----------
  function makeNormalizeQuestion(mapKp) {
    var TYPES = ['选择', '多选', '填空', '解答', '证明'];
    return function normalizeQuestion(o, forceKp, opts) {
      if (!o || !o.stem || !o.answer) return null; // 求解硬门槛：无题干或无答案不入库
      opts = opts || {};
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
          // 判分关键词必须保留：缺了会让 gradeKeyStep 读 kw.length 抛异常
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
        })(),
        source: opts.sourcePlatform || 'cloud',
        source_platform: opts.sourcePlatform || null,
        source_mode: 'solve',
        id: null
      };
    };
  }

  // ---------- 5. 白名单校验（core.js:752-793，直接搬）----------
  function sanitizeAnnotations(o, stem) {
    var out = [];
    if (!o || typeof o !== 'object') return out;
    var KINDS = { '已知条件': 1, '所求目标': 1, '关键数值': 1, '隐含条件': 1, '考点词': 1 };
    var src = String(stem || '');
    var str = function (v, max) {
      return String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').slice(0, max || 120).trim();
    };
    var arr = Array.isArray(o.annotations) ? o.annotations.slice(0, 8) : [];
    var used = [];
    for (var i = 0; i < arr.length; i++) {
      var a = arr[i]; if (!a || typeof a !== 'object') continue;
      var kind = str(a.kind, 8);
      if (!KINDS[kind]) continue;
      var text = str(a.text, 40);
      if (!text || src.indexOf(text) < 0) continue; // 原文命中安全阀
      var pos = src.indexOf(text);
      var overlap = false;
      for (var u = 0; u < used.length; u++) {
        if (pos < used[u][1] && pos + text.length > used[u][0]) { overlap = true; break; }
      }
      if (overlap) continue;
      used.push([pos, pos + text.length]);
      out.push({ text: text, kind: kind, note: str(a.note, 20), pos: pos });
    }
    return out;
  }

  function sanitizeDiagnosis(o, q) {
    var blank = { cue: '', selfTest: '' };
    if (!o || typeof o !== 'object' || !q) return blank;
    var type = String(q.type || '');
    var objective = (type === '选择' || type === '多选' || type === '填空');
    if (!objective) return blank; // 主观题留空
    var str = function (v, max) {
      return String(v == null ? '' : v).replace(/[\u0000-\u001f<>]/g, ' ').slice(0, max).trim();
    };
    return { cue: str(o.cue, 24), selfTest: str(o.selfTest, 20) };
  }

  // ---------- 6. 确定性判分（core.js:1415-1441，直接搬）----------
  function gradeKeyStep(q, text) {
    text = (text || '').trim();
    if (!text) return { ok: false, hits: [], noRubric: false, detail: '没有作答' };
    var hits = [];
    if (q.type === '解答' && Array.isArray(q.keyPoints) && q.keyPoints.length) {
      var need = Math.ceil(q.keyPoints.length / 2);
      var hasRubric = false;
      for (var i = 0; i < q.keyPoints.length; i++) {
        var kws = (q.keyPoints[i] && Array.isArray(q.keyPoints[i].kw)) ? q.keyPoints[i].kw : [];
        if (kws.length) hasRubric = true;
        for (var j = 0; j < kws.length; j++) {
          if (text.indexOf(kws[j]) >= 0) { hits.push(q.keyPoints[i].k); break; }
        }
      }
      return { ok: hits.length >= need, hits: hits, noRubric: !hasRubric, detail: '命中 ' + hits.length + '/' + q.keyPoints.length + ' 个得分点' };
    }
    var ks = (q.keyStep && Array.isArray(q.keyStep.kw)) ? q.keyStep : { kw: [] };
    for (var m = 0; m < ks.kw.length; m++) {
      if (text.indexOf(ks.kw[m]) >= 0) { hits.push(ks.kw[m]); break; }
    }
    return {
      ok: hits.length > 0, hits: hits, noRubric: ks.kw.length === 0,
      detail: hits.length ? '写到了关键一步' : '没写到关键一步'
    };
  }

  // ---------- 7. 失败分类（沿用前期 errorKind + 补齐回流场景）----------
  function classifyFailure(err) {
    if (!err) return 'unknown';
    var kind = err.kind || (typeof err === 'string' ? err : '');
    // 沿用前期 errorKind：SDK 的 unauthenticated/unauthorized 归一到 needLogin
    if (/unauthenticated|unauthorized/i.test(kind)) return 'needLogin';
    if (kind) return kind;
    var msg = String(err.message || err);
    if (/unauthenticated|401|needLogin|not.*sign/i.test(msg)) return 'needLogin';
    if (/timeout|timed out/i.test(msg)) return 'timeout';
    if (/network|fetch|ECONN/i.test(msg)) return 'network';
    if (/STORAGE_FULL|quota/i.test(msg)) return 'quota';
    if (/RLS_DENIED|permission|42501/i.test(msg)) return 'permission';
    return 'unknown';
  }

  // 失败卡文案：沿用前期"重试 / 重拍 / 手动录入"三出口的人话设计
  var FAILURE_COPY = {
    needLogin: '需要先登录才能调用 AI，请登录后重试。',
    timeout: 'AI 响应超时，建议重拍题面或换一个平台重试。',
    network: '网络不稳定，请检查连接后重试。',
    format: 'AI 的回答格式无法解析，请重新复制完整回答或重试。',
    content: 'AI 没给出明确答案，建议换个平台再问一次。',
    quota: '本地存储空间不足，请导出备份后清理。',
    permission: '没有写入权限，请检查登录状态。',
    unknown: '解析失败，可重试、重拍或手动录入。'
  };

  // ---------- 8. 主编排：外部 AI 回答 → 结构化结果 ----------
  function createReflow(deps) {
    deps = deps || {};
    var mapKp = makeMapKp(deps.knowledge);
    var normalizeDetected = makeNormalizeDetected(mapKp);
    var normalizeQuestion = makeNormalizeQuestion(mapKp);

    /**
     * @param raw      外部 AI 原始回答（可能带 ```json 围栏）
     * @param ctx      {sourcePlatform, mode:'solve'|'detect', forceKp, startedAt}
     * @returns {ok, question, annotations, diagnosis, errorKind, message, warnings}
     */
    function parseExternalAnswer(raw, ctx) {
      ctx = ctx || {};
      var mode = ctx.mode === 'detect' ? 'detect' : 'solve';
      var o = extractJson(raw);
      if (!o) return fail('format', raw);

      var q = mode === 'detect'
        ? normalizeDetected(o, { forceKp: ctx.forceKp, sourcePlatform: ctx.sourcePlatform })
        : normalizeQuestion(o, ctx.forceKp, { sourcePlatform: ctx.sourcePlatform });
      if (!q) return fail('content', raw);

      // 白名单校验：顺序不可跳过
      var annotations = sanitizeAnnotations(o, q.stem);
      var diagnosis = sanitizeDiagnosis(o, q);

      var warnings = [];
      if (!q.keyStep.kw.length && !(Array.isArray(q.keyPoints) && q.keyPoints.length)) {
        warnings.push('NO_RUBRIC'); // 无判分关键词，重做将判为"没写到关键一步"
      }
      if (annotations.length < (Array.isArray(o.annotations) ? o.annotations.length : 0)) {
        warnings.push('ANNOTATION_DROPPED'); // AI 编造/不匹配原文的圈画被丢弃
      }
      if (diagnosis.cue === '' && q.type !== '解答' && q.type !== '证明') {
        // 客观题线索为空是合法的，不告警
      }

      return {
        ok: true,
        question: q,
        annotations: annotations,
        diagnosis: diagnosis,
        errorKind: null,
        message: null,
        warnings: warnings
      };
    }

    function fail(kind, raw) {
      return {
        ok: false,
        question: null, annotations: [], diagnosis: { cue: '', selfTest: '' },
        errorKind: kind,
        message: FAILURE_COPY[kind] || FAILURE_COPY.unknown,
        raw: typeof raw === 'string' ? raw.slice(0, 4000) : '',
        warnings: []
      };
    }

    return {
      extractJson: extractJson,
      mapSubject: mapSubject,
      mapKp: mapKp,
      normalizeQuestion: normalizeQuestion,
      normalizeDetected: normalizeDetected,
      sanitizeAnnotations: sanitizeAnnotations,
      sanitizeDiagnosis: sanitizeDiagnosis,
      gradeKeyStep: gradeKeyStep,
      classifyFailure: classifyFailure,
      parseExternalAnswer: parseExternalAnswer,
      FAILURE_COPY: FAILURE_COPY
    };
  }

  // ---------- 9. 固定提示词模板（平台 LLM 用，要求以图为准）----------
  // 前期实测：带原卷图 + "以图为准" 正确率 100%，仅文字 50%。
  function buildReflowPrompt(ctx) {
    ctx = ctx || {};
    var imageNote = ctx.hasImage
      ? '【必须】以图为准：以用户提供的题面图片为准逐字转录，图片与文字冲突时以图片为准；图片上没写的作答一律不写。'
      : '只基于用户粘贴的文字，不补写、不推测未出现的内容。';
    return '你是「知点」的结构化解析器。把用户提供的外部 AI 回答解析为下面这个 JSON，不要输出其他文字。\n' +
      '规则：\n' +
      imageNote + '\n' +
      '绝不编造学生的作答、历史答案或做错记录；识别题目时 answer/turn/analysis 一律留空字符串。\n' +
      'annotations 中每项 text 必须能在 stem 里逐字找到，找不到就不要输出该项。\n' +
      'cue/selfTest 只在选择题/多选题/填空题填写，解答题/证明题留空字符串。\n' +
      '输出格式：\n' +
      '{"stem":"题干原文","subject":"数学","kp":"知识点名称","type":"选择|多选|填空|解答|证明","diff":"中",' +
      '"options":[],"answer":"答案","turn":"关键转折","analysis":"解析",' +
      '"keyStep":{"prompt":"关键一步提示","kw":["关键词"]},' +
      '"keyPoints":[{"k":"得分点","kw":["关键词"]}],' +
      '"annotations":[{"kind":"已知条件|所求目标|关键数值|隐含条件|考点词","text":"原文片段","note":"备注"}],' +
      '"cue":"线索","selfTest":"自测提醒"}';
  }

  return {
    createReflow: createReflow,
    extractJson: extractJson,
    sanitizeAnnotations: sanitizeAnnotations,
    sanitizeDiagnosis: sanitizeDiagnosis,
    gradeKeyStep: gradeKeyStep,
    classifyFailure: classifyFailure,
    buildReflowPrompt: buildReflowPrompt,
    FAILURE_COPY: FAILURE_COPY
  };
});
