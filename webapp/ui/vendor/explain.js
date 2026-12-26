/* 知点 · 同伴讲题闭环（第四阶段，新建）
 * 状态机：pending(待认领) → claimed(已认领) → explaining(讲解中) →
 *         confirmed(已讲清) / needs_reredo(需重讲)
 * 口径：先给提示不给答案（搬前期 app.js:1846-1877 nextHint/lecAnswer）；
 *       讲清需提问者确认；讲后独立重做成功才更新掌握度；同一题反复认领不计公会分。
 * 第一版不录音、不做好友/链接分享。可见性由 zd_explain RLS 保证仅问答双方。
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.ZD_EXPLAIN = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var HINTS = [
    '先看看这道题问的是什么，把已知条件圈出来。',
    '试着把条件代入，想想第一步该做什么。',
    '关键一步是把未知量单独放到一边，再计算。'
  ];

  var TRANSITIONS = {
    pending: ['claimed'],
    claimed: ['explaining', 'pending'],
    explaining: ['confirmed', 'needs_reredo'],
    needs_reredo: ['explaining'],
    confirmed: []
  };

  function makeId(now, asker, qid) {
    return 'EX-' + (now || Date.now()) + '-' + String(asker || '').slice(0, 6) + '-' + String(qid || '').slice(0, 6);
  }

  function createExplain(source, opts) {
    if (!source || typeof source.putExplain !== 'function') throw new Error('SOURCE_REQUIRED');
    opts = opts || {};

    function can(from, to) {
      return (TRANSITIONS[from] || []).indexOf(to) >= 0;
    }

    return {
      HINTS: HINTS,
      TRANSITIONS: TRANSITIONS,

      /* 发起提问：提问者进入 pending */
      ask: async function (qid, askerUid, meta) {
        meta = meta || {};
        if (!qid || !askerUid) return { ok: false, reason: 'MISSING_UID_OR_QID' };
        var id = meta.id || makeId(meta.now || Date.now(), askerUid, qid);
        var row = {
          id: id, qid: qid, asker_uid: askerUid, explainer_uid: null,
          status: 'pending', content: '', confirmed_ok: null,
          created_at: meta.now || Date.now(), updated_at: meta.now || Date.now()
        };
        var saved = await source.putExplain(row);
        if (typeof source.appendEvent === 'function') {
          await source.appendEvent({ e: 'question_shared', qid: qid, payload: { explain_id: id, asker_uid: askerUid } }, meta);
        }
        return { ok: true, explain: saved };
      },

      /* 同学认领：pending → claimed，同一题同一人重复认领不计 */
      claim: async function (explainId, explainerUid, meta) {
        meta = meta || {};
        var all = await source.getExplains();
        var ex = all[explainId];
        if (!ex) return { ok: false, reason: 'NOT_FOUND' };
        // 重复认领优先判定，给出明确原因（否则会被状态检查先拦成 BAD_STATE）
        if (ex.explainer_uid && ex.explainer_uid === explainerUid) return { ok: false, reason: 'DUPLICATE_CLAIM' };
        if (!can(ex.status, 'claimed')) return { ok: false, reason: 'BAD_STATE', status: ex.status };
        ex.explainer_uid = explainerUid;
        ex.status = 'claimed';
        ex.updated_at = meta.now || Date.now();
        var saved = await source.putExplain(ex);
        if (typeof source.appendEvent === 'function') {
          await source.appendEvent({ e: 'explain_claimed', qid: ex.qid, payload: { explain_id: explainId, explainer_uid: explainerUid } }, meta);
        }
        return { ok: true, explain: saved };
      },

      /* 讲解阶梯：按 level 返提示，最后一级才给完整思路，绝不直接给答案。
       * 搬前期 nextHint：前两级不带图省 token，第 3 级才允许带图。 */
      nextHint: function (explain, level, question) {
        var lv = level || 0;
        if (lv >= HINTS.length) {
          return { ok: true, level: HINTS.length, done: true, text: '思路已给全，请提问者自己写出答案。', withFigure: false };
        }
        // 前两级纯文字提示；第 3 级允许带题图（前期省 token 口径）
        var withFigure = lv === HINTS.length - 1 && !!(question && question.figureKey);
        return { ok: true, level: lv + 1, done: lv + 1 >= HINTS.length,
          text: HINTS[lv], withFigure: withFigure };
      },

      /* 提交讲解内容：claimed/explaining/needs_reredo → explaining */
      explainStep: async function (explainId, content, meta) {
        meta = meta || {};
        var all = await source.getExplains();
        var ex = all[explainId];
        if (!ex) return { ok: false, reason: 'NOT_FOUND' };
        var next = ex.status === 'claimed' || ex.status === 'needs_reredo' ? 'explaining' : ex.status;
        if (next !== 'explaining') return { ok: false, reason: 'BAD_STATE', status: ex.status };
        ex.content = String(content || '');
        ex.status = 'explaining';
        ex.updated_at = meta.now || Date.now();
        var saved = await source.putExplain(ex);
        return { ok: true, explain: saved };
      },

      /* 听懂确认：只有提问者本人可确认。explaining → confirmed */
      confirm: async function (explainId, askerUid, ok, meta) {
        meta = meta || {};
        var all = await source.getExplains();
        var ex = all[explainId];
        if (!ex) return { ok: false, reason: 'NOT_FOUND' };
        if (ex.asker_uid !== askerUid) return { ok: false, reason: 'NOT_ASKER' };
        var target = ok ? 'confirmed' : 'needs_reredo';
        if (!can(ex.status, target)) return { ok: false, reason: 'BAD_STATE', status: ex.status };
        ex.status = target;
        ex.confirmed_ok = !!ok;
        ex.updated_at = meta.now || Date.now();
        var saved = await source.putExplain(ex);
        if (typeof source.appendEvent === 'function') {
          await source.appendEvent({
            e: ok ? 'explained_ok' : 'explained_need_reredo',
            qid: ex.qid,
            payload: { explain_id: explainId, explainer_uid: ex.explainer_uid, asker_uid: askerUid }
          }, meta);
        }
        return { ok: true, explain: saved };
      },

      /* 讲后独立重做：调用方传入 redo.submit 的结果，达标才真正更新掌握度。
       * 这里只做留痕与判定，不重复实现判分。 */
      afterRedo: async function (explainId, redoResult, meta) {
        meta = meta || {};
        var all = await source.getExplains();
        var ex = all[explainId];
        if (!ex) return { ok: false, reason: 'NOT_FOUND' };
        if (ex.status !== 'confirmed') return { ok: false, reason: 'NOT_CONFIRMED', status: ex.status };
        var independentOk = !!(redoResult && redoResult.grade && redoResult.grade.ok);
        ex.independentRedoOk = independentOk;
        ex.updated_at = meta.now || Date.now();
        var saved = await source.putExplain(ex);
        if (typeof source.appendEvent === 'function') {
          await source.appendEvent({
            e: 'skill_used', // 与伙伴维度口径一致：引用/讲解后独立重做成功
            qid: ex.qid,
            payload: { explain_id: explainId, ok: independentOk, mastered: !!(redoResult && redoResult.masteredNow) }
          }, meta);
        }
        return { ok: true, explain: saved, independentOk: independentOk,
          mastered: !!(redoResult && redoResult.masteredNow) };
      },

      /* 公会贡献统计：发起 + 讲清（需确认），同一题反复认领只算一次 */
      guildScore: async function () {
        var all = await source.getExplains();
        var list = Object.keys(all).map(function (k) { return all[k]; });
        var asked = list.length;
        var confirmed = list.filter(function (e) { return e.status === 'confirmed'; });
        var uniquePairs = {};
        confirmed.forEach(function (e) {
          uniquePairs[e.qid + '|' + e.explainer_uid] = true;
        });
        return {
          asked: asked,
          confirmed: confirmed.length,
          effective: Object.keys(uniquePairs).length,
          rate: asked ? Math.round(confirmed.length / asked * 100) : null
        };
      }
    };
  }

  return {
    createExplain: createExplain,
    HINTS: HINTS,
    TRANSITIONS: TRANSITIONS,
    makeId: makeId
  };
});
