/* 知点 · 身份与好友备注（第四阶段，微信式双层身份）
 * 公开榜：匿名昵称 + 系统代号（不关联学校/真名，不展示备注）
 * 熟人圈：以"我给对方设置的备注"为主，未设置则回退到对方昵称
 * 备注仅自己可见、可随时改；昵称限改一次；系统代号不可改。
 * 前置资产：前期 phase2-rls 思路 + 07-ranking-design 身份体系；schema 的 zd_profile/zd_friends。
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.ZD_IDENTITY = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* 昵称合规：禁止真名/学校/班级等可识别信息。这里做保守的规则过滤，
   * 不做强制审查（备注属私人标注，只做违规内容过滤）。 */
  var BANNED = /学校|中学|小学|班级|年级|[一二三四五六七八九十]\(?(班|年级)|班主任|老师|校长|真名|实名/;
  function checkNickname(name) {
    var s = String(name || '').trim();
    if (!s) return { ok: false, reason: 'EMPTY' };
    if (s.length > 16) return { ok: false, reason: 'TOO_LONG' };
    if (BANNED.test(s)) return { ok: false, reason: 'IDENTIFIABLE' };
    return { ok: true, value: s };
  }

  /* 生成系统代号：不关联真名/学校，形如 ZD-7F3K-92 */
  function genSystemCode(rnd) {
    rnd = rnd || Math.random;
    var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    var a = '', i;
    for (i = 0; i < 4; i++) a += chars.charAt(Math.floor(rnd() * chars.length));
    var b = String(Math.floor(rnd() * 100)).padStart(2, '0');
    return 'ZD-' + a + '-' + b;
  }

  function createIdentity(source, opts) {
    if (!source || typeof source.getProfile !== 'function') throw new Error('SOURCE_REQUIRED');
    opts = opts || {};

    return {
      /* 首次注册：设昵称 + 分配系统代号。已有资料则不覆盖。 */
      register: async function (nickname, meta) {
        meta = meta || {};
        var profile = await source.getProfile();
        if (profile && profile.display_name) return { ok: false, reason: 'ALREADY_REGISTERED', profile: profile };
        var chk = checkNickname(nickname);
        if (!chk.ok) return { ok: false, reason: chk.reason };
        var patch = {
          display_name: chk.value,
          system_code: meta.systemCode || genSystemCode(opts.rnd),
          code_changed: false,
          role: meta.role || 'child',
          region_district: meta.regionDistrict || null,
          grade: meta.grade || null,
          guardian_consent: !!meta.guardianConsent
        };
        var saved = await source.upsertProfile(patch);
        return { ok: true, profile: saved };
      },

      /* 改昵称：限改一次（防身份 churn 刷榜）。代号不可改。 */
      rename: async function (newName, meta) {
        var profile = await source.getProfile();
        if (!profile || !profile.display_name) return { ok: false, reason: 'NOT_REGISTERED' };
        if (profile.name_changed) return { ok: false, reason: 'RENAME_LOCKED' };
        var chk = checkNickname(newName);
        if (!chk.ok) return { ok: false, reason: chk.reason };
        var saved = await source.upsertProfile({ display_name: chk.value, name_changed: true });
        return { ok: true, profile: saved };
      },

      /* 添加好友：写一条"我给对方的备注"。备注可空，后续再设。 */
      addFriend: async function (friendUid, remark) {
        if (!friendUid) return { ok: false, reason: 'UID_REQUIRED' };
        var row = await source.putFriend(friendUid, { remark: remark || '' });
        return { ok: true, friend: row };
      },

      /* 设置/修改备注：随时可改，仅自己可见。不校验真名（私人标注）。 */
      setRemark: async function (friendUid, remark) {
        if (!friendUid) return { ok: false, reason: 'UID_REQUIRED' };
        var row = await source.putFriend(friendUid, { remark: String(remark || '') });
        return { ok: true, friend: row };
      },

      removeFriend: async function (friendUid) {
        await source.removeFriend(friendUid);
        return { ok: true };
      },

      /* 展示名：公开榜只认昵称+代号，绝不传备注；熟人榜用备注优先。 */
      displayName: async function (target, context) {
        // target: { uid, display_name, system_code }；context: 'public' | 'familiar'
        context = context || 'public';
        var base = {
          uid: target && target.uid || null,
          nickname: (target && target.display_name) || '匿名玩家',
          systemCode: (target && target.system_code) || null
        };
        if (context === 'public') {
          // 公开榜：不查备注，避免熟人反推
          return Object.assign(base, { name: base.nickname, viaRemark: false, context: 'public' });
        }
        // 熟人圈：我给对方的备注优先，未设则回退昵称
        var friends = await source.getFriends();
        var remark = friends[base.uid] && friends[base.uid].remark;
        return Object.assign(base, {
          name: remark || base.nickname,
          viaRemark: !!remark,
          context: 'familiar'
        });
      },

      /* 熟人榜批量展示名：一次拉全部备注，避免逐个查 */
      displayNames: async function (targets, context) {
        context = context || 'public';
        var friends = context === 'familiar' ? await source.getFriends() : {};
        return targets.map(function (t) {
          var uid = t && t.uid || null;
          var nickname = (t && t.display_name) || '匿名玩家';
          var remark = friends[uid] && friends[uid].remark;
          return {
            uid: uid,
            name: context === 'familiar' && remark ? remark : nickname,
            nickname: nickname,
            systemCode: (t && t.system_code) || null,
            viaRemark: context === 'familiar' && !!remark,
            context: context
          };
        });
      },

      /* 隐私开关：隐藏精确区域 / 关闭区域榜（Q14 备用手段） */
      setPrivacy: async function (patch) {
        var allowed = {};
        ['hideExactRegion', 'disableRegionRank'].forEach(function (k) {
          if (patch && patch[k] !== undefined) allowed[k] = !!patch[k];
        });
        var settings = (await source.getProfile()) || {};
        var merged = Object.assign({}, settings.settings || {}, allowed);
        await source.upsertProfile({ settings: merged });
        return merged;
      }
    };
  }

  return {
    createIdentity: createIdentity,
    checkNickname: checkNickname,
    genSystemCode: genSystemCode
  };
});
