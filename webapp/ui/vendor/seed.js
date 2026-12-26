/* 知点 · 演示种子数据
 * 把第一至五阶段测试中用到的样例固化为一份完整数据快照，供在线演示页开箱即用。
 * 结构对齐 datasource.LocalDataSource 的 STORE_KEY('zhidian_source_v1') 内容。
 * 时间戳用相对时间生成，保证"本周"报告/榜单有数据。
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.ZD_SEED = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function build(now) {
    now = now || Date.now();
    var DAY = 86400000;
    var ago = function (d) { return now - d * DAY; };

    var profile = {
      display_name: '追风少年',
      name_changed: false,
      system_code: 'ZD-AAAA-01',
      role: 'child',
      grade: '六年级',
      region_country: '中国',
      region_province: '某省',
      region_city: '某市',
      region_district: '某区',
      guardian_consent: true,
      settings: { theme: 'light', skin: 'default' },
      custom_causes: []
    };

    var knowledge = {
      K1: { id: 'K1', name: '一元一次方程', subject: 'MATH', leaf: true },
      K2: { id: 'K2', name: '正方形面积', subject: 'MATH', leaf: true },
      K3: { id: 'K3', name: '字词书写', subject: 'CN', leaf: true },
      K4: { id: 'K4', name: '二次函数最值', subject: 'MATH', leaf: true }
    };

    // 题目：Q1-Q5 来自组卷演示，Q6 为回流解析样例（外部 AI 回答）
    var questions = {
      Q1: { id: 'Q1', kp: 'K1', subject: 'MATH', type: '选择', stem: '解方程 x+1=2，求 x 的值',
        options: ['x=1', 'x=2', 'x=3', 'x=0'], answer: 'x=1', cause: '计算失误',
        keyStep: { kw: ['x=1'] }, source_role: 'child', captured_at: ago(6) },
      Q2: { id: 'Q2', kp: 'K1', subject: 'MATH', type: '选择', stem: '解方程 2x=4，求 x 的值',
        options: ['x=1', 'x=2', 'x=4', 'x=0'], answer: 'x=2', cause: '概念不清',
        keyStep: { kw: ['x=2'] }, source_role: 'child', captured_at: ago(5) },
      Q3: { id: 'Q3', kp: 'K1', subject: 'MATH', type: '解答', stem: '已知 x+1=2，写出求解的关键一步',
        answer: '移项得 x=1', cause: '计算失误',
        keyPoints: [{ k: '移项', kw: ['移项'] }, { k: '得x=1', kw: ['x=1'] }],
        source_role: 'parent', captured_at: ago(4) },
      Q4: { id: 'Q4', kp: 'K2', subject: 'MATH', type: '选择', stem: '正方形边长3，面积是多少',
        options: ['6', '9', '12'], answer: '9', cause: '概念不清',
        keyStep: { kw: ['9'] }, source_role: 'child', captured_at: ago(3) },
      Q5: { id: 'Q5', kp: 'K3', subject: 'CN', type: '选择', stem: '下列字词书写正确的一项',
        options: ['甲', '乙'], answer: '甲', cause: '审题偏差',
        keyStep: { kw: ['甲'] }, source_role: 'child', captured_at: ago(2) },
      Q6: { id: 'Q6', kp: 'K4', subject: 'MATH', type: '解答',
        stem: '已知 f(x)=x²-2x+3，求 f(x) 的最小值及对应的 x',
        answer: '当 x=1 时取最小值 2', cause: '概念不清',
        keyStep: { kw: ['x=1', '2'] },
        annotations: [{ text: 'x²-2x+3', kind: '圈画' }],
        diagnosis: { cue: '', selfTest: '' },
        source_platform: 'deepseek', source_role: 'child', captured_at: ago(1) }
    };

    var events = [
      { e: 'captured', qid: 'Q1', kp: 'K1', cause: '计算失误', source_role: 'child', t: ago(6) },
      { e: 'captured', qid: 'Q2', kp: 'K1', cause: '概念不清', source_role: 'child', t: ago(5) },
      { e: 'captured', qid: 'Q3', kp: 'K1', cause: '计算失误', source_role: 'parent', t: ago(4) },
      { e: 'captured', qid: 'Q4', kp: 'K2', cause: '概念不清', source_role: 'child', t: ago(3) },
      { e: 'captured', qid: 'Q5', kp: 'K3', cause: '审题偏差', source_role: 'child', t: ago(2) },
      { e: 'reflow_done', qid: 'Q6', kp: 'K4', source_platform: 'deepseek', source_role: 'child',
        confirm_latency: 2100, t: ago(1) },
      // K1：连续三次答对（掌握）
      { e: 'practice_done', qid: 'Q1', kp: 'K1', ok: true, t: ago(5) },
      { e: 'practice_done', qid: 'Q2', kp: 'K1', ok: true, t: ago(4) },
      { e: 'practice_done', qid: 'Q3', kp: 'K1', ok: true, t: ago(3) },
      // K2：一次答错打断后再三次达标
      { e: 'practice_done', qid: 'Q4', kp: 'K2', ok: false, t: ago(3) },
      { e: 'practice_done', qid: 'Q4', kp: 'K2', ok: true, t: ago(2) },
      { e: 'practice_done', qid: 'Q4', kp: 'K2', ok: true, t: ago(1) },
      { e: 'practice_done', qid: 'Q4', kp: 'K2', ok: true, t: ago(0.5) },
      // 副本/讲题/技能事件（榜单数据源）
      { e: 'quiz_done', kp: 'K1', ok: true, t: ago(2) },
      { e: 'quiz_done', kp: 'K2', ok: true, t: ago(1) },
      { e: 'quiz_done', kp: 'K3', ok: false, t: ago(1) },
      { e: 'question_shared', qid: 'Q2', t: ago(2) },
      { e: 'explained_ok', qid: 'Q2', payload: { explainer: 'U-B' }, t: ago(1) },
      { e: 'skill_adopted', payload: { skill: 'SK-1', by: 'U-B' }, t: ago(2) },
      { e: 'skill_used', payload: { skill: 'SK-1', ok: true }, t: ago(1) }
    ];
    events.forEach(function (e, i) { e.id = i + 1; if (e.t == null) e.t = now; });

    var friends = {
      'U-B': { remark: '同桌小美', created_at: ago(10) },
      'U-C': { remark: '', created_at: ago(8) }
    };

    var explains = {
      'EX-1': { id: 'EX-1', qid: 'Q2', asker_uid: 'U-A', explainer_uid: 'U-B',
        status: 'confirmed', content: '先两边同时除以 2', confirmed_ok: true,
        created_at: ago(2), updated_at: ago(1) }
    };

    var skills = {
      'SK-1': { id: 'SK-1', owner: 'U-A', name: '几何辅助线讲解', type: '提示词',
        scene: '初中几何', usage: '输入几何题得到分步辅助线提示', effect: '自评 80% 有效',
        recommend: '先给提示不给答案', ref_method: '窗口引用',
        source_declared: true, ref: '参考公开提示词规范', status: 'approved',
        adopt_count: 2, useful_count: 1, call_count: 3, effect_count: 1, created_at: ago(7) }
    };

    // 榜单快照：五维 × 三名用户，供 rank.html 直接呈现（seedRanks 检测非空会跳过自身种子）
    var ranks = {};
    var users = [
      { uid: 'U-A', nickname: '追风少年', system_code: 'ZD-AAAA-01' },
      { uid: 'U-B', nickname: '风一样的你', system_code: 'ZD-BBBB-02' },
      { uid: 'U-C', nickname: '夜航星', system_code: 'ZD-CCCC-03' }
    ];
    var scores = {
      power: [18, 12, 9], equip: [24, 15, 7], partner: [10, 6, 3],
      guild: [14, 11, 4], dungeon: [8, 5, 2]
    };
    var tierFor = function (s) {
      if (s >= 160) return '王者'; if (s >= 100) return '钻石'; if (s >= 60) return '铂金';
      if (s >= 30) return '黄金'; if (s >= 10) return '白银'; return '青铜';
    };
    Object.keys(scores).forEach(function (dim) {
      users.forEach(function (u, i) {
        var s = scores[dim][i];
        var key = [u.uid, '2026-W49', dim, 'district'].join('|');
        ranks[key] = { uid: u.uid, season: '2026-W49', period: 'week', dimension: dim,
          score: s, quantity: s, quality: 1, tags: ['本周 ' + dim], tier: tierFor(s),
          region_level: 'district', region: { city: '某市', district: '某区' }, grade: '六年级',
          nickname: u.nickname, system_code: u.system_code, reward: {}, settled_at: ago(1) };
      });
    });

    var likes = {
      'power|2026-W49|U-B': { count: 2, by: { 'U-A': true, 'U-C': true } },
      'guild|2026-W49|U-B': { count: 1, by: { 'U-A': true } }
    };

    return {
      profile: profile, questions: questions, events: events, media: {}, knowledge: knowledge,
      friends: friends, explains: explains, ranks: ranks, skills: skills, likes: likes,
      nextEventId: events.length + 1
    };
  }

  return { build: build, KEY: 'zhidian_source_v1' };
});
