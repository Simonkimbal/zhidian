/* 知点 · 派生层换源桥接 v1
 * 核心原则：不重写学情算法，直接复用前期 core.js 的纯函数。
 * 做法：从数据源拉数据 → 灌入 ZD.state（只读快照）→ 调用原有函数 → 返回结果。
 *
 * 前期 core.js 的这些函数是纯函数（只读 state.events，不写字段）：
 *   subjectOverview / questionDetail / wrongbook / kpDailySeries / activityByDay /
 *   heatmapGrid / heatLevel / streakStats / kpCausePie / kpStatus / retiredKps /
 *   kpTimeline / homeStats / qStats / repeatCounts / repeatBand
 * 换源只改数据从哪来，不改算法。
 */

(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.ZD_DERIVED = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // 新版本规则：同类连续三次答对才标记已巩固
  // 前期 retiredKps 是"间隔≥7天两次写对关键一步"，这里用三次达标覆盖
  var MASTER_TIMES = 3;

  /* 用数据源快照构造派生上下文。
   * ZD 是前期 core.js 的实例（由 harness 加载后传入）。
   * snapshot 形如 { profile, questions, events, knowledge, media }（与 datasource.exportAll 对齐）。
   */
  function createDerived(ZD, snapshot) {
    if (!ZD) throw new Error('ZD_REQUIRED');
    snapshot = snapshot || {};

    // 只替换 state 引用，不触碰真实存储；派生函数只读，安全。
    var prev = ZD.state;
    ZD.state = {
      v: 1,
      profile: snapshot.profile || { name: '我', stage: '', guardianConsent: false },
      settings: (snapshot.profile && snapshot.profile.settings) || {},
      customCauses: (snapshot.profile && snapshot.profile.custom_causes) || [],
      customKps: [],
      knowledgeExt: Object.values(snapshot.knowledge || {}).filter(function (n) { return n.custom; }),
      questions: snapshot.questions || {},
      media: snapshot.media || {},
      figures: {},
      events: snapshot.events || [],
      draft: null,
      errorLog: []
    };

    function call(name) {
      if (typeof ZD[name] !== 'function') throw new Error('DERIVED_FN_MISSING:' + name);
      return ZD[name].apply(ZD, Array.prototype.slice.call(arguments, 1));
    }

    // 包装函数把全部入参原样转发给前期原版函数（曾因漏转发导致 subjectOverview 无参返回全 0）
    var api = {
      // ---- 直接复用前期纯函数 ----
      subjectOverview: function () { return call.apply(null, ['subjectOverview'].concat(Array.prototype.slice.call(arguments))); },
      questionDetail: function () { return call.apply(null, ['questionDetail'].concat(Array.prototype.slice.call(arguments))); },
      practiceDetail: function () { return call.apply(null, ['practiceDetail'].concat(Array.prototype.slice.call(arguments))); },
      wrongbook: function () { return call.apply(null, ['wrongbook'].concat(Array.prototype.slice.call(arguments))); },
      kpDailySeries: function () { return call.apply(null, ['kpDailySeries'].concat(Array.prototype.slice.call(arguments))); },
      activityByDay: function () { return call.apply(null, ['activityByDay'].concat(Array.prototype.slice.call(arguments))); },
      heatmapGrid: function () { return call.apply(null, ['heatmapGrid'].concat(Array.prototype.slice.call(arguments))); },
      streakStats: function () { return call.apply(null, ['streakStats'].concat(Array.prototype.slice.call(arguments))); },
      kpCausePie: function () { return call.apply(null, ['kpCausePie'].concat(Array.prototype.slice.call(arguments))); },
      kpStatus: function () { return call.apply(null, ['kpStatus'].concat(Array.prototype.slice.call(arguments))); },
      kpTimeline: function () { return call.apply(null, ['kpTimeline'].concat(Array.prototype.slice.call(arguments))); },
      homeStats: function () { return call.apply(null, ['homeStats'].concat(Array.prototype.slice.call(arguments))); },
      qStats: function () { return call.apply(null, ['qStats'].concat(Array.prototype.slice.call(arguments))); },
      repeatCounts: function () { return call.apply(null, ['repeatCounts'].concat(Array.prototype.slice.call(arguments))); },
      repeatBand: function () { return call.apply(null, ['repeatBand'].concat(Array.prototype.slice.call(arguments))); },
      retiredKps: function () { return call.apply(null, ['retiredKps'].concat(Array.prototype.slice.call(arguments))); },
      kpTree: function () { return call.apply(null, ['kpTree'].concat(Array.prototype.slice.call(arguments))); },

      // ---- 新版本规则覆盖 ----
      // 返回达到"连续三次答对"的知识点列表，供掌握度与战力计分使用。
      // 关键：必须让"答错"参与计数并清零连击；早期版本先 filter 掉 ok=false，
      // 导致"连续"形同虚设（累计三次即算掌握），此处修正。
      masteredKps: function () {
        var evs = ZD.state.events.filter(function (e) { return e.e === 'practice_done' && e.kp; });
        var byKp = {};
        evs.forEach(function (e) {
          (byKp[e.kp] = byKp[e.kp] || []).push({ t: e.t, ok: !!e.ok, qid: e.qid || null });
        });
        var out = [];
        Object.keys(byKp).forEach(function (kp) {
          var seq = byKp[kp].slice().sort(function (a, b) { return a.t - b.t; });
          var streak = 0, maxStreak = 0, reachedAt = null;
          for (var i = 0; i < seq.length; i++) {
            if (seq[i].ok) {
              streak += 1;
              if (streak > maxStreak) maxStreak = streak;
              if (streak >= MASTER_TIMES && reachedAt === null) reachedAt = seq[i].t;
            } else {
              streak = 0; // 答错打断连击
            }
          }
          if (reachedAt !== null) {
            out.push({ kp: kp, successCount: maxStreak, continuous: true, reachedAt: reachedAt });
          }
        });
        return out;
      },

      // ---- 榜单计分数据源（供 07-ranking-design 的五维赛道）----
      rankSources: function () {
        var evs = ZD.state.events || {};
        var questions = ZD.state.questions || {};
        var count = function (type) {
          return evs.filter(function (e) { return e.e === type; }).length;
        };
        return {
          // 战力：净掌握 = 达标知识点数 - 回退数
          power: this.masteredKps().length - count('retired'),
          // 装备：题本建设 = 有效录入题数 + 学科覆盖数
          // 学科覆盖从题目的 subject 字段去重统计（subjectOverview 需要 subjectId 参数，不适合此处）
          equip: (function () {
            var subjects = {};
            Object.keys(questions).forEach(function (qid) {
              var s = questions[qid].subject;
              if (s) subjects[s] = true;
            });
            return Object.keys(questions).length + Object.keys(subjects).length;
          })(),
          // 公会：讲题贡献 = 发起提问 + 被确认讲清
          guild: count('question_shared') + count('explained_ok'),
          // 伙伴：工具与连接 = 技能采纳 + 引用后独立重做成功
          partner: count('skill_adopted') + count('skill_used'),
          // 副本：挑战完成（由 zd_rank 表结算，这里给占位）
          dungeon: count('quiz_done')
        };
      },

      // 恢复原 state（调用方用完可还原，避免污染宿主）
      restore: function () { ZD.state = prev; return this; },

      _ZD: ZD,
      _snapshot: snapshot
    };
    return api;
  }

  /* 便捷方法：直接从数据源创建派生视图
   * source: DataSource 实例（需实现 exportAll）
   * ZD: 前期 core.js 实例
   */
  async function fromSource(ZD, source) {
    var snapshot = await source.exportAll();
    return createDerived(ZD, snapshot);
  }

  return {
    createDerived: createDerived,
    fromSource: fromSource,
    MASTER_TIMES: MASTER_TIMES
  };
});
