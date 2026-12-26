/* 知点 webapp · 核心层
 * 数据约定（源自《知点-产品需求共识》）：
 * - 学情 = append-only 事件流的纯函数；事件只追加、永不改写；
 * - 出栈 = 同一知识点两次独立写对关键一步、间隔 ≥7 天；措辞「当前不用再练」，不说「已掌握」；
 * - 判分不用 AI：关键一步按得分点关键词规则判定（确定性代码）；
 * - 存储走适配器接口，localStorage 为默认实现，便于后续换云同步。
 */
(function () {
  'use strict';

  var D = window.ZD_DATA;
  var DAY = 86400000;
  var RETIRE_GAP_DAYS = 7;   // 出栈间隔
  var STORE_KEY = 'zhidian_v1';

  /* 本地自然日键，用于「不同时间点」分组与按日筛选；不带前导零，前后端一致 */
  function dayKey(t) {
    var d = new Date(t);
    return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
  }

  /* ---------------- 存储适配器 ---------------- */
  var StorageAdapter = {
    load: function () {
      try {
        var raw = localStorage.getItem(STORE_KEY);
        return raw ? JSON.parse(raw) : null;
      } catch (e) { return null; }
    },
    save: function (state) {
      try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); return true; }
      catch (e) { return false; }
    },
    clear: function () { try { localStorage.removeItem(STORE_KEY); } catch (e) {} }
  };

  function defaultState() {
    return {
      v: 1,
      profile: { name: '我', stage: '高一下学期', age: null, guardianConsent: false },
      /* motion: null=跟随系统 / 'reduce'=减少动态效果 / 'full'=保持动态效果；
       * contrast: 增强对比度开关，只覆盖色彩变量、不改字号与布局。 */
      settings: { theme: 'auto', skin: 'paper', aiMode: null, motion: null, contrast: false },
      /* 用户自定义错因标签（只作「其他（自定义）」下的自由文本，不是一级标签）。
       * 最近使用的排最前，去重、上限 100 条；属设置类元数据，清空起点时保留。 */
      customCauses: [],
      /* 用户自定义知识点说法（学生的语言 / 学校教案叫法）——旧版「显示别名」字段，保留兼容。
       * 只作内置 kp 之上的显示名：q.kp 仍是内置 id，q.kpCustom 只影响「叫什么」。
       * 最近使用排最前、去重、上限 100；随导出导入往返，清空起点时保留。
       * 新功能：末层「真正的新知识点」另存 knowledgeExt（有独立 id、进事件流、参与统计）。 */
      customKps: [],
      /* 自建知识点（真节点）：在分层树末层挂到某个内置 kp 之下，拥有独立稳定 id。
       * 结构 {id,name,parent,grade,subject,createdAt}：
       *   id     = '<学科>.CUSTOM.<n>'（如 MATH.CUSTOM.001），带学科前缀，subjectOf 按前缀归类天然兼容；
       *   parent = 父知识点 id（内置 kp id 或另一个 CUSTOM id），用于树展开与「挂在哪一层」；
       *   grade/subject 复制自父节点，供 subjectOverview / questionDetail 直接取用；
       * 录入时 q.kp 写入这个 id → 进 captured 事件 → 学情/错因/出栈/变式题与内置 kp 同口径。
       * 阶段自测 pickQuiz 仍只用内置题库，CUSTOM 节点不进固定题库（乙方案）。 */
      knowledgeExt: [],
      /* 题目快照库：qid -> {id, kp, type, stem, options, answer, turn, analysis, hints, keyStep, keyPoints, source, capturedAt, kpCustom} */
      questions: {},
      /* 补拍的原始答案图片：qid -> 压缩后的 dataURL。
         图片不入事件流（避免替换时反复追加同一张图），事件流只记 answer_photo_saved / removed 溯源；
         随 exportJSON 一并备份，导入后自动补齐。 */
      media: {},
      /* 题图：figureKey -> 压缩后的 dataURL。三类 key：
         FIG-<qid>  = 按题位裁出的单题图（题面主体，每题一份）；
         PAGE-<qid> = 整页原卷低质留档（题目快照 pageFigureKey 引用，供「看整页原卷」）；
         F<时间戳>  = 裁剪失败时回退的整页原图（同批题共用，老数据兼容）。
         均不进事件流，随 exportJSON 备份；配额不足时由界面明确提示并回退，
         单题图优先、整页留档失败只放弃留档不影响题目。 */
      figures: {},
      /* append-only 事件流：
       * captured      {qid,kp,subject,source,myAnswer}
       * answer_shown  {qid}
       * cause_tagged  {qid,cause,sub}
       * lecture_shown {qid}
       * practice_started {qid,kp}
       * practice_done {qid,kp,ok,text}
       * quiz_done     {stage,count,right}
       * retired       {kp,qids}
       * answer_photo_saved / answer_photo_removed {qid}
       * priority_on / priority_off {qid}
       * question_picked {qid,source} / question_answered {qid,ok} */
      events: [],
      /* 扫描草稿：拍照后到确认录入前的现场（整页缩略图 + 题号目录 + 已选题 + 进度）。
         只用于「中途失败 / 页面被关 / 刷新」后恢复，绝不进事件流；
         录入成功或用户放弃时立即清除。体积受控：图只存缩略版，不存原始大图。 */
      draft: null,
      /* 本地诊断日志：最近 30 条错误 / 异常，纯文本、不上传、不进事件流。
         设置页可导出给用户排查；不采集题干、答案等隐私内容。 */
      errorLog: []
    };
  }

  /* 老备份 / 旧版本状态补齐字段，保证导入后不炸 */
  function normalizeState(st) {
    if (!st) return st;
    if (!Array.isArray(st.customCauses)) st.customCauses = [];
    if (!Array.isArray(st.customKps)) st.customKps = [];
    /* 自建知识点（真节点）：老备份没有此字段，补空数组。
       过滤掉损坏项（无 id/name 的），保证 kpById/kpTree 不会因脏数据抛错。 */
    if (!Array.isArray(st.knowledgeExt)) st.knowledgeExt = [];
    st.knowledgeExt = st.knowledgeExt.filter(function (n) {
      return n && typeof n.id === 'string' && /\.CUSTOM\.\d+$/.test(n.id) && typeof n.name === 'string' && n.name;
    });
    if (!st.questions || typeof st.questions !== 'object') st.questions = {};
    if (!st.media || typeof st.media !== 'object') st.media = {};
    if (!st.figures || typeof st.figures !== 'object') st.figures = {};
    if (!Array.isArray(st.events)) st.events = [];
    if (st.draft && typeof st.draft !== 'object') st.draft = null;
    if (!Array.isArray(st.errorLog)) st.errorLog = [];
    if (!st.profile) st.profile = { name: '我', stage: '高一下学期', age: null, guardianConsent: false };
    /* 商业化预留：未成年人 / 监护人同意字段，现在只占位，不改变现有行为 */
    if (st.profile.age === undefined) st.profile.age = null;
    if (st.profile.guardianConsent === undefined) st.profile.guardianConsent = false;
    if (!st.settings) st.settings = { theme: 'auto', aiMode: null };
    /* 界面风格：老数据没有该字段时回落到默认纸卷，不影响原有主题设置。 */
    if (!st.settings.skin) st.settings.skin = 'paper';
    if (st.settings.aiMode === undefined) st.settings.aiMode = null;
    /* 早期版本默认 aiMode='sim'；现改为「配置就绪即默认云端」。
       一次性迁移：仅当用户从未在设置里显式选过模式时，把遗留的 'sim' 升级为 'cloud'。
       aiModeExplicit=true 表示用户主动选过，迁移与后续初始化都不覆盖。 */
    if (st.settings.aiModeExplicit !== true && st.settings.aiMode === 'sim' && window.ZD_CLOUD) {
      st.settings.aiMode = 'cloud';
    }
    if (st.settings.aiModeExplicit === undefined) st.settings.aiModeExplicit = false;
    if (st.settings.motion === undefined) st.settings.motion = null;
    if (st.settings.contrast === undefined) st.settings.contrast = false;
    return st;
  }

  /* ---------------- ZD 命名空间 ---------------- */
  var ZD = {
    D: D,
    state: null,
    StorageAdapter: StorageAdapter,

    init: function () {
      this.state = normalizeState(StorageAdapter.load() || defaultState());
      return this.state;
    },
    /* 返回写入是否成功：题图等大对象落库失败（QuotaExceeded）时界面需要明确提示并回退 */
    save: function () { return StorageAdapter.save(this.state); },

    append: function (type, payload) {
      var ev = { t: Date.now(), e: type };
      for (var k in payload) ev[k] = payload[k];
      this.state.events.push(ev);
      this.save();
      return ev;
    },

    /* ---------------- 扫描草稿 / 本地诊断日志 ----------------
     * 两者都是「出问题时不丢现场、且能查到原因」的基础设施：
     * - 草稿只服务扫描中途失败或刷新恢复，不进事件流；写失败时静默降级，绝不影响主流程；
     * - 错误日志固定上限 30 条、只存错误类型与原始 message，不含题干与答案。 */
    setDraft: function (data) {
      var d = data ? {} : null;
      if (d) {
        for (var k in data) d[k] = data[k];
        d.t = Date.now();
      }
      this.state.draft = d;
      try { return this.save(); } catch (e) { return false; }
    },
    getDraft: function () { return this.state.draft || null; },
    clearDraft: function () {
      this.state.draft = null;
      try { return this.save(); } catch (e) { return false; }
    },
    logError: function (entry) {
      if (!Array.isArray(this.state.errorLog)) this.state.errorLog = [];
      var e = { t: Date.now() };
      for (var k in (entry || {})) e[k] = entry[k];
      this.state.errorLog.push(e);
      if (this.state.errorLog.length > 30) this.state.errorLog.splice(0, this.state.errorLog.length - 30);
      try { this.save(); } catch (err) {}
      return e;
    },

    /* ---------------- 基础查询 ---------------- */
    kpById: function (id) {
      for (var i = 0; i < D.KNOWLEDGE.length; i++)
        if (D.KNOWLEDGE[i].id === id) return D.KNOWLEDGE[i];
      /* 内置细叶（<父id>.Lnn）：与内置 kp 同域，供学情/出题/树递归取元数据 */
      var leaves = D.KP_LEAVES || [];
      for (var m = 0; m < leaves.length; m++) if (leaves[m].id === id) return leaves[m];
      /* 自建真知识点与内置 kp 同域：kpStatus/学情/出题都经此处取 grade/subject，必须能命中 */
      var ext = this.state && this.state.knowledgeExt;
      if (ext) for (var j = 0; j < ext.length; j++) if (ext[j].id === id) return ext[j];
      return null;
    },
    causeById: function (id) {
      for (var i = 0; i < D.CAUSES.length; i++)
        if (D.CAUSES[i].id === id) return D.CAUSES[i];
      return null;
    },
    questionById: function (qid) { return this.state.questions[qid] || null; },

    /* ---------------- 自定义错因标签（只作「其他」下的自由文本） ---------------- */

    /* 实时检索：每输入一个字按子串过滤，输入越细结果越少；空输入给全部历史标签 */
    customCauseMatches: function (text) {
      var q = (text || '').trim().toLowerCase();
      var all = this.state.customCauses || [];
      if (!q) return all.slice(0, 8);
      return all.filter(function (x) { return x.toLowerCase().indexOf(q) >= 0; }).slice(0, 8);
    },
    registerCustomCause: function (name) {
      var n = (name || '').trim().replace(/\s+/g, ' ').slice(0, 20);
      if (!n) return null;
      var all = this.state.customCauses || (this.state.customCauses = []);
      var i = all.indexOf(n);
      if (i >= 0) all.splice(i, 1);      // 已存在则提到最前，不重复
      all.unshift(n);
      if (all.length > 100) all.length = 100;
      this.save();
      return n;
    },
    /* 统一显示名：自定义标签显示用户原话，其余显示一级名称 */
    causeLabel: function (det) {
      if (!det || !det.cause) return '未选错因';
      if (det.cause === 'unclear' && det.sub) return det.sub;
      var c = this.causeById(det.cause);
      if (c) return c.name;
      /* 事件流 append-only：已移除的一级标签不改写旧事件，只读显示原名 */
      return D.LEGACY_CAUSE_NAMES[det.cause] || '未选错因';
    },

    /* ---------------- 自定义知识点说法（内置 kp 之上的显示别名） ----------------
     * 复用自定义错因的模式：子串实时检索、最近使用优先、去重、上限 100。
     * 注意这里只存「学生自己的叫法」文本，不产生新 kp id、不进事件流、不改统计口径。 */
    customKpMatches: function (text) {
      var q = (text || '').trim().toLowerCase();
      var all = this.state.customKps || [];
      if (!q) return all.slice(0, 8);
      return all.filter(function (x) { return x.toLowerCase().indexOf(q) >= 0; }).slice(0, 8);
    },
    registerCustomKp: function (name) {
      var n = (name || '').trim().replace(/\s+/g, ' ').slice(0, 24);
      if (!n) return null;
      var all = this.state.customKps || (this.state.customKps = []);
      var i = all.indexOf(n);
      if (i >= 0) all.splice(i, 1);      // 已存在则提到最前，不重复
      all.unshift(n);
      if (all.length > 100) all.length = 100;
      this.save();
      return n;
    },
    /* 知识点显示名：学生自己的说法优先，否则内置名，最后退回 id。
     * 只用于呈现层；一切统计 / 出栈 / 练习 / 学情仍以题目 q.kp 内置 id 为准。 */
    kpLabel: function (q) {
      if (!q) return '';
      if (q.kpCustom) return q.kpCustom;
      var k = this.kpById(q.kp);
      return k ? k.name : (q.kp || '');
    },

    /* ---------------- 自建知识点（真节点）：分层树 + 末层新建 ----------------
     * 内置 115 条是历史主键，永不改动；自建节点全放在 state.knowledgeExt，挂在某个 kp 之下。
     * 递归 children 让「在末层新建」后，新节点自身也能继续挂子节点，形成任意深度的树。 */
    customKpChildren: function (parentId) {
      var ext = this.state.knowledgeExt || [], out = [];
      for (var i = 0; i < ext.length; i++) if (ext[i].parent === parentId) out.push(ext[i]);
      return out;
    },
    /* 通用子节点：内置细叶（预制，排在前面）+ 自建节点（用户后加，排后面）。
       树的 children 统一走这里；细叶 id 形如 <父id>.Lnn，自建形如 <学科>.CUSTOM.nnn。 */
    kpChildren: function (parentId) {
      var leaves = D.KP_LEAVES || [], out = [];
      for (var i = 0; i < leaves.length; i++) if (leaves[i].parent === parentId) out.push(leaves[i]);
      return out.concat(this.customKpChildren(parentId));
    },
    /* id 取该学科现有最大序号 +1：删除后不复用，避免旧题指向同 id 的不同含义 */
    _nextCustomId: function (subjectId) {
      var ext = this.state.knowledgeExt || [], prefix = subjectId + '.CUSTOM.', max = 0;
      for (var i = 0; i < ext.length; i++) {
        if (String(ext[i].id).indexOf(prefix) === 0) {
          var n = parseInt(String(ext[i].id).slice(prefix.length), 10);
          if (n > max) max = n;
        }
      }
      var seq = String(max + 1);
      while (seq.length < 3) seq = '0' + seq;
      return prefix + seq;
    },
    /* 名称相似度：归一化（去标点/空白、转小写）后的编辑距离，1 - 距离/较长长度。
       用于新建词条时的「与已有词条相似」提示；纯字符串计算、零云端调用。 */
    kpSimilarity: function (a, b) {
      function norm(s) {
        return String(s || '').replace(/[\s·、，,。.；;：:（）()「」『』【】\[\]{}!！?？\-—_/+]/g, '').toLowerCase();
      }
      var A = Array.from(norm(a)), B = Array.from(norm(b));
      if (!A.length || !B.length) return 0;
      if (A.join('') === B.join('')) return 1;
      var m = A.length, n = B.length, prev = [], cur = [], i, j;
      for (j = 0; j <= n; j++) prev[j] = j;
      for (i = 1; i <= m; i++) {
        cur[0] = i;
        for (j = 1; j <= n; j++) {
          cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (A[i - 1] === B[j - 1] ? 0 : 1));
        }
        prev = cur.slice();
      }
      return 1 - prev[n] / Math.max(m, n);
    },
    /* 找与输入名相似度 > 阈值的已有节点（内置 kp + 内置细叶 + 自建），按相似度降序。
       默认只看同学科（知识树范围内），limit 默认 5；返回 [{id,name,score}]。 */
    findSimilarKp: function (name, subjectId, limit, threshold) {
      var min = typeof threshold === 'number' ? threshold : 0.5;
      var cap = limit || 5, self = this, out = [];
      function scan(list, bySubject) {
        for (var i = 0; i < list.length; i++) {
          var k = list[i];
          if (!k || !k.name) continue;
          if (bySubject && subjectId) {
            var subj = k.subject || String(k.id || '').split('.')[0];
            if (subj !== subjectId) continue;
          }
          var score = self.kpSimilarity(name, k.name);
          if (score > min) out.push({ id: k.id, name: k.name, score: score });
        }
      }
      scan(D.KNOWLEDGE || [], true);
      scan(D.KP_LEAVES || [], true);
      scan(this.state.knowledgeExt || [], true);
      out.sort(function (x, y) { return y.score - x.score; });
      return out.slice(0, cap);
    },
    /* 新建：parentId 必须是已存在的 kp（内置或自建）；grade/subject 从父继承。
       同父同名幂等返回旧节点，不重复建。失败返回 null。 */
    createCustomKp: function (name, parentId) {
      var n = (name || '').trim().replace(/\s+/g, ' ').slice(0, 24);
      if (!n || !parentId) return null;
      var parent = this.kpById(parentId);
      if (!parent) return null;
      var prefixSub = String(parent.id).split('.')[0];
      var subject = D.SUBJECTS.some(function (s) { return s.id === prefixSub; })
        ? prefixSub : (parent.subject || 'MATH');
      var ext = this.state.knowledgeExt || (this.state.knowledgeExt = []);
      for (var i = 0; i < ext.length; i++)
        if (ext[i].parent === parentId && ext[i].name === n) return ext[i];
      var node = {
        id: this._nextCustomId(subject), name: n, parent: parentId,
        grade: parent.grade || '', subject: subject, createdAt: Date.now()
      };
      ext.push(node);
      this.save();
      return node;
    },
    /* 引用数：多少题目快照指向该节点——删除前给用户看风险 */
    customKpRefCount: function (id) {
      var n = 0, qs = this.state.questions || {}, qid;
      for (qid in qs) if (qs[qid] && qs[qid].kp === id) n++;
      return n;
    },
    /* 删除：有题目引用或有子节点都拒绝，避免历史题 kp 失效 / 子树变孤儿 */
    removeCustomKp: function (id) {
      var ext = this.state.knowledgeExt || [], idx = -1;
      for (var i = 0; i < ext.length; i++) if (ext[i].id === id) { idx = i; break; }
      if (idx < 0) return { ok: false, reason: 'notfound' };
      if (this.customKpRefCount(id) > 0) return { ok: false, reason: 'referenced' };
      if (this.customKpChildren(id).length > 0) return { ok: false, reason: 'haschildren' };
      ext.splice(idx, 1);
      this.save();
      return { ok: true };
    },
    /* 递归成树节点：内置 kp / 内置细叶 / 自建节点统一形状，界面一套渲染走到底 */
    _kpTreeNode: function (id, name, grade, sk, leaf) {
      var self = this;
      var kids = this.kpChildren(id).map(function (c) {
        return self._kpTreeNode(c.id, c.name, c.grade, false, !!c.leaf);
      });
      return { id: id, name: name, grade: grade || '', sk: !!sk, leaf: !!leaf, children: kids };
    },
    /* 分层树：unit 分组 → 内置 kp（下挂自建子树），供确认页与学情页共用 */
    kpTree: function (subjectId) {
      var self = this, built = [], units = {}, order = [];
      var kps = D.KNOWLEDGE.filter(function (k) { return k.id.indexOf(subjectId + '.') === 0; });
      kps.forEach(function (k) {
        var u = k.unit || '其他';
        if (!units[u]) { units[u] = []; order.push(u); }
        units[u].push(self._kpTreeNode(k.id, k.name, k.grade, k.sk));
      });
      order.forEach(function (u) { built.push({ unit: u, nodes: units[u] }); });
      return built;
    },
    typeName: function (v) { return D.TYPE_NAMES[v] || v || '未分类'; },
    dayKey: dayKey,

    /* ---------------- 单题：原始作答补拍图 / 优先星 / 抽取与答对 ----------------
     * 详情页「我的作答」：客观题存识别转录文本（写在 captured 事件里），
     * 主观题手写量大、识别不完整时存补拍图，不做识别。
     */
    getAnswerPhoto: function (qid) { return (this.state.media && this.state.media[qid]) || ''; },
    setAnswerPhoto: function (qid, dataUrl) {
      if (!this.state.media) this.state.media = {};
      this.state.media[qid] = dataUrl;
      this.append('answer_photo_saved', { qid: qid });
      return dataUrl;
    },
    removeAnswerPhoto: function (qid) {
      if (this.state.media) delete this.state.media[qid];
      this.append('answer_photo_removed', { qid: qid });
    },

    /* ---------------- 题图（单题裁剪图 / 兜底整页原图） ----------------
     * 与「补拍的原始答案」分开存：优先每题一份本地裁剪图、各用独立 key；
     * 裁剪不可用时退回整页原图、同批题共用一个 key。
     * 只存压缩后的 JPEG dataURL；写不进去（配额满）时 save 返回 false，由界面提示，
     * 不影响题目文本与事件流落库。 */
    getFigure: function (key) { return (this.state.figures && this.state.figures[key]) || ''; },
    setFigure: function (key, dataUrl) {
      if (!dataUrl) return false;
      if (!this.state.figures) this.state.figures = {};
      var had = Object.prototype.hasOwnProperty.call(this.state.figures, key);
      var prev = this.state.figures[key];
      this.state.figures[key] = dataUrl;
      if (this.save()) return true;
      /* 写失败必须回滚：否则这张大图会留在内存状态里，后续每次 save 都一起失败，
         连题目文本与事件流都落不了库。 */
      if (had) this.state.figures[key] = prev; else delete this.state.figures[key];
      this.save();
      return false;
    },

    /* ---------------- 图片过大时不跳过：先压缩再保存 ----------------
     * 真机现象（2026-11-16）：裁剪出的单题图让整份 JSON 超过 localStorage 配额时，
     * 旧实现直接清掉 figureKey，只留文字，用户看到「题图较大…只保存文字」就等于没存图。
     * 现在改为：原图先照常写（不预先降质，保住清晰度）；写不进去才在本地 canvas
     * 逐级重编码 JPEG 重试；仍放不下就把历史超大图降质腾空间再试一次；
     * 全部失败才明确告知。全程纯本地，零云端调用、零 token。
     * compressImage 由界面层注入（浏览器 canvas），核心层不依赖 DOM，便于单测。 */
    compressImage: null,
    FIGURE_STEPS: [
      { side: 1600, q: 0.72 },
      { side: 1280, q: 0.66 },
      { side: 1024, q: 0.58 },
      { side: 800,  q: 0.5 }
    ],
    FIGURE_SHRINK_THRESHOLD: 160000,   // 历史图超过这个字符数才降质，不删不改 key

    /* kind: 'figure'（题图）| 'media'（补拍原始答案）。
       返回 Promise<{ok, compressed, level?, reclaimed?, reason?}>。
       注意：不追加事件，事件流由界面层在成功后统一写一次，避免重试产生重复事件。 */
    saveImageResilient: function (kind, key, dataUrl) {
      var self = this;
      var bucket = kind === 'media'
        ? (this.state.media || (this.state.media = {}))
        : (this.state.figures || (this.state.figures = {}));
      var had = Object.prototype.hasOwnProperty.call(bucket, key);
      var prev = bucket[key];
      function restore() {
        if (had) bucket[key] = prev; else delete bucket[key];
        self.save();
      }
      function write(v) {
        if (!v) return false;
        bucket[key] = v;
        if (self.save()) return true;
        restore();
        return false;
      }
      function done(ok, extra) {
        var r = { ok: !!ok, compressed: false, reclaimed: 0 };
        if (extra) for (var k in extra) r[k] = extra[k];
        return r;
      }
      if (!dataUrl) return Promise.resolve(done(false, { reason: 'empty' }));
      if (write(dataUrl)) return Promise.resolve(done(true));
      if (typeof this.compressImage !== 'function') {
        restore();
        return Promise.resolve(done(false, { reason: 'quota' }));
      }
      var steps = this.FIGURE_STEPS, i = 0, best = '';
      function nextStep() {
        if (i >= steps.length) return Promise.resolve(null);
        var st = steps[i++];
        return Promise.resolve(self.compressImage(dataUrl, st.side, st.q)).then(function (v) {
          if (v && typeof v === 'string' && v.length < dataUrl.length &&
              (!best || v.length < best.length)) best = v;
          if (best && write(best)) return { compressed: true, level: i };
          return nextStep();
        }, function () { return nextStep(); });
      }
      return nextStep().then(function (hit) {
        if (hit) return done(true, { compressed: true, level: hit.level });
        /* 本级压缩仍放不下：把历史超大图就地降质腾空间，再用最小那张重试一次 */
        return self.shrinkStoredImages(kind, key).then(function (n) {
          if (best && write(best)) return done(true, { compressed: true, reclaimed: n });
          restore();
          return done(false, { reason: 'quota', reclaimed: n });
        });
      });
    },

    /* 只降质、不删除：把桶里明显偏大的旧图重编码一遍释放空间。
       题图 key 与题目引用都不变，用户已有的图仍在，只是清晰度略降。 */
    shrinkStoredImages: function (kind, exceptKey) {
      var self = this;
      var bucket = kind === 'media' ? this.state.media : this.state.figures;
      if (!bucket || typeof this.compressImage !== 'function') return Promise.resolve(0);
      var keys = Object.keys(bucket).filter(function (k) {
        return k !== exceptKey && typeof bucket[k] === 'string' &&
          bucket[k].length > self.FIGURE_SHRINK_THRESHOLD;
      });
      var n = 0;
      function run(j) {
        if (j >= keys.length) return Promise.resolve(n);
        var k = keys[j], before = bucket[k];
        return Promise.resolve(self.compressImage(before, 1024, 0.58)).then(function (v) {
          if (v && v.length < before.length) { bucket[k] = v; n++; }
          return run(j + 1);
        }, function () { return run(j + 1); });
      }
      return run(0).then(function (count) { self.save(); return count; });
    },

    /* 星星：最后一个 priority_* 事件决定当前状态 */
    isPriority: function (qid) {
      var evs = this.state.events, on = false;
      for (var i = 0; i < evs.length; i++) {
        if (evs[i].qid !== qid) continue;
        if (evs[i].e === 'priority_on') on = true;
        else if (evs[i].e === 'priority_off') on = false;
      }
      return on;
    },
    setPriority: function (qid, on) {
      var cur = this.isPriority(qid);
      if (cur === !!on) return cur;
      this.append(on ? 'priority_on' : 'priority_off', { qid: qid });
      return !!on;
    },
    priorityQids: function () {
      var evs = this.state.events, m = {};
      for (var i = 0; i < evs.length; i++) {
        if (evs[i].e === 'priority_on' && evs[i].qid) m[evs[i].qid] = true;
        else if (evs[i].e === 'priority_off' && evs[i].qid) delete m[evs[i].qid];
      }
      return Object.keys(m);
    },

    /* 从错题本移除一题（误录、或 AI 识别明显不到位时由用户主动删除）。
     * 删除是「用户撤销一条录入」，不是统计口径调整，所以：
     * - 该题及其派生练习题的事件一并移除，否则错题本消失但学情/知识点分析仍按 captured 计数；
     * - 题图只在没有别的题共用时才删（同页多题常共用整页留档）；
     * - 末尾补一条 removed 事件留审计线索，不含 kp/subject，不进入任何统计。 */
    removeQuestion: function (qid) {
      var self = this;
      var q = this.state.questions && this.state.questions[qid];
      if (!q) return { ok: false, reason: 'not_found' };
      var derived = [];
      for (var k in this.state.questions) {
        var x = this.state.questions[k];
        if (x && x.practiceOf === qid) derived.push(k);
      }
      var ids = [qid].concat(derived);
      var isGone = function (id) { return ids.indexOf(id) >= 0; };
      var kept = [], dropped = 0;
      for (var i = 0; i < this.state.events.length; i++) {
        var ev = this.state.events[i];
        if (ev.qid && isGone(ev.qid)) { dropped++; continue; }
        kept.push(ev);
      }
      this.state.events = kept;
      ids.forEach(function (id) {
        var qq = self.state.questions[id];
        if (!qq) return;
        ['figureKey', 'pageFigureKey'].forEach(function (field) {
          var fk = qq[field];
          if (!fk || !self.state.figures) return;
          for (var k2 in self.state.questions) {
            var other = self.state.questions[k2];
            if (!other || isGone(k2)) continue;
            if (other.figureKey === fk || other.pageFigureKey === fk) return; // 还有题在用
          }
          delete self.state.figures[fk];
        });
      });
      ids.forEach(function (id) { delete self.state.questions[id]; });
      this.append('removed', { qid: qid, practice: derived.length, events: dropped });
      this.save();
      return { ok: true, removed: ids.length, practice: derived.length, events: dropped };
    },
    /* 分母 = 被各类练习/自测/组卷抽中次数；分子 = 答对次数。
       只统计改版后产生的事件，历史数据不回溯伪造。 */
    recordPicked: function (qid, source) {
      return this.append('question_picked', { qid: qid, source: source || 'quiz' });
    },
    recordAnswered: function (qid, ok) {
      return this.append('question_answered', { qid: qid, ok: !!ok });
    },
    qStats: function (qid) {
      var evs = this.state.events, picked = 0, right = 0, recent = [], i, ev;
      for (i = 0; i < evs.length; i++) {
        ev = evs[i];
        if (ev.qid !== qid) continue;
        if (ev.e === 'question_picked') picked++;
        else if (ev.e === 'question_answered') {
          if (ev.ok) right++;
          recent.push({ t: ev.t, ok: !!ev.ok });
        }
      }
      return { picked: picked, right: right, recent: recent.slice(-3).reverse() };
    },

    /* ---------------- 同类错误次数 ----------------
     * 分组键 = 知识点 + 一级错因；「不同时期」= 按自然日去重，
     * 同一天拍多道同类型题只算 1 次，避免虚高。未标错因的题单独一组。
     */
    repeatCounts: function () {
      var evs = this.state.events, byQid = {}, i, ev;
      for (i = 0; i < evs.length; i++) {
        ev = evs[i];
        if (ev.e === 'captured' && ev.qid) {
          if (!byQid[ev.qid]) byQid[ev.qid] = { kp: ev.kp || '', t: ev.t, cause: null };
          else if (!byQid[ev.qid].t) byQid[ev.qid].t = ev.t;
        } else if (ev.e === 'cause_tagged' && ev.qid) {
          if (!byQid[ev.qid]) byQid[ev.qid] = { kp: '', t: 0, cause: null };
          byQid[ev.qid].cause = ev.cause || byQid[ev.qid].cause;
        }
      }
      var groups = {};
      for (var qid in byQid) {
        var r = byQid[qid];
        if (!r.t) continue;
        var key = r.kp + '|' + (r.cause || 'untagged');
        if (!groups[key]) groups[key] = {};
        var d = new Date(r.t);
        groups[key][d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate()] = 1;
      }
      var out = {};
      for (var k in groups) out[k] = Object.keys(groups[k]).length;
      return out;
    },
    repeatBand: function (count) {
      for (var i = 0; i < D.REPEAT_BANDS.length; i++) {
        var b = D.REPEAT_BANDS[i];
        if (count >= b.min && count <= b.max) return b.id;
      }
      return '5+';
    },

    /* ---------------- 纯函数：派生视图 ---------------- */

    /* 错题列表（= captured 事件 + 最新错因状态），按录入时间由近到远。
     * includePractice 只在「知识点分析」图表跳转的专题视图里打开：
     * 训练题临时纳入，默认错题本仍是「拍过的错题」。 */
    wrongbook: function (filter) {
      filter = filter || {};
      var evs = this.state.events, seen = {}, entries = [], i, ev;
      for (i = 0; i < evs.length; i++) {
        ev = evs[i];
        if (ev.e === 'captured' && !seen[ev.qid]) {
          seen[ev.qid] = true; entries.push({ qid: ev.qid, practice: false });
        }
      }
      if (filter.includePractice) {
        /* 与柱状图口径一致：只纳入已作答的训练题，
           生成了但没提交的题不计柱高，也不该出现在点柱后的列表里 */
        var doneQids = {};
        for (i = 0; i < evs.length; i++)
          if (evs[i].e === 'practice_done') doneQids[evs[i].qid] = true;
        for (i = 0; i < evs.length; i++) {
          ev = evs[i];
          if (ev.e === 'practice_started' && doneQids[ev.qid] && !seen[ev.qid]) {
            seen[ev.qid] = true; entries.push({ qid: ev.qid, practice: true });
          }
        }
      }
      var out = [];
      for (var j = 0; j < entries.length; j++) {
        var item = entries[j].practice
          ? this.practiceDetail(entries[j].qid)
          : this.questionDetail(entries[j].qid);
        if (!item) continue;
        if (filter.cause) {
          if (filter.cause === 'untagged') { if (item.cause) continue; }
          else if (item.cause !== filter.cause) continue;
        }
        if (filter.status && item.status !== filter.status) continue;
        if (filter.subject && item.subject !== filter.subject) continue;
        if (filter.kp && item.q.kp !== filter.kp) continue;
        if (filter.grade && item.grade !== filter.grade) continue;
        if (filter.repeat && item.repeatBand !== filter.repeat) continue;
        if (filter.date && dayKey(item.capturedAt) !== filter.date) continue;
        out.push(item);
      }
      out.sort(function (a, b) { return b.capturedAt - a.capturedAt; });
      return out;
    },

    /* 去掉原卷题号前缀：进错题本后这道题就是本地题库素材，带 "7. " / "12、(1)"
       这类原卷编号会让同一道题在不同卷子里看起来不同、也判不出重复。
       只动开头一次、不动正文里的子问编号；半角点号后紧跟数字时视为小数（3.14）不剥离，
       其余原文（含原卷换行分段）逐字保留。保守失败时宁可留下题号，也绝不删掉正文。 */
    stripQNumber: function (s) {
      return String(s == null ? '' : s)
        .replace(/^\s*[（(]?\d{1,3}[ \t]*(?:[、)）．]|\.(?!\d))[ \t]*/, '')
        .trim();
    },

    /* 选项是否含实质内容：图形选项转录失败时，AI 只吐回 "A." / "B" / "（C）、" 这种
       空壳标号，渲染出来只是一排没用的 A/B/C/D 空行。这里剥掉开头的单个字母标号
       （中英文括号、点号、顿号、冒号都算标号的一部分），若剩下只有空白和标点即判空。
       保守口径：拿不准时（还剩任何文字/数字/符号）一律当"有内容"保留，绝不误删真选项。 */
    hasOptionContent: function (s) {
      var t = String(s == null ? '' : s).trim();
      if (!t) return false;
      var rest = t.replace(/^\s*[（(]?\s*[A-Za-z]\s*[）)]?\s*[.．、,，:：;；]?\s*/, '');
      var core = rest.replace(/[\s.．、,，:：;；（）()\[\]【】]/g, '');
      return core.length > 0;
    },

    /* 题干归一化：先剥题号，再忽略空白与大小写，用于「拍到的题是否已在错题本」的完全一致判定 */
    normalizeStem: function (s) {
      if (!s) return '';
      return this.stripQNumber(s).replace(/\s+/g, ' ').trim().toLowerCase();
    },

    /* ---------------- 解析分段 / 结构化结果校验（纯函数，不碰 DOM、不联网） ----------------
     * 多子问题的解析原本是一整段 textContent，(1)(2)(3) 全挤在一起。
     * 这里只按「行首/段首的子问编号」切段，正文里引用 (1) 不会被误拆；
     * 找不到编号就原样返回一段，老数据无需迁移。 */
    splitSubAnswers: function (s) {
      var t = String(s == null ? '' : s).replace(/\r/g, '').trim();
      if (!t) return [];
      var marker = /^[\s　]*(?:[（(]\s*\d{1,2}\s*[)）]|[①②③④⑤⑥⑦⑧⑨⑩]|\d{1,2}\s*[.、．](?!\d))\s*/;
      var lines = t.split('\n'), out = [], cur = '';
      for (var i = 0; i < lines.length; i++) {
        var line = lines[i];
        var m = marker.exec(line);
        if (m && m[0].trim().length) {
          if (cur.trim()) out.push(cur.trim());
          cur = line.slice(m[0].length);
        } else {
          cur += (cur ? '\n' : '') + line;
        }
      }
      if (cur.trim()) out.push(cur.trim());
      return out.length ? out : [t];
    },

    /* 结构化结果白名单：只接受封闭字段，尺寸/长度/bbox 全部夹紧。
       模型返回的任何 HTML/SVG 字符串都不进入这里，界面一律用本地 DOM 构建，
       杜绝把模型输出直接塞进 innerHTML。 */
    /* 题干圈画白名单校验（AI 标注）：只收「类别枚举 + 能在题干精确匹配的原文片段」。
       安全阀有三层：类别必须在枚举内、text 必须非空且能在 stem 里 indexOf 命中、片段长度设上限；
       任何匹配不到的标注一律丢弃，绝不让 AI 在题干上写出原文没有的字。全部纯字符串处理，不碰 DOM。 */
    sanitizeAnnotations: function (o, stem) {
      var out = [];
      if (!o || typeof o !== 'object') return out;
      var KINDS = { '已知条件': 1, '所求目标': 1, '关键数值': 1, '隐含条件': 1, '考点词': 1 };
      var src = String(stem || '');
      var str = function (v, max) {
        return String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').slice(0, max || 120).trim();
      };
      var arr = Array.isArray(o.annotations) ? o.annotations.slice(0, 8) : [];
      var used = [];
      for (var i = 0; i < arr.length; i++) {
        var a = arr[i]; if (!a || typeof a !== 'object') continue;
        var kind = str(a.kind, 8);
        if (!KINDS[kind]) continue;
        var text = str(a.text, 40);
        if (!text || src.indexOf(text) < 0) continue;          // 匹配不到 → 丢弃（核心安全阀）
        var pos = src.indexOf(text);
        var overlap = false;
        for (var u = 0; u < used.length; u++) {                 // 与已收标注重叠 → 丢弃，避免红框套红框
          if (pos < used[u][1] && pos + text.length > used[u][0]) { overlap = true; break; }
        }
        if (overlap) continue;
        used.push([pos, pos + text.length]);
        out.push({ text: text, kind: kind, note: str(a.note, 20), pos: pos });
      }
      return out;
    },

    /* 线索栏诊断白名单（方案A，与 annotate 同一通道产出）：
       只接受纯文本、固定长度、仅客观题；主观题一律空串由前端保留通用兜底。
       严禁 HTML——字段经 textContent 渲染，这里再夹紧一次作为纵深防御。 */
    sanitizeDiagnosis: function (o, q) {
      var blank = { cue: '', selfTest: '' };
      if (!o || typeof o !== 'object' || !q) return blank;
      var type = String(q.type || '');
      var objective = (type === '选择' || type === '多选' || type === '填空');
      if (!objective) return blank;                       // 主观题留空
      var str = function (v, max) {
        return String(v == null ? '' : v).replace(/[\u0000-\u001f<>]/g, ' ').slice(0, max).trim();
      };
      return { cue: str(o.cue, 24), selfTest: str(o.selfTest, 20) };
    },

    /* ---------------- 拍后本地质检（纯算法，不碰 DOM、不联网、不占 token） ----------------
     * 只回答一件事：这张照片本身能不能读。不看题目对不对，也不上传任何数据。
     * 输入是缩略图的灰度数组（调用方统一缩到长边 ~720，保证阈值与手机分辨率无关）。
     * 阈值一律保守：只拦「明显拍坏」的，正常照片不许被反复挡回去。 */

    /* 拉普拉斯方差：文字照片最常用的清晰度指标。
       边缘越锐利差值越大、方差越大；整幅发虚时迅速趋近 0。 */
    qaSharpness: function (gray, w, h) {
      if (!gray || w < 3 || h < 3) return 0;
      var sum = 0, sum2 = 0, n = 0, x, y, i, v;
      for (y = 1; y < h - 1; y++) {
        for (x = 1; x < w - 1; x++) {
          i = y * w + x;
          v = -4 * gray[i] + gray[i - 1] + gray[i + 1] + gray[i - w] + gray[i + w];
          sum += v; sum2 += v * v; n++;
        }
      }
      if (!n) return 0;
      var mean = sum / n;
      return sum2 / n - mean * mean;
    },

    /* 3x3 均值平滑：手机照片的传感器噪点全是高频，会把拉普拉斯方差显著抬高。
       实测（同一张失焦图）：不降噪 sharp=9，叠 ±14 噪点后涨到 80 —— 直接造成漏检。
       先平滑再算方差，噪点被压掉，真实的「整幅发虚」依旧很低。 */
    qaDenoise: function (gray, w, h) {
      var out = new Uint8Array(w * h), x, y, s, n, dx, dy, xx, yy;
      for (y = 0; y < h; y++) {
        for (x = 0; x < w; x++) {
          s = 0; n = 0;
          for (dy = -1; dy <= 1; dy++) {
            yy = y + dy; if (yy < 0 || yy >= h) continue;
            for (dx = -1; dx <= 1; dx++) {
              xx = x + dx; if (xx < 0 || xx >= w) continue;
              s += gray[yy * w + xx]; n++;
            }
          }
          out[y * w + x] = s / n;
        }
      }
      return out;
    },

    /* 两项可解释指标：
       sharp＝降噪后的拉普拉斯方差（清晰度）；luma＝平均亮度 0–255。
       2026-11-16 合计成卷面照实测（合成样张，tools/diag-qa.mjs；长边统一缩到 720）：
         样张          清晰   模糊   压暗   反光   带噪点模糊
         未降噪 sharp   3296     9    219   2123      80   ← 噪点把糊图抬到 80，会漏检
         降噪后 sharp    232     7     16    135      12   ← 当前判据用这一行
         luma            242   241     62    246     239
       阈值 60/130 落在「清晰 232」与「模糊 7~12」之间，两侧余量都够，不会误挡正常照片。
       曾试过「高亮像素占比」与「灰度分位差/标准差」判过曝与发灰，实测全部失败：
       纸面本就占八成且近纯白，清晰样张被判 89% 过曝；std 33 vs 反光 26 只差 7，
       阈值一动就误伤正常照片。故一律不用，只保留这两项可靠指标。
       反光不做本地硬判，靠重拍要点提示 + 答案不确定时的重拍兜底，避免误挡正常照片。 */
    /* ---- 拍照方向（EXIF Orientation）纯函数 ----------------------------------
       手机横着拍时，照片像素仍是「竖的传感器方向」，靠 EXIF 标记告诉查看者该转 90°。
       <img> 显示与 canvas drawImage 在「是否自动应用 EXIF」上各浏览器不一致，
       同一张图可能显示是正的、裁出来是歪的。故拍照后统一读标记、把转正烘进像素，
       之后显示/切图/送 AI/存档全部用这一张正向图，方向就再也不会分叉。 */
    /* 从 JPEG ArrayBuffer 读 EXIF Orientation + 原始像素宽高。非 JPEG/无标记返回 1 与 0。 */
    exifInfo: function (buf) {
      var out = { orientation: 1, width: 0, height: 0 };
      if (!buf || buf.byteLength < 4) return out;
      var d = new DataView(buf), n = buf.byteLength;
      if (d.getUint16(0, false) !== 0xFFD8) return out;
      var p = 2;
      /* SOF 里的宽高是「传感器原始像素」方向，不受 EXIF 影响，用来判断浏览器是否已转正 */
      function isSof(m) {
        return m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC;
      }
      while (p + 4 <= n) {
        if (d.getUint8(p) !== 0xFF) { p++; continue; }
        var m = d.getUint8(p + 1);
        if (m === 0xD8 || m === 0x01) { p += 2; continue; }
        if (m === 0xD9 || m === 0xDA) break;
        var len = d.getUint16(p + 2, false);
        if (len < 2 || p + 2 + len > n) break;
        var q = p + 4, end = p + 2 + len;
        if (isSof(m) && q + 5 <= end) {
          out.height = d.getUint16(q + 1, false);
          out.width = d.getUint16(q + 3, false);
        }
        if (m === 0xE1 && !out._exif && q + 6 <= end &&
            d.getUint32(q, false) === 0x45786966 && d.getUint16(q + 4, false) === 0) {
          out._exif = true;
          var t = q + 6, le = d.getUint16(t, false) === 0x4949;
          if (d.getUint16(t + 2, le) === 42) {
            var ifd = t + d.getUint32(t + 4, le);
            if (ifd + 2 <= n) {
              var cnt = d.getUint16(ifd, le);
              for (var i = 0; i < cnt; i++) {
                var e = ifd + 2 + i * 12;
                if (e + 12 > n) break;
                if (d.getUint16(e, le) === 0x0112 && d.getUint16(e + 2, le) === 3) {
                  var v = d.getUint16(e + 8, le);
                  if (v >= 1 && v <= 8) out.orientation = v;
                  break;
                }
              }
            }
          }
        }
        p = end;
      }
      delete out._exif;
      return out;
    },
    /* 把「原始像素宽高 + EXIF 方向」转正所需 canvas 变换。m 是 setTransform 六参数，
       swap=90/270° 时输出画布宽高互换。矩阵取自 EXIF 规范的标准 8 方向表。 */
    uprightSpec: function (o, w, h) {
      var ori = ((o | 0) >= 1 && (o | 0) <= 8) ? (o | 0) : 1;
      var table = {
        1: [1, 0, 0, 1, 0, 0],
        2: [-1, 0, 0, 1, w, 0],
        3: [-1, 0, 0, -1, w, h],
        4: [1, 0, 0, -1, 0, h],
        5: [0, 1, 1, 0, 0, 0],
        6: [0, 1, -1, 0, h, 0],
        7: [0, -1, -1, 0, h, w],
        8: [0, -1, 1, 0, 0, w]
      };
      var swap = ori >= 5 && ori <= 8;
      return { m: table[ori], width: swap ? h : w, height: swap ? w : h, orientation: ori };
    },
    /* 浏览器是否已自动应用 EXIF：方向 6/8 会使宽高互换。
       原始 SOF 宽高与解码后宽高一致→没转正（需自己转）；互换→已转正（勿重复转）。 */
    browserAppliedExif: function (o, rawW, rawH, decW, decH) {
      if (!rawW || !rawH || !decW || !decH) return false;
      var needsSwap = (o === 5 || o === 6 || o === 7 || o === 8);
      if (!needsSwap) return false;   // 1/2/3/4 宽高不变，无法据尺寸判断，按未转正处理
      return Math.abs(decW - rawH) <= 1 && Math.abs(decH - rawW) <= 1;
    },
    qaMetrics: function (gray, w, h) {
      var n = w * h, i, luma = 0;
      for (i = 0; i < n; i++) luma += gray[i];
      var sm = this.qaDenoise(gray, w, h);
      return {
        sharp: Math.round(this.qaSharpness(sm, w, h)),
        luma: n ? Math.round(luma / n) : 0
      };
    },

    /* 判定：bad＝明显读不了（先给重拍机会，用户可坚持识别）；soft＝勉强能读（只提示不阻断）；
       good＝正常。原因文案在本地拼好，界面直接逐条显示，不用再解释。
       亮度已判「暗」时不再叠加「糊」：压暗本身就会把方差拉低，两个都报只会让人困惑。 */
    qaJudge: function (m) {
      var Q = { sharp: 60, sharpSoft: 130, luma: 70, lumaSoft: 95 };
      if (!m) return { level: 'good', ok: true, reasons: [], text: '' };
      var bad = [], soft = [], darkBad = m.luma < Q.luma;
      if (!darkBad) {
        if (m.sharp < Q.sharp) bad.push('照片偏糊，文字边缘发虚');
        else if (m.sharp < Q.sharpSoft) soft.push('照片略糊');
      }
      if (darkBad) bad.push('画面偏暗，字压不住纸');
      else if (m.luma < Q.lumaSoft) soft.push('画面偏暗');
      var level = bad.length ? 'bad' : (soft.length ? 'soft' : 'good');
      var reasons = bad.length ? bad : soft;
      return { level: level, ok: level !== 'bad', reasons: reasons, text: reasons.join('；') };
    },

    /* 录入前判断：题干归一化文本完全一致即视为同一道题（学科由知识点前缀隐含）。
     * 仅匹配已 captured 的错题，返回其 qid；不匹配返回 null。 */
    findExistingQuestion: function (stem, kp) {
      var norm = this.normalizeStem(stem);
      if (!norm) return null;
      var captured = {}, evs = this.state.events, id;
      for (var i = 0; i < evs.length; i++) if (evs[i].e === 'captured') captured[evs[i].qid] = true;
      var qs = this.state.questions;
      for (id in qs) {
        if (!qs.hasOwnProperty(id) || !captured[id]) continue;
        if (this.normalizeStem(qs[id].stem) === norm) return id;
      }
      return null;
    },

    /* 多题识别：从题干最前面提取题号（如 1. / (2) / 3、），用于选题页标识 */
  extractQNumber: function (s) {
    if (!s) return null;
    var m = String(s).match(/^\s*\(?(\d+)\s*[.、)）]/);
    return m ? m[1] : null;
  },

  /* 选题页标识：若每道题都能取到题号，则用题号（1 / 2 / 3）作标识；
     否则统一用题干前 8 个字（去空白、超出截断）。 */
  pickIdentifiers: function (qs) {
    var self = this;
    var nums = (qs || []).map(function (q) { return self.extractQNumber(q && q.stem); });
    var allNum = nums.length > 0 && nums.every(function (x) { return x !== null; });
    var labels = [];
    for (var i = 0; i < (qs || []).length; i++) {
      if (allNum) { labels.push(nums[i]); continue; }
      var t = String((qs[i] && qs[i].stem) || '').replace(/\s+/g, ' ').trim();
      labels.push(t.slice(0, 8) + (t.length > 8 ? '…' : ''));
    }
    return labels;
  },

  /* 不完整题过滤：识别结果里有些题拍得不完整（complete===false），
     这些题直接丢弃、不打扰用户，只展示能完整识别的。 */
  filterComplete: function (qs) {
    return (qs || []).filter(function (q) { return q && q.complete !== false; });
  },

  /* 训练题详情：形状与 questionDetail 一致，供专题视图列表复用 */
    practiceDetail: function (qid) {
      var q = this.questionById(qid);
      if (!q) return null;
      var evs = this.state.events, startedAt = 0, state = 'pending', i, ev;
      for (i = 0; i < evs.length; i++) {
        ev = evs[i];
        if (ev.qid !== qid) continue;
        if (ev.e === 'practice_started') startedAt = ev.t;
        else if (ev.e === 'practice_done') state = ev.ok ? 'ok' : 'ng';
      }
      var kpObj = this.kpById(q.kp);
      return {
        qid: qid, q: q, capturedAt: startedAt,
        subject: kpObj ? kpObj.id.split('.')[0] : 'MATH',
        grade: kpObj ? kpObj.grade : '', typeName: this.typeName(q.type),
        cause: null, sub: null, lecture: false,
        practiceOk: state === 'ok' ? 1 : 0,
        practiceNg: state === 'ng' ? 1 : 0,
        repeatCount: 0, repeatBand: '',
        retired: false, status: 'practice',
        causeLabel: state === 'ok' ? '训练·答对' : (state === 'ng' ? '训练·答错' : '训练·未作答'),
        isPractice: true, practiceState: state
      };
    },

    /* 知识点按自然日聚合：原始录入 / 训练答对 / 训练答错三段。
     * 原始错题按 captured.t 归日；训练题按 practice_started.t（生成日）归日，
     * 颜色取该题最终 practice_done.ok；已生成未作答的不计柱高，也不进 qids。 */
    kpDailySeries: function (kpId) {
      var evs = this.state.events, byDay = {}, practiceDay = {}, done = {}, i, ev;
      function day(d) {
        if (!byDay[d]) byDay[d] = { date: d, captured: 0, ok: 0, ng: 0, pending: 0, qids: [] };
        return byDay[d];
      }
      for (i = 0; i < evs.length; i++) {
        ev = evs[i];
        if (ev.kp !== kpId) continue;
        if (ev.e === 'captured') {
          var d = dayKey(ev.t);
          day(d).captured++;
          day(d).qids.push(ev.qid);
        } else if (ev.e === 'practice_started') practiceDay[ev.qid] = dayKey(ev.t);
        else if (ev.e === 'practice_done') done[ev.qid] = { ok: !!ev.ok, t: ev.t };
      }
      for (var qid in practiceDay) {
        var rec = done[qid];
        if (!rec) { day(practiceDay[qid]).pending++; continue; }
        day(practiceDay[qid])[rec.ok ? 'ok' : 'ng']++;
        day(practiceDay[qid]).qids.push(qid);
      }
      /* 老数据可能只有 done 没有 started，兜底按判定时间归日，不丢记录 */
      for (var dq in done) {
        if (practiceDay[dq]) continue;
        var fd = dayKey(done[dq].t);
        day(fd)[done[dq].ok ? 'ok' : 'ng']++;
        day(fd).qids.push(dq);
      }
      var out = [];
      for (var k in byDay) {
        var r = byDay[k];
        r.total = r.captured + r.ok + r.ng;
        if (r.total > 0) out.push(r);
      }
      out.sort(function (a, b) {
        var pa = a.date.split('-').map(Number), pb = b.date.split('-').map(Number);
        return pa[0] - pb[0] || pa[1] - pb[1] || pa[2] - pb[2];
      });
      return out;
    },

    /* ---------- 全局活跃热力图（近 N 周，按自然日聚合事件强度）----------
       纯本地派生、零云端、零 schema 变更：只读 state.events，不写任何字段。
       口径与 subjectOverview 保持一致：录入=captured；答对=practice_done.ok；
       答错=practice_done 未 ok。格子强度按当天事件条数分档，不按学习时长
       （事件流没有停留时间，不能凭空造分钟数）。 */
    activityByDay: function (options) {
      options = options || {};
      var evs = this.state.events, byDay = {}, i, ev, d;
      function slot(key) {
        if (!byDay[key]) byDay[key] = { date: key, captured: 0, ok: 0, ng: 0,
          quiz: 0, other: 0, total: 0 };
        return byDay[key];
      }
      for (i = 0; i < evs.length; i++) {
        ev = evs[i];
        if (!ev || typeof ev.t !== 'number') continue;
        d = dayKey(ev.t);
        var s = slot(d);
        if (ev.e === 'captured') s.captured++;
        else if (ev.e === 'practice_done') s[ev.ok ? 'ok' : 'ng']++;
        else if (ev.e === 'quiz_done') s.quiz++;
        else s.other++;
        s.total++;
      }
      var out = [];
      for (var k in byDay) out.push(byDay[k]);
      return out.sort(function (a, b) {
        var pa = a.date.split('-').map(Number), pb = b.date.split('-').map(Number);
        return pa[0] - pb[0] || pa[1] - pb[1] || pa[2] - pb[2];
      });
    },
    /* 强度分档 0–4，纯函数便于单测边界；阈值来自「一题一练」的日常量级。 */
    heatLevel: function (count, buckets) {
      var b = buckets || [2, 3, 5];
      var n = Math.max(0, Number(count) || 0);
      if (n <= 0) return 0;
      if (n < b[0]) return 1;
      if (n < b[1]) return 2;
      if (n < b[2]) return 3;
      return 4;
    },
    /* 把按日序列补成连续网格：从「今天」往前对齐到整周（周日为首列），
       最近 weeks 周、只到今天（未来日期不出现）。空日补零，供热力图按列渲染。 */
    heatmapGrid: function (days, weeks, now) {
      weeks = Math.max(1, Number(weeks) || 26);
      var N = new Date(typeof now === 'number' ? now : Date.now());
      N.setHours(0, 0, 0, 0);
      /* 终点=今天，起点=今天往前 (weeks*7-1) 天，再退到所在周的周日 */
      var span = weeks * 7;
      var end = new Date(N.getTime());
      var start = new Date(N.getTime() - (span - 1) * 86400000);
      var back = start.getDay(); // 0=周日
      start.setDate(start.getDate() - back);
      var map = {};
      (days || []).forEach(function (r) { map[r.date] = r; });
      var cells = [], cur = new Date(start.getTime()), max = 0;
      /* 用本地日期字符串比较，避免跨时区/夏令时把 dayKey 算错 */
      function keyOf(dt) {
        return dt.getFullYear() + '-' + (dt.getMonth() + 1) + '-' + dt.getDate();
      }
      var todayKey = keyOf(N);
      /* 用毫秒比较终止条件：dayKey 是 YYYY-M-D（不补零），字符串比较会把
         2026-11-9 排在 2026-11-24 之后，导致循环提前退出、网格全空。 */
      var endMs = N.getTime();
      while (cur.getTime() <= endMs) {
        var key = keyOf(cur);
        var rec = map[key] || { date: key, captured: 0, ok: 0, ng: 0, quiz: 0, other: 0, total: 0 };
        if (rec.total > max) max = rec.total;
        cells.push(rec);
        cur.setDate(cur.getDate() + 1);
      }
      return { cells: cells, max: max, weeks: weeks, today: todayKey };
    },
    /* 热力图自适应周数：格子保持 13px 可点尺寸不缩小，只按可用宽度减少周数，
       让窄屏一屏就能放下（无需横向滑动才算看到最新日期）。fit−1 预留「整周对齐」
       可能多出的一列；下限 8 周、上限 26 周。 */
    heatmapWeeksForWidth: function (availWidth, cell, gap, left, rightPad) {
      cell = Number(cell) || 13;
      gap = (gap == null) ? 3 : Number(gap);
      left = Number(left) || 22;
      rightPad = rightPad || 4;
      var aw = Number(availWidth);
      if (!isFinite(aw) || aw <= 0) return 26;
      var fit = Math.floor((aw - left - rightPad) / (cell + gap));
      return Math.max(8, Math.min(26, fit - 1));
    },
    /* 连续天数 / 最长连续 / 活跃天数：给热力图旁的小结，口径只认 total>0 的自然日。 */
    streakStats: function (days, now) {
      var active = {};
      (days || []).forEach(function (r) { if (r.total > 0) active[r.date] = true; });
      var N = new Date(typeof now === 'number' ? now : Date.now());
      N.setHours(0, 0, 0, 0);
      function keyOf(dt) {
        return dt.getFullYear() + '-' + (dt.getMonth() + 1) + '-' + dt.getDate();
      }
      var cur = new Date(N.getTime()), streak = 0;
      /* 今天没记录则从昨天起算，避免「还没学今天」把昨天的连续清零 */
      if (!active[keyOf(cur)]) cur.setDate(cur.getDate() - 1);
      while (active[keyOf(cur)]) { streak++; cur.setDate(cur.getDate() - 1); }
      var longest = 0, run = 0, keys = Object.keys(active).sort();
      /* dayKey 是 YYYY-M-D 不补零，字符串排序会把 11-9 排到 11-24 后；
         先按真实毫秒排序，再按「与前一天是否相邻」累计连续段。 */
      function msOf(key) {
        var p = key.split('-').map(Number);
        return new Date(p[0], p[1] - 1, p[2]).getTime();
      }
      keys.sort(function (a, b) { return msOf(a) - msOf(b); });
      keys.forEach(function (k, i) {
        var contiguous = i > 0 && msOf(k) - msOf(keys[i - 1]) === 86400000;
        run = contiguous ? run + 1 : 1;
        if (run > longest) longest = run;
      });
      return { current: streak, longest: longest, activeDays: keys.length };
    },

    /* 学科归属：与错题本 questionDetail 同口径——captured.subject 优先，
     * 老数据兜底 kp 前缀，都没有才算数学。 */
    subjectOf: function (kp, evSubject) {
      if (evSubject) return evSubject;
      if (kp) return String(kp).split('.')[0];
      return 'MATH';
    },

    /* 错因聚合公用：给定录入题 qid 集合，按最新 cause_tagged 聚合。
     * 知识点饼图与学科饼图共用此函数，保证两处口径不会漂移。
     * 只统计拍录的原始错题（训练题没有错因标签，硬并入会失真）；
     * 自定义标签归入「其他（自定义）」；已移除的历史标签仍如实成块。 */
    _causePieFromQids: function (capturedQids) {
      var evs = this.state.events, lastCause = {}, i, ev;
      for (i = 0; i < evs.length; i++) {
        ev = evs[i];
        if (ev.e === 'cause_tagged') lastCause[ev.qid] = ev.cause;
      }
      var counts = {}, total = 0;
      for (var qid in capturedQids) {
        if (!capturedQids[qid]) continue;
        var c = lastCause[qid] || 'untagged';
        counts[c] = (counts[c] || 0) + 1;
        total++;
      }
      var order = D.CAUSES.map(function (x) { return x.id; })
        .concat(['untagged']).concat(Object.keys(D.LEGACY_CAUSE_NAMES));
      var out = [];
      order.forEach(function (id) {
        var n = counts[id] || 0;
        if (!n) return;
        var c = ZD.causeById(id);
        out.push({
          id: id, count: n,
          name: c ? c.name : (id === 'untagged' ? '未选错因' : (D.LEGACY_CAUSE_NAMES[id] || id)),
          color: D.CAUSE_COLORS[id] || '#888780',
          percent: Math.round(n / total * 100)
        });
        delete counts[id];
      });
      Object.keys(counts).forEach(function (id) {
        if (!counts[id]) return;
        out.push({ id: id, name: D.LEGACY_CAUSE_NAMES[id] || id, count: counts[id],
          color: '#888780', percent: Math.round(counts[id] / total * 100) });
      });
      return { total: total, parts: out };
    },

    /* 知识点错因构成 */
    kpCausePie: function (kpId) {
      var evs = this.state.events, capturedQids = {}, i, ev;
      for (i = 0; i < evs.length; i++) {
        ev = evs[i];
        if (ev.e === 'captured' && ev.kp === kpId) capturedQids[ev.qid] = true;
      }
      return this._causePieFromQids(capturedQids);
    },

    /* 学科总览（学情首屏学科卡片）：知识点数 + 录题/三档/练习 + 错因饼图。
     * 三档口径（用户拍板）：按题判定、相加＝录入总数——
     *   答对过＝已解决，练过但没答对＝进行中，从没练过＝未解决。
     * 练习生成的是同 kp 的变式题（qid 独立），故按 kp 把练习结果归回该 kp 下的录入题；
     * 这是现有数据能支撑、且与错题本「知识点出栈」同族的口径，不新造字段。 */
    subjectOverview: function (subjectId) {
      var self = this, evs = this.state.events, i, ev, qid, kp;
      var capturedQids = {}, qKp = {}, practiceOk = {}, practiceAny = {};
      for (i = 0; i < evs.length; i++) {
        ev = evs[i];
        if (ev.e === 'captured') {
          if (self.subjectOf(ev.kp, ev.subject) === subjectId && !capturedQids[ev.qid]) {
            capturedQids[ev.qid] = true;
            qKp[ev.qid] = ev.kp;
          }
        } else if (ev.e === 'practice_done') {
          if (ev.ok) practiceOk[ev.kp] = true;
          practiceAny[ev.kp] = true;
        }
      }
      var solved = 0, doing = 0, unsolved = 0;
      for (qid in capturedQids) {
        kp = qKp[qid];
        if (practiceOk[kp]) solved++;
        else if (practiceAny[kp]) doing++;
        else unsolved++;
      }
      var kpCount = 0;
      for (i = 0; i < D.KNOWLEDGE.length; i++)
        if (D.KNOWLEDGE[i].id.indexOf(subjectId + '.') === 0) kpCount++;
      /* 内置细叶计入本学科知识点总数（与学情第②层列表一致） */
      var leaves = D.KP_LEAVES || [];
      for (i = 0; i < leaves.length; i++)
        if (leaves[i].id.indexOf(subjectId + '.') === 0) kpCount++;
      /* 自建真知识点计入本学科知识点总数（与学情第②层列表口径一致） */
      var ext = this.state.knowledgeExt || [];
      for (i = 0; i < ext.length; i++) if (ext[i].subject === subjectId) kpCount++;
      var practice = 0;
      for (i = 0; i < evs.length; i++)
        if (evs[i].e === 'practice_done' && self.subjectOf(evs[i].kp) === subjectId) practice++;
      return {
        kpCount: kpCount, captured: Object.keys(capturedQids).length,
        solved: solved, doing: doing, unsolved: unsolved, practice: practice,
        causePie: self._causePieFromQids(capturedQids)
      };
    },

    /* 单题详情：capturedAt / 错因 / 练习记录 / 状态 / 学段 / 同类次数 */
    questionDetail: function (qid) {
      var q = this.questionById(qid);
      if (!q) return null;
      var evs = this.state.events, cause = null, sub = null, lecture = false,
          practiceOk = 0, practiceNg = 0, capturedAt = 0, subject = 'MATH', myAnswer = null, recordedAgain = 0;
      for (var i = 0; i < evs.length; i++) {
        var ev = evs[i];
        if (ev.qid !== qid) continue;
        if (ev.e === 'captured') {
          capturedAt = ev.t;
          if (ev.subject) subject = ev.subject;
          if (ev.myAnswer !== undefined) myAnswer = ev.myAnswer;
        }
        else if (ev.e === 'cause_tagged') { cause = ev.cause; sub = ev.sub || null; }
        else if (ev.e === 'lecture_shown') lecture = true;
        else if (ev.e === 'practice_done') { if (ev.ok) practiceOk++; else practiceNg++; }
        else if (ev.e === 'recorded_again') recordedAgain++;
      }
      var retiredKps = this.retiredKps();
      var kpObj = this.kpById(q.kp);
      var counts = this.repeatCounts();
      var repeatCount = counts[q.kp + '|' + (cause || 'untagged')] || 1;
      var det = {
        qid: qid, q: q, capturedAt: capturedAt, subject: subject,
        grade: kpObj ? kpObj.grade : '',
        typeName: this.typeName(q.type),
        cause: cause, sub: sub, lecture: lecture,
        practiceOk: practiceOk, practiceNg: practiceNg,
        repeatCount: repeatCount, repeatBand: this.repeatBand(repeatCount),
        retired: retiredKps.indexOf(q.kp) >= 0,
        status: cause ? (retiredKps.indexOf(q.kp) >= 0 ? 'retired' : 'active') : 'untagged',
        errorCount: 1 + recordedAgain,
        myAnswer: myAnswer || '',
        photo: this.getAnswerPhoto(qid),
        priority: this.isPriority(qid),
        stats: this.qStats(qid)
      };
      det.needsPhoto = !det.myAnswer && !det.photo;
      det.causeLabel = this.causeLabel(det);
      det.kpLabel = this.kpLabel(q);
      return det;
    },

    /* 出栈知识点：同一 kp 两次连续 practice_done(ok) 且间隔 ≥7 天 */
    retiredKps: function () {
      var byKp = {}, out = [], evs = this.state.events;
      for (var i = 0; i < evs.length; i++) {
        var ev = evs[i];
        if (ev.e === 'practice_done' && ev.ok) {
          if (!byKp[ev.kp]) byKp[ev.kp] = [];
          byKp[ev.kp].push(ev.t);
        }
      }
      for (var kp in byKp) {
        var ts = byKp[kp].sort(function (a, b) { return a - b; });
        for (var j = 1; j < ts.length; j++) {
          if (ts[j] - ts[j - 1] >= RETIRE_GAP_DAYS * DAY) { out.push(kp); break; }
        }
      }
      return out;
    },

    /* 知识点三档状态：无记录 / 错过1次 / 错过2次及以上（不评判，只展示） */
    kpStatus: function () {
      var cnt = {}, evs = this.state.events;
      for (var i = 0; i < evs.length; i++) {
        if (evs[i].e === 'captured') cnt[evs[i].kp] = (cnt[evs[i].kp] || 0) + 1;
      }
      var retired = this.retiredKps();
      var map = {};
      function put(kp) {
        var n = cnt[kp.id] || 0;
        map[kp.id] = {
          count: n,
          retired: retired.indexOf(kp.id) >= 0,
          label: n === 0 ? '无记录' : (n === 1 ? '错过 1 次' : '错过 ' + n + ' 次')
        };
      }
      for (var j = 0; j < D.KNOWLEDGE.length; j++) put(D.KNOWLEDGE[j]);
      /* 内置细叶同样进三档状态：选中它录入后，学情第②层才看得到它的错题次数 */
      var leaves = D.KP_LEAVES || [];
      for (var f = 0; f < leaves.length; f++) put(leaves[f]);
      /* 自建真知识点同样进三档状态，学情第②层才看得到它的错题次数 */
      var ext = this.state.knowledgeExt || [];
      for (var k = 0; k < ext.length; k++) put(ext[k]);
      return map;
    },

    /* 知识点时间线（该知识点全部相关事件，按时间正序） */
    kpTimeline: function (kpId) {
      var evs = this.state.events, out = [];
      for (var i = 0; i < evs.length; i++) {
        var ev = evs[i];
        if (ev.kp !== kpId) continue;
        if (ev.e === 'captured') out.push({ t: ev.t, text: '录入错题', qid: ev.qid });
        else if (ev.e === 'practice_done') out.push({ t: ev.t, text: ev.ok ? '练习：写对关键一步' : '练习：关键一步没写对', qid: ev.qid });
        else if (ev.e === 'retired') out.push({ t: ev.t, text: '这个点当前不用再练了', qid: null });
      }
      out.sort(function (a, b) { return a.t - b.t; });
      return out;
    },

    /* 首页小字统计（只描述，不评判） */
    homeStats: function () {
      var evs = this.state.events, monthStart = new Date();
      monthStart = new Date(monthStart.getFullYear(), monthStart.getMonth(), 1).getTime();
      var month = 0, total = 0, solvedQids = {}, seen = {};
      for (var i = 0; i < evs.length; i++) {
        var ev = evs[i];
        if (ev.e === 'captured') {
          total++;
          if (!seen[ev.qid]) seen[ev.qid] = true;
          if (ev.t >= monthStart) month++;
        } else if (ev.e === 'practice_done' && ev.ok) {
          solvedQids[ev.qid] = true;
        }
      }
      var solved = 0;
      for (var qid in solvedQids) solved++;
      return { month: month, solved: solved, total: total };
    },

    /* 关键一步判分（确定性规则：解答题按 keyPoints 命中数，其余按 keyStep.kw）
       防御：kw 必须是数组才读 length，否则老数据/云端出题缺字段会抛异常，提交看起来「没反应」 */
    gradeKeyStep: function (q, text) {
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
        return { ok: hits.length >= need, hits: hits, noRubric: !hasRubric, detail: '命中 ' + hits.length + '/' + q.keyPoints.length + ' 个得分点' };
      }
      var ks = (q.keyStep && Array.isArray(q.keyStep.kw)) ? q.keyStep : { kw: [] };
      for (var m = 0; m < ks.kw.length; m++) {
        if (text.indexOf(ks.kw[m]) >= 0) { hits.push(ks.kw[m]); break; }
      }
      return {
        ok: hits.length > 0,
        hits: hits,
        noRubric: ks.kw.length === 0,
        detail: hits.length ? '写到了关键一步' : '没写到关键一步'
      };
    },

    /* 练习判分后调用：记录事件 + 满足出栈条件则落 retired 事件 */
    recordPractice: function (qid, ok, text) {
      var q = this.questionById(qid);
      if (!q) return null;
      this.append('practice_done', { qid: qid, kp: q.kp, ok: ok, text: text });
      var retiredNow = false;
      if (ok && this.retiredKps().indexOf(q.kp) >= 0 && !this.isRetiredRecorded(q.kp)) {
        this.append('retired', { kp: q.kp, qids: [qid] });
        retiredNow = true;
      }
      return { retiredNow: retiredNow };
    },
    isRetiredRecorded: function (kpId) {
      var evs = this.state.events;
      for (var i = 0; i < evs.length; i++)
        if (evs[i].e === 'retired' && evs[i].kp === kpId) return true;
      return false;
    },

    /* 测验：按阶段选题（高一子集，选择/多选优先），n 道。
       带星（优先组题序列）的用户错题加权优先：符合阶段与题型的先入，
       最多占 n-1 道，至少留 1 道普通题；同源题按题干去重，不独占整场。 */
    pickQuiz: function (grades, n) {
      var i, q, kp, star = [], usedStem = {}, self = this;
      this.priorityQids().forEach(function (qid) {
        var sq = self.state.questions[qid];
        if (!sq || (sq.type !== '选择' && sq.type !== '多选')) return;
        kp = self.kpById(sq.kp);
        if (!kp || grades.indexOf(kp.grade) < 0) return;
        star.push(sq); usedStem[sq.stem] = true;
      });
      var pool = [];
      for (i = 0; i < D.QUESTIONS.length; i++) {
        q = D.QUESTIONS[i];
        kp = this.kpById(q.kp);
        if (kp && grades.indexOf(kp.grade) >= 0 &&
            (q.type === '选择' || q.type === '多选') && !usedStem[q.stem]) pool.push(q);
      }
      /* 洗牌 */
      for (i = pool.length - 1; i > 0; i--) {
        var r = Math.floor(Math.random() * (i + 1));
        var tmp = pool[i]; pool[i] = pool[r]; pool[r] = tmp;
      }
      var take = Math.min(star.length, Math.max(0, n - 1));
      return star.slice(0, take).concat(pool).slice(0, n);
    },

    /* ---------------- 导出 / 导入 / 清空 ---------------- */
    exportJSON: function () {
      return JSON.stringify({ app: 'zhidian', exportedAt: new Date().toISOString(), state: this.state }, null, 2);
    },
    importJSON: function (text) {
      var obj;
      try { obj = JSON.parse(text); } catch (e) { return { ok: false, error: '不是有效的 JSON' }; }
      var st = obj && obj.state ? obj.state : obj;
      if (!st || !Array.isArray(st.events)) return { ok: false, error: '缺少 events 字段，不是知点备份' };
      this.state = normalizeState(st);
      this.save();
      return { ok: true, events: st.events.length, questions: Object.keys(st.questions || {}).length };
    },
    resetBlank: function () {
      var p = this.state.profile, s = this.state.settings,
          cc = this.state.customCauses || [], ck = this.state.customKps || [],
          ke = this.state.knowledgeExt || [];
      this.state = defaultState();
      this.state.profile = p;
      this.state.settings = s;
      this.state.customCauses = cc; // 标签库是设置类元数据，清空学习痕迹时保留
      this.state.customKps = ck;    // 知识点说法库同理保留
      this.state.knowledgeExt = ke; // 自建知识点是定义（非学习痕迹），清空时保留
      this.save();
    }
  };

  window.ZD = ZD;
})();
