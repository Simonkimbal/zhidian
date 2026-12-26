/* 知点 · 数据源适配层 v1
 * 目标：业务层只依赖统一接口，本地实现与云实现可互换。
 * 云服务取消激活期间用 LocalDataSource（localStorage）；
 * 将来开通后改为 CloudDataSource（WorkBuddy SDK），业务代码零改动。
 *
 * 统一接口（都是 async，便于本地与云同构）：
 *   init()                       初始化
 *   getProfile() / upsertProfile(patch)
 *   getQuestions() / putQuestion(q) / deleteQuestion(qid)
 *   appendEvent(ev)              只追加，不改写（云层 t/owner_id 由服务端给）
 *   getEvents(afterId)           增量拉取，供派生层换源
 *   getMedia() / putMedia(k,obj) / deleteMedia(k)
 *   getKnowledge() / putKnowledge(node)
 *   getFriends() / putFriend(uid,patch) / removeFriend(uid)
 *   getExplains() / putExplain(ex)
 *   getRanks() / putRank(row)          榜单结算快照（第五阶段）
 *   getSkills() / putSkill(s) / deleteSkill(id)   技能柜（第五阶段）
 *   getLikes() / addLike(target,liker)            点赞声望（第五阶段）
 *   exportAll() / importAll(data)
 */

(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.ZD_SOURCE = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var STORE_KEY = 'zhidian_source_v1';

  // ---------- 事件字段规范：新版本补齐的字段 ----------
  // 前期 {t,e,...payload}；新版本 t 用服务端时间，补 uid/sourcePlatform/sourceRole/confirmLatency
  function normalizeEvent(ev, meta) {
    meta = meta || {};
    var out = {};
    for (var k in ev) out[k] = ev[k];
    // t：本地实现用传入时间或 Date.now()；云实现会忽略并以服务端 now() 覆盖
    if (out.t == null) out.t = meta.serverTime || Date.now();
    if (meta.uid != null && out.uid == null) out.uid = meta.uid;
    if (meta.sourcePlatform != null && out.source_platform == null) out.source_platform = meta.sourcePlatform;
    if (meta.sourceRole != null && out.source_role == null) out.source_role = meta.sourceRole;
    if (meta.confirmLatency != null && out.confirm_latency == null) out.confirm_latency = meta.confirmLatency;
    return out;
  }

  // ---------- 本地实现 ----------
  function LocalDataSource(storage) {
    this.storage = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    this.mem = {}; // 无 localStorage 环境（Node 测试）的内存兜底
    this.data = null;
  }

  LocalDataSource.prototype._read = function () {
    if (this.data) return this.data;
    var raw = null;
    try { raw = this.storage ? this.storage.getItem(STORE_KEY) : this.mem[STORE_KEY]; } catch (e) {}
    this.data = raw ? JSON.parse(raw) : this._blank();
    return this.data;
  };

  LocalDataSource.prototype._blank = function () {
    return {
      profile: null,
      questions: {},
      events: [],
      media: {},
      knowledge: {},
      friends: {},   // 我给好友的备注：friend_uid -> { remark, created_at }
      explains: {},  // 讲题会话：id -> { qid, asker_uid, explainer_uid, status, content, ... }
      ranks: {},     // 榜单结算：key(uid|season|dimension|region_level) -> row
      skills: {},    // 技能柜：id -> 技能卡
      likes: {},     // 点赞声望：dimension|season|targetUid -> { count, by: {likerUid:true} }
      nextEventId: 1
    };
  };

  LocalDataSource.prototype._write = function () {
    var s = JSON.stringify(this.data);
    try {
      if (this.storage) this.storage.setItem(STORE_KEY, s);
      else this.mem[STORE_KEY] = s;
      return true;
    } catch (e) {
      // 配额不足：本地实现必须显式报失败，不能静默丢数据
      return false;
    }
  };

  LocalDataSource.prototype.init = async function () { this._read(); return this; };

  LocalDataSource.prototype.getProfile = async function () { return this._read().profile; };
  LocalDataSource.prototype.upsertProfile = async function (patch) {
    var d = this._read();
    d.profile = Object.assign({}, d.profile || {}, patch);
    if (!this._write()) throw new Error('STORAGE_FULL');
    return d.profile;
  };

  LocalDataSource.prototype.getQuestions = async function () { return this._read().questions; };
  LocalDataSource.prototype.putQuestion = async function (q) {
    var d = this._read();
    if (!q || !q.id) throw new Error('QUESTION_ID_REQUIRED');
    d.questions[q.id] = q;
    if (!this._write()) throw new Error('STORAGE_FULL');
    return q;
  };
  LocalDataSource.prototype.deleteQuestion = async function (qid) {
    var d = this._read();
    delete d.questions[qid];
    if (!this._write()) throw new Error('STORAGE_FULL');
    return true;
  };

  // 事件只追加；返回带本地 id 的事件（云层由 BIGSERIAL 生成）
  LocalDataSource.prototype.appendEvent = async function (ev, meta) {
    var d = this._read();
    var e = normalizeEvent(ev, meta);
    e.id = d.nextEventId++;
    d.events.push(e);
    if (!this._write()) throw new Error('STORAGE_FULL');
    return e;
  };

  // 增量拉取：afterId 之后的事件。派生层换源就从这里取。
  LocalDataSource.prototype.getEvents = async function (afterId) {
    var d = this._read();
    var from = afterId || 0;
    return d.events.filter(function (e) { return (e.id || 0) > from; });
  };

  LocalDataSource.prototype.getMedia = async function () { return this._read().media; };
  LocalDataSource.prototype.putMedia = async function (k, obj) {
    var d = this._read();
    d.media[k] = obj;
    if (!this._write()) throw new Error('STORAGE_FULL');
    return obj;
  };
  LocalDataSource.prototype.deleteMedia = async function (k) {
    var d = this._read();
    delete d.media[k];
    if (!this._write()) throw new Error('STORAGE_FULL');
    return true;
  };

  LocalDataSource.prototype.getKnowledge = async function () { return this._read().knowledge; };
  LocalDataSource.prototype.putKnowledge = async function (node) {
    var d = this._read();
    if (!node || !node.id) throw new Error('KNOWLEDGE_ID_REQUIRED');
    d.knowledge[node.id] = node;
    if (!this._write()) throw new Error('STORAGE_FULL');
    return node;
  };

  // ---------- 好友与备注（仅自己可见）----------
  LocalDataSource.prototype.getFriends = async function () { return this._read().friends; };
  LocalDataSource.prototype.putFriend = async function (friendUid, patch) {
    var d = this._read();
    if (!friendUid) throw new Error('FRIEND_UID_REQUIRED');
    var prev = d.friends[friendUid] || {};
    d.friends[friendUid] = Object.assign({}, prev, patch || {});
    if (!this._write()) throw new Error('STORAGE_FULL');
    return d.friends[friendUid];
  };
  LocalDataSource.prototype.removeFriend = async function (friendUid) {
    var d = this._read();
    delete d.friends[friendUid];
    if (!this._write()) throw new Error('STORAGE_FULL');
    return true;
  };

  // ---------- 讲题会话 ----------
  LocalDataSource.prototype.getExplains = async function () { return this._read().explains; };
  LocalDataSource.prototype.putExplain = async function (ex) {
    var d = this._read();
    if (!ex || !ex.id) throw new Error('EXPLAIN_ID_REQUIRED');
    d.explains[ex.id] = Object.assign({ updated_at: Date.now() }, d.explains[ex.id] || {}, ex);
    if (!this._write()) throw new Error('STORAGE_FULL');
    return d.explains[ex.id];
  };

  // ---------- 榜单结算快照（五维独立赛道）----------
  LocalDataSource.prototype.getRanks = async function () { return this._read().ranks; };
  LocalDataSource.prototype.putRank = async function (row) {
    var d = this._read();
    var key = [row.uid || 'me', row.season, row.dimension, row.region_level || 'district'].join('|');
    d.ranks[key] = Object.assign({ settled_at: Date.now() }, d.ranks[key] || {}, row);
    if (!this._write()) throw new Error('STORAGE_FULL');
    return d.ranks[key];
  };

  // ---------- 技能柜 ----------
  LocalDataSource.prototype.getSkills = async function () { return this._read().skills; };
  LocalDataSource.prototype.putSkill = async function (s) {
    var d = this._read();
    if (!s || !s.id) throw new Error('SKILL_ID_REQUIRED');
    d.skills[s.id] = Object.assign({ created_at: Date.now() }, d.skills[s.id] || {}, s);
    if (!this._write()) throw new Error('STORAGE_FULL');
    return d.skills[s.id];
  };
  LocalDataSource.prototype.deleteSkill = async function (id) {
    var d = this._read();
    delete d.skills[id];
    if (!this._write()) throw new Error('STORAGE_FULL');
    return true;
  };

  // ---------- 点赞声望（只进声望，不改学习分；一人对一目标只算一次）----------
  LocalDataSource.prototype.getLikes = async function () { return this._read().likes; };
  LocalDataSource.prototype.addLike = async function (key, likerUid) {
    var d = this._read();
    var row = d.likes[key] || { count: 0, by: {} };
    if (row.by[likerUid]) return { added: false, row: row }; // 去重
    row.by[likerUid] = true;
    row.count = Object.keys(row.by).length;
    d.likes[key] = row;
    if (!this._write()) throw new Error('STORAGE_FULL');
    return { added: true, row: row };
  };

  LocalDataSource.prototype.exportAll = async function () {
    return JSON.parse(JSON.stringify(this._read()));
  };
  LocalDataSource.prototype.importAll = async function (data) {
    if (!data || typeof data !== 'object') throw new Error('INVALID_IMPORT');
    var blank = this._blank();
    this.data = Object.assign(blank, data);
    if (!Array.isArray(this.data.events)) this.data.events = [];
    ['friends', 'explains', 'ranks', 'skills', 'likes'].forEach(function (k) {
      if (!this.data[k] || typeof this.data[k] !== 'object') this.data[k] = {};
    }, this);
    if (!this._write()) throw new Error('STORAGE_FULL');
    return this.data;
  };

  // ---------- 云实现（预留，开通后启用）----------
  // 依赖外部注入 cloud（WorkBuddy SDK 客户端），本文件不直接引用 SDK，保持可测试。
  function CloudDataSource(cloud) {
    if (!cloud || !cloud.database) throw new Error('CLOUD_CLIENT_REQUIRED');
    this.cloud = cloud;
  }

  CloudDataSource.prototype.init = async function () { return this; };

  CloudDataSource.prototype.getProfile = async function () {
    var r = await this.cloud.database.from('zd_profile').select('*').maybeSingle();
    if (r.error) throw r.error;
    return r.data;
  };
  CloudDataSource.prototype.upsertProfile = async function (patch) {
    // owner_id 由 DEFAULT auth.uid() 填，前端不传
    var r = await this.cloud.database.from('zd_profile').upsert(patch).select().maybeSingle();
    if (r.error) throw r.error;
    if (!r.data) throw new Error('RLS_DENIED');
    return r.data;
  };

  CloudDataSource.prototype.getQuestions = async function () {
    var r = await this.cloud.database.from('zd_questions').select('*').order('captured_at', { ascending: false });
    if (r.error) throw r.error;
    var map = {};
    (r.data || []).forEach(function (q) { map[q.id] = q; });
    return map;
  };
  CloudDataSource.prototype.putQuestion = async function (q) {
    var r = await this.cloud.database.from('zd_questions').upsert(q).select();
    if (r.error) throw r.error;
    if (!r.data || !r.data.length) throw new Error('RLS_DENIED');
    return q;
  };
  CloudDataSource.prototype.deleteQuestion = async function (qid) {
    var r = await this.cloud.database.from('zd_questions').delete().eq('id', qid).select();
    if (r.error) throw r.error;
    if (!r.data || !r.data.length) throw new Error('RLS_DENIED');
    return true;
  };

  // 事件 append：t/owner_id 由服务端 DEFAULT now()/auth.uid() 填，前端不传
  CloudDataSource.prototype.appendEvent = async function (ev) {
    var payload = {};
    for (var k in ev) {
      if (k === 'id' || k === 't') continue; // 交给服务端
      payload[k] = ev[k];
    }
    var r = await this.cloud.database.from('zd_events').insert(payload).select().single();
    if (r.error) throw r.error;
    if (!r.data) throw new Error('RLS_DENIED');
    return r.data;
  };

  // 增量拉取：注意云表 t 是 TIMESTAMPTZ，用 id 做游标更稳
  CloudDataSource.prototype.getEvents = async function (afterId) {
    var q = this.cloud.database.from('zd_events').select('*').order('id', { ascending: true });
    if (afterId) q = q.gt('id', afterId);
    var r = await q.limit(5000);
    if (r.error) throw r.error;
    return r.data || [];
  };

  CloudDataSource.prototype.getMedia = async function () {
    var r = await this.cloud.database.from('zd_media').select('*');
    if (r.error) throw r.error;
    var map = {};
    (r.data || []).forEach(function (m) { map[m.key] = m; });
    return map;
  };
  CloudDataSource.prototype.putMedia = async function (k, obj) {
    var r = await this.cloud.database.from('zd_media').upsert(Object.assign({ key: k }, obj)).select();
    if (r.error) throw r.error;
    if (!r.data || !r.data.length) throw new Error('RLS_DENIED');
    return obj;
  };
  CloudDataSource.prototype.deleteMedia = async function (k) {
    var r = await this.cloud.database.from('zd_media').delete().eq('key', k).select();
    if (r.error) throw r.error;
    if (!r.data || !r.data.length) throw new Error('RLS_DENIED');
    return true;
  };

  CloudDataSource.prototype.getKnowledge = async function () {
    var r = await this.cloud.database.from('zd_knowledge').select('*');
    if (r.error) throw r.error;
    var map = {};
    (r.data || []).forEach(function (n) { map[n.id] = n; });
    return map;
  };
  CloudDataSource.prototype.putKnowledge = async function (node) {
    var r = await this.cloud.database.from('zd_knowledge').upsert(node).select();
    if (r.error) throw r.error;
    if (!r.data || !r.data.length) throw new Error('RLS_DENIED');
    return node;
  };

  // 好友备注：owner_id 由服务端填；每人只读写自己的备注行
  CloudDataSource.prototype.getFriends = async function () {
    var r = await this.cloud.database.from('zd_friends').select('*');
    if (r.error) throw r.error;
    var map = {};
    (r.data || []).forEach(function (f) {
      map[f.friend_uid] = { remark: f.my_remark, created_at: f.created_at };
    });
    return map;
  };
  CloudDataSource.prototype.putFriend = async function (friendUid, patch) {
    var payload = { friend_uid: friendUid };
    if (patch && patch.remark !== undefined) payload.my_remark = patch.remark;
    var r = await this.cloud.database.from('zd_friends').upsert(payload).select().maybeSingle();
    if (r.error) throw r.error;
    if (!r.data) throw new Error('RLS_DENIED');
    return { remark: r.data.my_remark, created_at: r.data.created_at };
  };
  CloudDataSource.prototype.removeFriend = async function (friendUid) {
    var r = await this.cloud.database.from('zd_friends').delete().eq('friend_uid', friendUid).select();
    if (r.error) throw r.error;
    if (!r.data || !r.data.length) throw new Error('RLS_DENIED');
    return true;
  };

  // 讲题会话：仅问答双方可见（RLS 保证），按 id 读写
  CloudDataSource.prototype.getExplains = async function () {
    var r = await this.cloud.database.from('zd_explain').select('*');
    if (r.error) throw r.error;
    var map = {};
    (r.data || []).forEach(function (e) { map[e.id] = e; });
    return map;
  };
  CloudDataSource.prototype.putExplain = async function (ex) {
    if (!ex || !ex.id) throw new Error('EXPLAIN_ID_REQUIRED');
    var r = await this.cloud.database.from('zd_explain').upsert(ex).select().maybeSingle();
    if (r.error) throw r.error;
    if (!r.data) throw new Error('RLS_DENIED');
    return r.data;
  };

  // 榜单结算快照：只读写自己的战绩行；公开视图由服务端另建（不暴露 owner_id）
  CloudDataSource.prototype.getRanks = async function () {
    var r = await this.cloud.database.from('zd_rank').select('*');
    if (r.error) throw r.error;
    var map = {};
    (r.data || []).forEach(function (row) {
      var key = [row.owner_id || 'me', row.season, row.dimension, row.region_level || 'district'].join('|');
      map[key] = row;
    });
    return map;
  };
  CloudDataSource.prototype.putRank = async function (row) {
    var r = await this.cloud.database.from('zd_rank').upsert(row).select().maybeSingle();
    if (r.error) throw r.error;
    if (!r.data) throw new Error('RLS_DENIED');
    return r.data;
  };

  // 技能柜：自己的卡可读写；已上架(approved)的卡他人可读（RLS 保证）
  CloudDataSource.prototype.getSkills = async function () {
    var r = await this.cloud.database.from('zd_skills').select('*');
    if (r.error) throw r.error;
    var map = {};
    (r.data || []).forEach(function (s) { map[s.id] = s; });
    return map;
  };
  CloudDataSource.prototype.putSkill = async function (s) {
    if (!s || !s.id) throw new Error('SKILL_ID_REQUIRED');
    var r = await this.cloud.database.from('zd_skills').upsert(s).select().maybeSingle();
    if (r.error) throw r.error;
    if (!r.data) throw new Error('RLS_DENIED');
    return r.data;
  };
  CloudDataSource.prototype.deleteSkill = async function (id) {
    var r = await this.cloud.database.from('zd_skills').delete().eq('id', id).select();
    if (r.error) throw r.error;
    if (!r.data || !r.data.length) throw new Error('RLS_DENIED');
    return true;
  };

  // 点赞声望：数据库用 zd_events 的 'like' 事件 append-only 记录去重
  // 这里读现有事件重建计数；写走 appendEvent（不改学习分）
  CloudDataSource.prototype.getLikes = async function () {
    var r = await this.cloud.database.from('zd_events').select('*').eq('e', 'like');
    if (r.error) throw r.error;
    var map = {};
    (r.data || []).forEach(function (e) {
      var key = (e.payload && e.payload.key) || '';
      var row = map[key] || { count: 0, by: {} };
      if (e.uid) row.by[e.uid] = true;
      row.count = Object.keys(row.by).length;
      map[key] = row;
    });
    return map;
  };
  CloudDataSource.prototype.addLike = async function (key, likerUid) {
    var likes = await this.getLikes();
    var row = likes[key] || { count: 0, by: {} };
    if (row.by[likerUid]) return { added: false, row: row };
    await this.appendEvent({ e: 'like', payload: { key: key } }, { uid: likerUid });
    row.by[likerUid] = true;
    row.count = Object.keys(row.by).length;
    return { added: true, row: row };
  };

  CloudDataSource.prototype.exportAll = async function () {
    var questions = await this.getQuestions();
    var events = await this.getEvents(0);
    var media = await this.getMedia();
    var knowledge = await this.getKnowledge();
    var profile = await this.getProfile();
    var friends = await this.getFriends();
    var explains = await this.getExplains();
    var ranks = await this.getRanks();
    var skills = await this.getSkills();
    var likes = await this.getLikes();
    return { profile: profile, questions: questions, events: events, media: media,
      knowledge: knowledge, friends: friends, explains: explains,
      ranks: ranks, skills: skills, likes: likes };
  };
  CloudDataSource.prototype.importAll = async function (data) {
    // 批量导入走逐条 upsert；云表不开放 DELETE 全表，导入是合并语义
    if (!data || typeof data !== 'object') throw new Error('INVALID_IMPORT');
    if (data.profile) await this.upsertProfile(data.profile);
    var qs = data.questions || {};
    for (var qid in qs) await this.putQuestion(qs[qid]);
    var evs = data.events || [];
    for (var i = 0; i < evs.length; i++) await this.appendEvent(evs[i]);
    var md = data.media || {};
    for (var k in md) await this.putMedia(k, md[k]);
    var kn = data.knowledge || {};
    for (var kid in kn) await this.putKnowledge(kn[kid]);
    var fr = data.friends || {};
    for (var fuid in fr) await this.putFriend(fuid, fr[fuid]);
    var ex = data.explains || {};
    for (var eid in ex) await this.putExplain(ex[eid]);
    var rk = data.ranks || {};
    for (var rkey in rk) await this.putRank(rk[rkey]);
    var sk = data.skills || {};
    for (var sid in sk) await this.putSkill(sk[sid]);
    // 点赞以 like 事件 append 重建，避免直接写计数
    var lk = data.likes || {};
    for (var lkey in lk) {
      var by = (lk[lkey] && lk[lkey].by) || {};
      for (var liker in by) {
        if (by[liker]) await this.addLike(lkey, liker);
      }
    }
    return true;
  };

  // 错误分类：沿用前期 errorKind 口径，供界面给明确提示
  function errorKind(err) {
    if (!err) return 'unknown';
    var msg = String(err.message || err);
    if (/STORAGE_FULL|quota/i.test(msg)) return 'quota';
    if (/RLS_DENIED|42501|permission/i.test(msg)) return 'permission';
    if (/401|needLogin|not.*sign/i.test(msg)) return 'needLogin';
    if (/23505|duplicate/i.test(msg)) return 'duplicate';
    if (/timeout|timed out/i.test(msg)) return 'timeout';
    if (/network|fetch/i.test(msg)) return 'network';
    return 'unknown';
  }

  return {
    LocalDataSource: LocalDataSource,
    CloudDataSource: CloudDataSource,
    normalizeEvent: normalizeEvent,
    errorKind: errorKind,
    STORE_KEY: STORE_KEY
  };
});
