/* 知点 · 复用模块适配层
 * 之前沉淀的 skills.js / rank.js 依赖 datasource 风格接口（async getSkills/putSkill、getRanks/putRank、addLike）。
 * 原产品用 core.js 的 ZD.state（题目/事件），二者Store不同。本模块提供一个轻量 source，
 * 把这些新数据（技能卡、榜单快照、点赞）存到独立的 localStorage key，不侵入 core.js 的 state。
 * quiz/printpaper 是纯函数，直接用 ZD.state，无需适配。
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.ZD_BRIDGE = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  var KEY = 'zhidian_ext_v1';

  function ls() {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('__zd_p__', '1'); localStorage.removeItem('__zd_p__');
        return localStorage;
      }
    } catch (e) {}
    var m = {};
    return { getItem: function (k) { return k in m ? m[k] : null; },
      setItem: function (k, v) { m[k] = String(v); }, removeItem: function (k) { delete m[k]; } };
  }
  var storage = ls();

  function blank() { return { skills: {}, ranks: {}, likes: {} }; }
  function read() {
    var raw = storage.getItem(KEY);
    if (!raw) { var b = blank(); storage.setItem(KEY, JSON.stringify(b)); return b; }
    try { return Object.assign(blank(), JSON.parse(raw)); } catch (e) { var b2 = blank(); storage.setItem(KEY, JSON.stringify(b2)); return b2; }
  }
  function write(d) { storage.setItem(KEY, JSON.stringify(d)); }
  function reset() { storage.removeItem(KEY); return read(); }

  // skills.js 需要的接口
  function getSkills() { return Promise.resolve(read().skills); }
  function putSkill(s) {
    var d = read(); d.skills[s.id] = Object.assign({ created_at: Date.now() }, d.skills[s.id] || {}, s);
    write(d); return Promise.resolve(d.skills[s.id]);
  }
  function deleteSkill(id) { var d = read(); delete d.skills[id]; write(d); return Promise.resolve(true); }

  // rank.js 需要的接口
  function getRanks() { return Promise.resolve(read().ranks); }
  function putRank(row) {
    var d = read();
    var key = [row.uid || 'me', row.season, row.dimension, row.region_level || 'district'].join('|');
    d.ranks[key] = Object.assign({ settled_at: Date.now() }, d.ranks[key] || {}, row);
    write(d); return Promise.resolve(d.ranks[key]);
  }
  function getLikes() { return Promise.resolve(read().likes); }
  function addLike(key, likerUid) {
    var d = read();
    var row = d.likes[key] || { count: 0, by: {} };
    if (row.by[likerUid]) return Promise.resolve({ added: false, row: row });
    row.by[likerUid] = true; row.count = Object.keys(row.by).length; d.likes[key] = row;
    write(d); return Promise.resolve({ added: true, row: row });
  }

  // 演示种子：给榜单灌入五维快照（用当前用户 + 演示好友）
  function seedRanksOnce() {
    var d = read();
    if (Object.keys(d.ranks).length) return false;
    var users = [
      { uid: 'U-A', nickname: '追风少年', code: 'ZD-AAAA-01' },
      { uid: 'U-B', nickname: '同桌小美', code: 'ZD-BBBB-02' },
      { uid: 'U-C', nickname: '夜航星', code: 'ZD-CCCC-03' },
      { uid: 'U-D', nickname: '刷题机器', code: 'ZD-DDDD-04' }
    ];
    var dims = ['power', 'equip', 'partner', 'guild', 'dungeon'];
    var vals = { power: [18, 12, 9, 5], equip: [24, 15, 7, 3], partner: [10, 6, 3, 1],
      guild: [14, 11, 4, 2], dungeon: [8, 5, 2, 1] };
    function tier(s) { return s >= 160 ? '王者' : s >= 100 ? '钻石' : s >= 60 ? '铂金' : s >= 30 ? '黄金' : s >= 10 ? '白银' : '青铜'; }
    dims.forEach(function (dim) {
      users.forEach(function (u, i) {
        var s = vals[dim][i];
        d.ranks[[u.uid, '2026-W49', dim, 'district'].join('|')] = {
          uid: u.uid, season: '2026-W49', period: 'week', dimension: dim, score: s,
          tags: [], tier: tier(s), region_level: 'district', grade: '高一下',
          nickname: u.nickname, system_code: u.code, reward: {}, settled_at: Date.now()
        };
      });
    });
    write(d); return true;
  }

  return {
    KEY: KEY, read: read, write: write, reset: reset, seedRanksOnce: seedRanksOnce,
    getSkills: getSkills, putSkill: putSkill, deleteSkill: deleteSkill,
    getRanks: getRanks, putRank: putRank, getLikes: getLikes, addLike: addLike
  };
});
