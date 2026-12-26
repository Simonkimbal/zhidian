/* 知点 · AI 技能柜（第五阶段，伙伴/宠物维度）
 * 把用好用的 AI 工具/提示词/自蒸馏 skill 沉淀为可展示、可推荐、可引用的卡片。
 * 三级计分：提交基础分（低）→ 被采纳并反馈有用（主）→ 引用后独立做对（最高）。
 * 闸门：未标注来源不入库、营销广告不入库、重复/高度相似去重、失效标记待更新。
 * 依据：07-ranking-design.md AI 技能库、13-prd.md 第 7 节。
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.ZD_SKILLS = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var TYPES = ['外部AI工具', '提示词', '自蒸馏skill', '答题工具'];
  var STATUSES = ['pending', 'approved', 'rejected', 'offline'];
  // 营销/广告/诱导性内容黑名单：命中即拒（保守过滤）
  var AD_PATTERN = /加群|扫码|公众号|代写|刷分|刷单|优惠|促销|点击领取|关注我|私信|返现|兼职|引流|购买链接/;

  // 计分权重：基础 < 采纳 < 效果（引用后独立做对）
  var W = { base: 1, adopt: 3, effect: 5 };

  function normalizeText(s) { return String(s || '').trim().toLowerCase(); }

  // _title + _scene 归一化后完全相等视为重复；用 Jaccard 粗判高度相似
  function similarity(a, b) {
    var ta = normalizeText(a).split(/\s+/).filter(Boolean);
    var tb = normalizeText(b).split(/\s+/).filter(Boolean);
    var setA = {}, setB = {}, i;
    for (i = 0; i < ta.length; i++) setA[ta[i]] = true;
    for (i = 0; i < tb.length; i++) setB[tb[i]] = true;
    var inter = 0, union = {};
    for (i = 0; i < ta.length; i++) union[ta[i]] = true;
    for (i = 0; i < tb.length; i++) union[tb[i]] = true;
    Object.keys(setA).forEach(function (k) { if (setB[k]) inter++; });
    return Object.keys(union).length ? inter / Object.keys(union).length : 0;
  }

  /* 审核：返回 { ok, reason, card }。
   * 规则：字段完整、类型合法、来源已标注、无营销词；自蒸馏 skill 必须声明来源与依赖。 */
  function review(card) {
    card = card || {};
    if (!card.name || !normalizeText(card.name)) return { ok: false, reason: 'NO_NAME' };
    if (card.type && TYPES.indexOf(card.type) < 0) return { ok: false, reason: 'BAD_TYPE' };
    if (!card.scene || !normalizeText(card.scene)) return { ok: false, reason: 'NO_SCENE' };
    if (!card.usage || !normalizeText(card.usage)) return { ok: false, reason: 'NO_USAGE' };
    if (AD_PATTERN.test(card.recommend || '') || AD_PATTERN.test(card.usage || '')) {
      return { ok: false, reason: 'AD_CONTENT' };
    }
    var isSelf = card.type === '自蒸馏skill';
    if (!card.source_declared) return { ok: false, reason: 'NO_SOURCE' };
    if (isSelf && !card.ref) return { ok: false, reason: 'NO_DEPENDENCY' }; // 需标注基于哪个模型/工具
    return { ok: true, reason: 'APPROVED', card: card };
  }

  // 三级计分（纯函数）：adopted 需来自他人且反馈有用；effect 需引用后独立做对
  function skillScore(card) {
    card = card || {};
    var adopted = card.adopt_count || 0;
    var useful = card.useful_count || 0;
    var effect = card.effect_count || 0;
    var base = card.status === 'approved' ? W.base : 0;
    var adoptPts = Math.min(useful, adopted) * W.adopt;
    var effectPts = effect * W.effect;
    return {
      base: base, adopt: adoptPts, effect: effectPts,
      score: base + adoptPts + effectPts,
      usefulRate: adopted > 0 ? Math.round(Math.min(useful, adopted) / adopted * 100) : 0
    };
  }

  function createSkills(source, opts) {
    if (!source || typeof source.putSkill !== 'function') throw new Error('SOURCE_REQUIRED');
    opts = opts || {};
    var SIM_THRESHOLD = opts.simThreshold != null ? opts.simThreshold : 0.8;

    return {
      /* 提交技能卡：先审核 + 去重，通过后落库 status=approved。
       * owner 为卡主人 uid；同一主人相似卡不重复收录。 */
      submit: async function (owner, card) {
        var rv = review(card);
        if (!rv.ok) return { ok: false, reason: rv.reason };
        var all = await source.getSkills();
        var mine = Object.keys(all).map(function (id) { return all[id]; })
          .filter(function (c) { return c.owner === owner && c.status !== 'offline'; });
        for (var i = 0; i < mine.length; i++) {
          if (similarity(card.name + ' ' + card.scene, mine[i].name + ' ' + mine[i].scene) >= SIM_THRESHOLD) {
            return { ok: false, reason: 'DUPLICATE', similarTo: mine[i].id };
          }
        }
        var id = card.id || ('SK-' + String(Date.now()) + '-' + Math.floor(Math.random() * 1000));
        var saved = await source.putSkill(Object.assign({}, card, {
          id: id,
          owner: owner,
          status: 'approved',
          adopt_count: 0,
          useful_count: 0,
          call_count: 0,
          effect_count: 0,
          created_at: Date.now()
        }));
        return { ok: true, card: saved };
      },

      /* 采纳：记录一条采纳反馈。owner≠adopter（不能自采纳），feedback 决定是否"有用"。 */
      adopt: async function (skillId, adopter, feedback) {
        var all = await source.getSkills();
        var c = all[skillId];
        if (!c) return { ok: false, reason: 'NOT_FOUND' };
        if (c.status !== 'approved') return { ok: false, reason: 'NOT_APPROVED' };
        if (c.owner === adopter) return { ok: false, reason: 'SELF_ADOPT' };
        c.adopt_count = (c.adopt_count || 0) + 1;
        if (feedback === 'useful') c.useful_count = (c.useful_count || 0) + 1;
        await source.putSkill(c);
        return { ok: true, card: c };
      },

      /* 引用/调用计数：单纯调用不计分，只更新 call_count 供展示。
       * 真正的效果分走 recordEffect（引用后独立做对）。 */
      call: async function (skillId) {
        var all = await source.getSkills();
        var c = all[skillId];
        if (!c) return { ok: false, reason: 'NOT_FOUND' };
        c.call_count = (c.call_count || 0) + 1;
        await source.putSkill(c);
        return { ok: true, card: c };
      },

      /* 效果绑定：引用该技能后独立重做答对才记一次 effect_count（最高权重）。
       * redoOk 由 redo.gradeKeyStep 确定性判分得出，非自报。 */
      recordEffect: async function (skillId, redoOk) {
        if (!redoOk) return { ok: false, reason: 'REDO_NOT_OK' };
        var all = await source.getSkills();
        var c = all[skillId];
        if (!c) return { ok: false, reason: 'NOT_FOUND' };
        c.effect_count = (c.effect_count || 0) + 1;
        await source.putSkill(c);
        return { ok: true, card: c };
      },

      /* 失效标记：外部工具失效 → offline，不计入活跃分但仍展示"待更新"。 */
      markOffline: async function (skillId) {
        var all = await source.getSkills();
        var c = all[skillId];
        if (!c) return { ok: false, reason: 'NOT_FOUND' };
        c.status = 'offline';
        await source.putSkill(c);
        return { ok: true, card: c };
      },

      /* 个人主页技能柜：按类型分组、可按场景检索，附计分与好评率。 */
      cabinet: async function (owner, filter) {
        filter = filter || {};
        var all = await source.getSkills();
        var list = Object.keys(all).map(function (id) { return all[id]; })
          .filter(function (c) { return c.owner === owner; })
          .filter(function (c) {
            if (filter.type && c.type !== filter.type) return false;
            if (filter.scene && String(c.scene).indexOf(filter.scene) < 0) return false;
            if (filter.includeOffline === false && c.status === 'offline') return false;
            return true;
          })
          .map(function (c) { return Object.assign({}, c, { computed: skillScore(c) }); });
        var groups = {};
        list.forEach(function (c) { (groups[c.type] = groups[c.type] || []).push(c); });
        var total = list.reduce(function (s, c) { return s + c.computed.score; }, 0);
        return { list: list, groups: groups, total: total, count: list.length };
      },

      /* 输出给 rank 的 partner 维度 facts（只含他人行为与独立做对，剔除自报） */
      partnerFacts: async function (owner) {
        var cab = await this.cabinet(owner, { includeOffline: false });
        var adopted = 0, useful = 0, effect = 0;
        cab.list.forEach(function (c) {
          adopted += c.adopt_count || 0;
          useful += c.useful_count || 0;
          effect += c.effect_count || 0;
        });
        return { skillsAdopted: adopted, skillsUseful: useful, redoAfterUse: effect, selfPromote: 0 };
      }
    };
  }

  return {
    TYPES: TYPES,
    STATUSES: STATUSES,
    W: W,
    review: review,
    similarity: similarity,
    skillScore: skillScore,
    createSkills: createSkills
  };
});
