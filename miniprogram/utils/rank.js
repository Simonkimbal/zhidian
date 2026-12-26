/* 知点 · 匿名多维榜单（第五阶段）
 * 五条独立赛道：战力/装备/伙伴/公会/副本，不设唯一总榜。
 * 计分 = 有效行为量 × 质量系数：去重、需他人确认、绑定后续独立表现。
 * 点赞只进声望，绝不改学习分；公开榜只认昵称+代号，绝不读好友备注。
 * 数据源复用 derived.rankSources / explain.guildScore，本模块只做结算与呈现。
 * 依据：07-ranking-design.md、13-prd.md 第 6 节。
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.ZD_RANK = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // 五条赛道定义（游戏化隐喻，与 ranking-design 对齐）
  var DIMENSIONS = [
    { key: 'power',   name: '战力', game: '战力·净掌握',   desc: '纸质卷重做并连续三次达标' },
    { key: 'equip',   name: '装备', game: '装备·题本建设', desc: '有效录入错题与学科覆盖' },
    { key: 'partner', name: '伙伴', game: '伙伴·AI技能库', desc: '技能被采纳并在引用后独立做对' },
    { key: 'guild',   name: '公会', game: '公会·讲题贡献', desc: '发起提问与讲清' },
    { key: 'dungeon', name: '副本', game: '副本·专项挑战', desc: '限时挑战完成度与正确率' }
  ];
  var DIM_KEYS = DIMENSIONS.map(function (d) { return d.key; });
  var REGION_LEVELS = ['district', 'city', 'province', 'national'];

  // 段位阈值（升序）。掉段保护：只掉一级且分数在阈值下方保护带内则保留原段位。
  var TIERS = [
    { name: '青铜', min: 0 },
    { name: '白银', min: 10 },
    { name: '黄金', min: 30 },
    { name: '铂金', min: 60 },
    { name: '钻石', min: 100 },
    { name: '王者', min: 160 }
  ];
  var DEMOTE_GUARD = 8; // 保护带：距下一档阈值 8 分内不掉段

  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  function round1(v) { return Math.round(v * 10) / 10; }

  // 段位判定 + 掉段保护
  function tierOf(score, prevTier) {
    var idx = 0, i;
    for (i = 0; i < TIERS.length; i++) if (score >= TIERS[i].min) idx = i;
    if (prevTier) {
      var prevIdx = -1;
      for (i = 0; i < TIERS.length; i++) if (TIERS[i].name === prevTier) prevIdx = i;
      // 只掉一级 且 分数处于新档阈值下方保护带内 → 保留原段位
      if (prevIdx > idx && prevIdx === idx + 1 && score >= TIERS[prevIdx].min - DEMOTE_GUARD) {
        idx = prevIdx;
        return { name: TIERS[idx].name, index: idx, protected: true, rawIndex: idx - 1 };
      }
    }
    return { name: TIERS[idx].name, index: idx, protected: false };
  }

  /* 单维计分（纯函数，确定性强，便于测试）。
   * facts 字段（均由上游提供去重后的事实，本函数不信任任何自报/点赞字段）：
   *   power:   { mastered, retired, accuracyGain(0~1), easy, mid, hard }
   *   equip:   { questions, subjects, fullTagged }
   *   partner: { skillsAdopted, skillsUseful, redoAfterUse, selfPromote }
   *   guild:   { asked, confirmed, likes }
   *   dungeon: { completed, cleared, correct, total, difficulty }
   * 返回 { quantity, quality, score, tags }。
   */
  function scoreOf(dim, facts) {
    facts = facts || {};
    if (DIM_KEYS.indexOf(dim) < 0) throw new Error('UNKNOWN_DIMENSION:' + dim);
    var quantity = 0, quality = 1, tags = [];

    if (dim === 'power') {
      var easy = facts.easy || 0, mid = facts.mid || 0, hard = facts.hard || 0;
      var weighted = (easy + mid + hard) > 0
        ? easy * 0.5 + mid * 1.0 + hard * 1.5
        : (facts.mastered || 0);
      quantity = Math.max(0, weighted - (facts.retired || 0));
      quality = 0.5 + clamp(facts.accuracyGain || 0, 0, 1);
      tags = ['净掌握 ' + (facts.mastered || 0),
        '提升 ' + Math.round((facts.accuracyGain || 0) * 100) + '%',
        '回退 ' + (facts.retired || 0)];
    } else if (dim === 'equip') {
      var q = facts.questions || 0;
      quantity = q + (facts.subjects || 0);
      var tagRate = q > 0 ? clamp(facts.fullTagged || 0, 0, q) / q : 0;
      quality = 0.5 + tagRate * 0.5; // 无标签打 5 折
      tags = ['录入 ' + q, '学科 ' + (facts.subjects || 0),
        '错因完整 ' + Math.round(tagRate * 100) + '%'];
    } else if (dim === 'partner') {
      // 自报/自我推荐不计分；调用不计分，只算"引用后独立做对"
      var adopted = facts.skillsAdopted || 0;
      var useful = facts.skillsUseful || 0;
      quantity = adopted + (facts.redoAfterUse || 0);
      var usefulRate = adopted > 0 ? clamp(useful, 0, adopted) / adopted : 0;
      quality = 0.5 + usefulRate * 0.5;
      tags = ['被采纳 ' + adopted, '有用 ' + useful,
        '引用后做对 ' + (facts.redoAfterUse || 0)];
    } else if (dim === 'guild') {
      // 点赞只进声望：facts.likes 完全不参与 quantity/quality
      var asked = facts.asked || 0, confirmed = facts.confirmed || 0;
      quantity = asked + confirmed;
      var rate = asked > 0 ? clamp(confirmed, 0, asked) / asked : 0;
      quality = 0.5 + rate * 0.5;
      tags = ['提问 ' + asked, '讲清 ' + confirmed,
        '讲清率 ' + Math.round(rate * 100) + '%'];
    } else if (dim === 'dungeon') {
      var total = facts.total || 0;
      quantity = (facts.completed || 0) * (facts.difficulty || 1) + (facts.cleared || 0);
      var acc = total > 0 ? clamp(facts.correct || 0, 0, total) / total : 0;
      quality = 0.5 + acc * 0.5;
      tags = ['完成 ' + (facts.completed || 0), '通关 ' + (facts.cleared || 0),
        '正确率 ' + Math.round(acc * 100) + '%'];
    }

    return {
      dimension: dim,
      quantity: round1(quantity),
      quality: round1(quality),
      score: round1(Math.max(0, quantity * quality)),
      tags: tags
    };
  }

  // 周期标识：周榜 Wxxxx-Www，赛季按季度 Sxxxx-Qn
  function isoWeek(d) {
    var t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    var day = t.getUTCDay() || 7;
    t.setUTCDate(t.getUTCDate() + 4 - day);
    var yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
    var week = Math.ceil((((t - yearStart) / 86400000) + 1) / 7);
    return t.getUTCFullYear() + '-W' + String(week).padStart(2, '0');
  }
  function periodId(now, period) {
    var d = now instanceof Date ? now : new Date(now || Date.now());
    if (period === 'season') {
      return 'S' + d.getFullYear() + '-Q' + (Math.floor(d.getMonth() / 3) + 1);
    }
    return isoWeek(d); // 默认周榜
  }

  // 可见区域层级：关榜返回空；隐藏精确区域则从 city 起
  function visibleLevels(settings) {
    settings = settings || {};
    if (settings.disableRegionRank) return [];
    var levels = REGION_LEVELS.slice();
    if (settings.hideExactRegion) levels = levels.filter(function (l) { return l !== 'district'; });
    return levels;
  }

  function createRank(source, opts) {
    if (!source || typeof source.putRank !== 'function') throw new Error('SOURCE_REQUIRED');
    opts = opts || {};

    return {
      /* 结算单个用户某维度某区域的分数，写入 ranks 快照。
       * req: { uid, dimension, facts, period, season, regionLevel, grade,
       *        region:{country,province,city,district}, prevTier, now } */
      settle: async function (req) {
        var dim = req.dimension;
        var result = scoreOf(dim, req.facts);
        var tier = tierOf(result.score, req.prevTier);
        var season = req.season || periodId(req.now, req.period);
        var row = {
          uid: req.uid || 'me',
          season: season,
          period: req.period || 'week',
          dimension: dim,
          score: result.score,
          quantity: result.quantity,
          quality: result.quality,
          tags: result.tags,
          tier: tier.name,
          tierProtected: tier.protected,
          region_level: req.regionLevel || 'district',
          region: req.region || {},
          grade: req.grade || null,
          reward: req.reward || {},
          settled_at: req.now || Date.now()
        };
        await source.putRank(row);
        return row;
      },

      /* 结算五维：从 facts 映射 { power:{...}, equip:{...}, ... } */
      settleAll: async function (req) {
        var out = {};
        var facts = req.facts || {};
        for (var i = 0; i < DIM_KEYS.length; i++) {
          var dim = DIM_KEYS[i];
          if (!facts[dim]) continue; // 该维无数据不结算，不产生 0 分污染榜
          var one = Object.assign({}, req, { dimension: dim, facts: facts[dim] });
          out[dim] = await this.settle(one);
        }
        return out;
      },

      /* 构建榜单。rows 为已结算快照数组（本地演示注入；云上来自服务端公开视图）。
       * 公开榜默认只用 nickname + system_code；只有显式传 displayNames 才可能用备注。
       * opts2: { dimension, season, regionLevel, grade, topN, me:{uid},
       *          displayNames(rows, context)->[], context:'public'|'familiar', likes } */
      leaderboard: function (rows, o) {
        o = o || {};
        var dim = o.dimension || 'power';
        var season = o.season;
        var level = o.regionLevel || 'district';
        var filtered = (rows || []).filter(function (r) {
          if (r.dimension !== dim) return false;
          if (season && r.season !== season) return false;
          if (r.region_level !== level) return false;
          if (o.grade && r.grade && r.grade !== o.grade) return false;
          return true;
        }).sort(function (a, b) {
          return (b.score || 0) - (a.score || 0) || String(a.uid).localeCompare(String(b.uid));
        });

        var context = o.context === 'familiar' ? 'familiar' : 'public';
        var display = o.displayNames
          ? o.displayNames(filtered, context)
          : filtered.map(function (r) {
              return { uid: r.uid, name: r.nickname || '匿名玩家', systemCode: r.system_code || null,
                nickname: r.nickname || '匿名玩家', viaRemark: false };
            });
        var likes = o.likes || {};
        var topN = o.topN || 10;

        var nameByUid = {};
        display.forEach(function (d) { nameByUid[d.uid] = d; });

        function decorate(r, rank) {
          var dn = nameByUid[r.uid] || { name: r.nickname || '匿名玩家', systemCode: r.system_code || null, viaRemark: false };
          var likeKey = dim + '|' + (r.season || '') + '|' + r.uid;
          return {
            rank: rank,
            uid: r.uid,
            name: dn.name,
            nickname: dn.nickname || dn.name,
            systemCode: dn.systemCode || dn.system_code || null,
            viaRemark: !!dn.viaRemark, // 公开榜恒为 false
            context: context,
            score: r.score,
            tier: r.tier || tierOf(r.score || 0).name,
            tags: r.tags || [],
            reputation: (likes[likeKey] && likes[likeKey].count) || 0,
            reward: r.reward || {},
            top3: rank <= 3
          };
        }

        var list = filtered.slice(0, topN).map(function (r, i) { return decorate(r, i + 1); });
        var me = null;
        if (o.me && o.me.uid) {
          var pos = -1;
          filtered.forEach(function (r, i) { if (r.uid === o.me.uid) pos = i; });
          if (pos >= 0) me = decorate(filtered[pos], pos + 1);
        }
        return {
          dimension: dim, regionLevel: level, season: season || null, context: context,
          total: filtered.length, list: list, me: me
        };
      },

      /* 点赞：只写声望（likes），不改 ranks.score。一人对一目标只算一次。 */
      like: async function (dim, season, targetUid, likerUid) {
        var key = dim + '|' + (season || '') + '|' + targetUid;
        var res = await source.addLike(key, likerUid);
        return { ok: true, added: res.added, reputation: res.row.count, key: key };
      }
    };
  }

  return {
    DIMENSIONS: DIMENSIONS,
    DIM_KEYS: DIM_KEYS,
    REGION_LEVELS: REGION_LEVELS,
    TIERS: TIERS,
    scoreOf: scoreOf,
    tierOf: tierOf,
    periodId: periodId,
    visibleLevels: visibleLevels,
    createRank: createRank
  };
});
