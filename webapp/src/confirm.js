/* 知点 · 回流一键确认入库（第二阶段）
 *
 * 用户确认是必须环节（12-reflow-contract.md 硬约束 3）：
 *  结构化预览 → 用户改错因/知识点 → 确认 → 写题本 + append 事件。
 * 本模块只做编排，字段校验由 reflow.js 负责，存储由 datasource.js 负责。
 *
 * 双环境：浏览器挂 window.ZD_CONFIRM，Node 用 require()。
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.ZD_CONFIRM = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var SLOW_CONFIRM_MS = 10000; // 超过 10 秒视为交互设计失败

  function makeQid(now) {
    return 'q_' + (now || Date.now()).toString(36) + '_' + Math.random().toString(36).slice(2, 7);
  }

  /**
   * 把云端/本地驼峰字段映射成 zd_questions 表字段（snake_case）。
   * 这是一层薄适配：业务层仍用前期字段名，落库时对齐 9 张表 schema。
   */
  function toRow(q, opts) {
    return {
      id: opts.qid,
      kp: q.kp || null,
      subject: q.subject || null,
      grade: opts.grade || null,
      type: q.type || '解答',
      diff: q.diff || '中',
      stem: q.stem,
      options: q.options || null,
      answer: q.answer || '',
      turn: q.turn || '',
      analysis: q.analysis || '',
      hints: q.hints || [],
      key_step: q.keyStep || { prompt: '这道题的关键一步是什么？', kw: [] },
      key_points: q.keyPoints || null,
      annotations: opts.annotations || [],
      diagnosis: opts.diagnosis || { cue: '', selfTest: '' },
      q_type: opts.qType || 'wrong',
      source_role: opts.sourceRole || 'child',
      source_platform: opts.sourcePlatform || q.source_platform || null,
      captured_at: opts.now || Date.now(),
      created_at: opts.now || Date.now()
    };
  }

  /**
   * @param source     DataSource 实例（Local 或 Cloud，同接口）
   * @returns { confirmReflow(parsed, opts) }
   *
   * parsed: reflow.parseExternalAnswer 的返回值
   * opts: {
   *   qid, edits:{kp,cause,sub,subject,answer}, sourcePlatform, sourceRole,
   *   grade, qType, annotations, diagnosis, startedAt, now, uid
   * }
   */
  function createConfirm(source) {
    if (!source || typeof source.putQuestion !== 'function') throw new Error('SOURCE_REQUIRED');

    return {
      confirmReflow: async function (parsed, opts) {
        if (!parsed || parsed.ok !== true) throw new Error('PARSE_FAILED');
        opts = opts || {};
        var now = opts.now || Date.now();
        var qid = opts.qid || makeQid(now);

        // 用户可改字段：错因/知识点/学科/答案（确认页可编辑的部分）
        var edits = opts.edits || {};
        var q = Object.assign({}, parsed.question);
        if (edits.kp) q.kp = edits.kp;
        if (edits.subject) q.subject = edits.subject;
        if (edits.answer !== undefined) q.answer = edits.answer;
        q.id = qid;

        var latency = opts.startedAt != null ? Math.max(0, now - opts.startedAt) : null;
        var meta = {
          uid: opts.uid,
          sourcePlatform: opts.sourcePlatform || q.source_platform || null,
          sourceRole: opts.sourceRole || 'child',
          confirmLatency: latency,
          serverTime: now
        };

        var row = toRow(q, {
          qid: qid, grade: opts.grade, annotations: parsed.annotations,
          diagnosis: parsed.diagnosis, sourceRole: meta.sourceRole,
          sourcePlatform: meta.sourcePlatform, qType: opts.qType, now: now
        });

        await source.putQuestion(row);

        var events = [];
        events.push(await source.appendEvent({
          e: 'captured', qid: qid, kp: q.kp,
          source: meta.sourcePlatform || 'reflow',
          payload: { type: q.type, source_mode: q.source_mode || 'solve' }
        }, meta));

        if (edits.cause) {
          events.push(await source.appendEvent({
            e: 'cause_tagged', qid: qid, cause: edits.cause, sub: edits.sub || null
          }, meta));
        }

        events.push(await source.appendEvent({
          e: 'reflow_done', qid: qid,
          payload: {
            source_platform: meta.sourcePlatform,
            confirm_latency: latency,
            warnings: parsed.warnings || []
          }
        }, meta));

        return {
          ok: true,
          qid: qid,
          question: row,
          events: events,
          confirmLatency: latency,
          slowConfirm: latency != null && latency > SLOW_CONFIRM_MS,
          warnings: parsed.warnings || []
        };
      }
    };
  }

  return {
    createConfirm: createConfirm,
    toRow: toRow,
    makeQid: makeQid,
    SLOW_CONFIRM_MS: SLOW_CONFIRM_MS
  };
});
