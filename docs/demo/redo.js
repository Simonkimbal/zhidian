/* 知点 · 重做闭环（第三阶段）
 * 纸质卷做完后：错题级拍照回传 → 确定性判分 → 三次连击达标 → 事件追加。
 * 判分复用前期 core.js:gradeKeyStep（1415-1441），不交给 AI。
 * 照片存 media（不入事件流，沿用前期口径），事件只记 redo_photo_saved 溯源。
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.ZD_REDO = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var MASTER_TIMES = 3;

  /* 确定性判分：搬自 core.js:gradeKeyStep，保留 kw 缺失兜底（缺了会抛异常）。 */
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
      return { ok: hits.length >= need, hits: hits, noRubric: !hasRubric,
        detail: '命中 ' + hits.length + '/' + q.keyPoints.length + ' 个得分点' };
    }
    var ks = (q.keyStep && Array.isArray(q.keyStep.kw)) ? q.keyStep : { kw: [] };
    for (var m = 0; m < ks.kw.length; m++) {
      if (text.indexOf(ks.kw[m]) >= 0) { hits.push(ks.kw[m]); break; }
    }
    return { ok: hits.length > 0, hits: hits, noRubric: ks.kw.length === 0,
      detail: hits.length ? '写到了关键一步' : '没写到关键一步' };
  }

  /* 从数据源事件流判断某 kp 在加入本次答对后是否达成"连续三次" */
  function masteryAfter(events, kp, nowOk) {
    var seq = (events || []).filter(function (e) {
      return e && e.e === 'practice_done' && e.kp === kp;
    }).map(function (e) {
      return { t: e.t || e.created_at || 0, ok: !!e.ok };
    });
    seq.push({ t: Date.now(), ok: !!nowOk });
    seq.sort(function (a, b) { return a.t - b.t; });
    var streak = 0;
    for (var i = 0; i < seq.length; i++) {
      if (seq[i].ok) { streak++; if (streak >= MASTER_TIMES) return true; }
      else streak = 0;
    }
    return false;
  }

  function createRedo(source, opts) {
    if (!source || typeof source.appendEvent !== 'function') throw new Error('SOURCE_REQUIRED');
    opts = opts || {};

    return {
      /* 保存错题级回传照片（学生或家长拍回）。照片存 media，事件只记溯源。 */
      savePhoto: async function (qid, dataUrl, meta) {
        meta = meta || {};
        var key = 'REDO-' + qid + '-' + (meta.now || Date.now());
        if (typeof source.putMedia === 'function') {
          await source.putMedia(key, { dataUrl: dataUrl, qid: qid, role: meta.sourceRole || 'child' });
        }
        var ev = await source.appendEvent({
          e: 'redo_photo_saved', qid: qid,
          payload: { mediaKey: key, source_role: meta.sourceRole || 'child', paper_id: meta.paperId || null }
        }, meta);
        return { ok: true, mediaKey: key, event: ev };
      },

      /* 判分 + 记录 practice_done；达标时追加 mastered 事件。
       * 返回 { ok, grade, masteredNow, events } */
      submit: async function (q, text, meta) {
        meta = meta || {};
        if (!q || !q.id) throw new Error('QUESTION_REQUIRED');
        var grade = gradeKeyStep(q, text);
        var evs = (typeof source.getEvents === 'function') ? await source.getEvents() : [];

        var evsArr = Array.isArray(evs) ? evs : (evs.rows || []);
        var masteredNow = masteryAfter(evsArr, q.kp, grade.ok);

        var events = [];
        events.push(await source.appendEvent({
          e: 'practice_done', qid: q.id, kp: q.kp, ok: grade.ok,
          payload: { hits: grade.hits, detail: grade.detail, paper_id: meta.paperId || null,
            source_role: meta.sourceRole || 'child', no_rubric: grade.noRubric }
        }, meta));

        // 用新事件流再判一次，确保写入后有连续三次记录才落 mastered（且不重复落）
        if (masteredNow && typeof source.getEvents === 'function') {
          var after = await source.getEvents();
          var afterArr = Array.isArray(after) ? after : (after.rows || []);
          var already = afterArr.some(function (e) { return e && e.e === 'mastered' && e.kp === q.kp; });
          if (!already) {
            events.push(await source.appendEvent({
              e: 'mastered', kp: q.kp,
              payload: { times: MASTER_TIMES, qid: q.id }
            }, meta));
          }
        }

        return { ok: true, grade: grade, masteredNow: masteredNow, events: events };
      },

      /* 家长报告数据：本周重做数、达标知识点、待巩固薄弱点（只读派生，不评判） */
      parentReport: async function () {
        var evs = (typeof source.getEvents === 'function') ? await source.getEvents() : [];
        var arr = Array.isArray(evs) ? evs : (evs.rows || []);
        var week = 7 * 24 * 3600 * 1000, now = Date.now();
        var done = arr.filter(function (e) { return e && e.e === 'practice_done'; });
        var thisWeek = done.filter(function (e) { return (e.t || 0) >= now - week; });
        var okWeek = thisWeek.filter(function (e) { return e.ok; });
        var mastered = {};
        arr.forEach(function (e) { if (e && e.e === 'mastered' && e.kp) mastered[e.kp] = true; });
        var pending = {};
        done.forEach(function (e) { if (e && e.kp && !mastered[e.kp]) pending[e.kp] = (pending[e.kp] || 0) + 1; });
        return {
          weekRedo: thisWeek.length,
          weekCorrect: okWeek.length,
          rate: thisWeek.length ? Math.round(okWeek.length / thisWeek.length * 100) : null,
          masteredKps: Object.keys(mastered),
          pendingKps: Object.keys(pending).sort(function (a, b) { return pending[b] - pending[a]; }),
          advice: thisWeek.length === 0
            ? '本周还没有重做记录，先从一道错题开始。'
            : (okWeek.length / thisWeek.length < 0.5
              ? '重做正确率偏低，建议先回到错因讲解，再练同类题。'
              : '保持稳定，继续巩固尚未达标的知识点。')
        };
      }
    };
  }

  return {
    createRedo: createRedo,
    gradeKeyStep: gradeKeyStep,
    masteryAfter: masteryAfter,
    MASTER_TIMES: MASTER_TIMES
  };
});
