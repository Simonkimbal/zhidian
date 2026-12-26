/* 知点 · 组卷模块（第三阶段）
 * 复用前期 core.js:pickQuiz（1465-1488）的核心逻辑：优先题加权 + 同源去重 + 洗牌。
 * 改造点：不再按 grade/内置题库选题，改为按用户题本 + 薄弱点(kp)/错因(cause) 筛选。
 * 保持确定性可注入随机源，便于测试。
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.ZD_QUIZ = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var MASTER_TIMES = 3;

  /* 从事件流提取每题的"答错次数"（按自然日去重）与是否已掌握，
   * 复用前期 repeatCounts/repeatBand 的口径：同一天同类只算 1 次。 */
  function buildStats(events, questions) {
    var eventsArr = Array.isArray(events) ? events : (events && events.rows) || [];
    var kpDays = {}, qidWrongDays = {}, okStreak = {};

    eventsArr.forEach(function (ev) {
      if (!ev) return;
      var t = ev.t || ev.created_at || 0;
      var day = dayKey(t);
      if (ev.e === 'captured' && ev.qid && ev.kp) {
        qidWrongDays[ev.qid] = qidWrongDays[ev.qid] || {};
        qidWrongDays[ev.qid][day] = true;
        (kpDays[ev.kp] = kpDays[ev.kp] || {})[day] = true;
      } else if (ev.e === 'practice_done' && ev.kp) {
        if (ev.ok) {
          var key = ev.kp;
          okStreak[key] = okStreak[key] || [];
          okStreak[key].push({ t: t, ok: true });
        } else {
          okStreak[ev.kp] = okStreak[ev.kp] || [];
          okStreak[ev.kp].push({ t: t, ok: false });
        }
      }
    });

    var mastered = {};
    Object.keys(okStreak).forEach(function (kp) {
      var seq = okStreak[kp].slice().sort(function (a, b) { return a.t - b.t; });
      var streak = 0;
      for (var i = 0; i < seq.length; i++) {
        if (seq[i].ok) { streak++; if (streak >= MASTER_TIMES) { mastered[kp] = true; break; } }
        else streak = 0;
      }
    });

    var wrongDays = {};
    Object.keys(qidWrongDays).forEach(function (qid) {
      wrongDays[qid] = Object.keys(qidWrongDays[qid]).length;
    });
    var kpWrongDays = {};
    Object.keys(kpDays).forEach(function (kp) {
      kpWrongDays[kp] = Object.keys(kpDays[kp]).length;
    });

    return { wrongDays: wrongDays, kpWrongDays: kpWrongDays, mastered: mastered };
  }

  function dayKey(ms) {
    var d = new Date(ms || 0);
    return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
  }

  /*  Fisher-Yates 洗牌，随机源可注入（测试传固定函数即可确定性） */
  function shuffle(arr, rnd) {
    var a = arr.slice();
    rnd = rnd || Math.random;
    for (var i = a.length - 1; i > 0; i--) {
      var r = Math.floor(rnd() * (i + 1));
      var tmp = a[i]; a[i] = a[r]; a[r] = tmp;
    }
    return a;
  }

  /* 组卷主函数
   * input:
   *   questions 题本对象或数组
   *   events    事件流数组
   *   opts: { kp, cause, subject, n, rnd, includeMastered }
   * output: { questions:[{no,qid,stem,...}], filter, excluded:{dup,mastered}, stats }
   */
  function buildPaper(questions, events, opts) {
    opts = opts || {};
    var n = Math.max(1, opts.n || 10);
    var list = Array.isArray(questions)
      ? questions.slice()
      : Object.keys(questions || {}).map(function (k) { return questions[k]; });

    var stats = buildStats(events, questions);
    var excluded = { dup: 0, mastered: 0, filtered: 0 };
    var seenStem = {};
    var candidates = [];

    list.forEach(function (q) {
      if (!q || !q.id) return;
      // 筛选薄弱点 / 错因 / 学科
      if (opts.kp && q.kp !== opts.kp) { excluded.filtered++; return; }
      if (opts.cause && q.cause !== opts.cause && (q.diagnosis || {}).primary !== opts.cause) {
        excluded.filtered++; return;
      }
      if (opts.subject && q.subject !== opts.subject) { excluded.filtered++; return; }
      // 已掌握默认不进卷（薄弱点重练优先）
      if (!opts.includeMastered && stats.mastered[q.kp]) { excluded.mastered++; return; }
      // 同源去重：题干归一化后相同只留一道（复用前期 usedStem 口径）
      var stemKey = normalizeStem(q.stem || '');
      if (stemKey && seenStem[stemKey]) { excluded.dup++; return; }
      if (stemKey) seenStem[stemKey] = true;

      candidates.push({
        qid: q.id,
        kp: q.kp || '',
        subject: q.subject || '',
        type: q.type || '',
        stem: q.stem || '',
        options: q.options || [],
        answer: q.answer || '',
        cause: q.cause || (q.diagnosis || {}).primary || '',
        wrongDays: stats.wrongDays[q.id] || 0,
        priority: !!(q.priority)
      });
    });

    // 优先题加权：错得多 / 手动标优的题排前（复用 pickQuiz 的 star 优先思路）
    candidates.forEach(function (c) {
      c.weight = c.wrongDays * 2 + (c.priority ? 10 : 0);
    });
    var starred = candidates.filter(function (c) { return c.weight > 0; });
    var rest = candidates.filter(function (c) { return c.weight <= 0; });

    // 至少留 1 道普通题（若普通题为 0 则不强制，沿用前期 n-1 上限思路的宽松版）
    var starCap = Math.max(0, n - 1);
    var pickedStar = shuffle(starred, opts.rnd).slice(0, rest.length === 0 ? n : starCap);
    var pickedRest = shuffle(rest, opts.rnd).slice(0, n - pickedStar.length);
    var picked = shuffle(pickedStar.concat(pickedRest), opts.rnd).slice(0, n);

    // 题号连续
    picked.forEach(function (c, i) { c.no = i + 1; });

    return {
      questions: picked,
      filter: { kp: opts.kp || null, cause: opts.cause || null, subject: opts.subject || null, n: n },
      excluded: excluded,
      poolSize: candidates.length
    };
  }

  function normalizeStem(s) {
    return String(s || '').replace(/^\d+[\.、．]\s*/, '').replace(/\s+/g, '').slice(0, 80);
  }

  return {
    buildPaper: buildPaper,
    buildStats: buildStats,
    shuffle: shuffle,
    normalizeStem: normalizeStem
  };
});
