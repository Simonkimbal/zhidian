const theme = require('../../utils/theme');
const store = require('../../utils/store');
const cropUtil = require('../../utils/crop');
const model = require('../../utils/model');
const reflowLib = require('../../utils/reflow');

/* 与网页版同一模型：拍错题是一个工作台，切图 / 识别 / 选题 / 确认 / 结果都是同一界面内的浮层阶段，
 * 不 navigateTo 新页面（网页版 showView('crop') 且 backStack=[]）。
 * 阶段：entry 入口 → gate 切图浮层 → scan 识别中 → pick 多题选题 → result 确认 → fail 失败卡。
 * 多题只在「裁切内容」识别出 >1 题时触发；原始整页多题不触发（本链路只对裁切图识别）。 */
const S = { ENTRY: 'entry', GATE: 'gate', SCAN: 'scan', PICK: 'pick', RESULT: 'result', FAIL: 'fail' };

function stripNo(stem) {
  return String(stem || '').replace(/^\s*[（(]?\d{1,3}\s*[.、)）．][ \t]*/, '').replace(/\s+/g, ' ').trim();
}
function shortOf(stem) {
  const body = stripNo(stem);
  return body.slice(0, 10) + (body.length > 10 ? '…' : '');
}

Page({
  data: {
    themeStyle: theme.rootStyle(),
    stage: S.ENTRY,
    manualStem: '',
    mode: 'guest', aiReady: false,
    // 原图 / 切图
    src: '', figure: '', preview: '',
    // 初始切线内缩 3%：贴边时点选线容易带动浮层滚动，留出可点击余量
    y0: 3, y1: 97, y1Bottom: 3, imgH: 700,
    busy: false,
    // 识别
    scanHint: '正在识别你框出的这道题…',
    // 多题选题
    pickList: [], pickTitle: '', pickCount: 0,
    // 当前确认的题
    q: null, analysisOpen: false,
    answerRefreshing: false, answerHint: '', answerEngine: '',
    causeBtns: [], cause: '', causeSubs: [], customCause: '', showCustom: false,
    // 知识点分层树
    subjects: [], subjectNames: [], subjectIndex: 0,
    kpFlat: [], kpExpanded: {}, kpSelected: '', kpLabel: '',
    showKpCreate: false, kpCreateParent: '', kpCreateName: '',
    // 批处理（逐条录入）
    batchMode: false, batchTotal: 0, batchDone: 0,
    fail: null,
  },

  async onLoad(options) {
    this.setData({ themeStyle: theme.rootStyle() });
    const app = getApp();
    await app.ready();
    const subjects = (store.D.SUBJECTS || []).filter(function (s) { return s.active !== false; });
    this.setData({
      mode: app.globalData.mode,
      aiReady: app.globalData.aiReady,
      subjects,
      subjectNames: subjects.map(function (s) { return s.name; }),
      causeBtns: (store.D.CAUSES || []).map(function (c) { return { id: c.id, name: c.name }; }),
    });
    const auto = options.auto || wx.getStorageSync('zd_capture_auto') || '';
    wx.removeStorageSync('zd_capture_auto');
    const src = wx.getStorageSync('zd_crop_source') || '';
    const figure = wx.getStorageSync('zd_crop_result') || '';
    if (auto === 'result' && figure) {
      this.setData({ src: src || figure, figure }, () => {
        this.setData({ stage: S.SCAN }, () => this.runRecognize());
      });
    } else if (auto === 'camera' || auto === 'album') {
      this.pick(auto);
    } else if (src) {
      this.openGate(src);
    }
  },

  onShow() {
    this.setData({ themeStyle: theme.rootStyle(), aiReady: getApp().globalData.aiReady });
  },

  noop() {},

  // ---------- 入口 ----------
  takePhoto() { this.pick('camera'); },
  chooseAlbum() { this.pick('album'); },
  pick(source) {
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sourceType: [source],
      success: (res) => {
        const f = res.tempFiles && res.tempFiles[0];
        if (!f) return;
        this.openGate(f.tempFilePath);
      },
    });
  },
  onStemInput(e) { this.setData({ manualStem: e.detail.value }); },
  useManual() {
    const stem = (this.data.manualStem || '').trim();
    if (!stem) { wx.showToast({ title: '请输入题干', icon: 'none' }); return; }
    const q = {
      id: null, kp: 'MATH.H1.ALG.001', subject: 'MATH', type: '选择',
      stem, options: [], answer: '', turn: '', analysis: '',
      hints: [], keyStep: { prompt: '关键一步', kw: [] }, source: '手动录入',
    };
    wx.setStorageSync('zd_pending_questions', [q]);
    wx.navigateTo({ url: '/pages/confirm/confirm' });
  },

  // ---------- 切图浮层（零云端调用） ----------
  openGate(src) {
    wx.setStorageSync('zd_crop_original', src);
    wx.setStorageSync('zd_crop_source', src);
    this.setData({
      stage: S.GATE, src, figure: '', preview: '',
      y0: 3, y1: 97, y1Bottom: 3, busy: false, q: null, fail: null,
      cause: '', causeSubs: [], customCause: '', showCustom: false, analysisOpen: false,
      answerRefreshing: false, answerHint: '', answerEngine: '',
      batchMode: false, batchTotal: 0, batchDone: 0, pickList: [],
    }, () => {
      this._recalcHeight(src);
      this._makePreview();
      setTimeout(() => { if (!this.data.preview) this._makePreview(); }, 150);
    });
  },
  closeGate() { this.setData({ stage: S.ENTRY }); },

  _canvas(cb) {
    if (this._cv) return cb(this._cv);
    wx.createSelectorQuery().in(this).select('#workbenchCanvas').fields({ node: true, size: true }).exec((res) => {
      if (res && res[0] && res[0].node) { this._cv = res[0].node; cb(this._cv); }
      else cb(null);
    });
  },
  _recalcHeight(path) {
    cropUtil.imageInfo(path).then((info) => {
      const h = Math.round(702 * info.height / info.width);
      this.setData({ imgH: Math.max(300, h) });
    }).catch(() => {});
  },
  _makePreview() {
    if (!this.data.src) return;
    const self = this;
    this._canvas(function (cv) {
      if (!cv) return;
      cropUtil.cropRange(self.data.src, { y0: self.data.y0 / 100, y1: self.data.y1 / 100 }, cv, { maxSide: 900, quality: 0.8 })
        .then(function (r) { self.setData({ preview: r.path }); })
        .catch(function () { self.setData({ preview: self.data.src }); });
    });
  },
  _schedulePreview() {
    if (this._previewTimer) clearTimeout(this._previewTimer);
    this._previewTimer = setTimeout(() => this._makePreview(), 120);
  },

  onLineStart(e) { this._dragLine = e.currentTarget.dataset.line || 'top'; },
  onLineMove(e) {
    const which = this._dragLine || e.currentTarget.dataset.line || 'top';
    if (!e.touches || !e.touches[0]) return;
    wx.createSelectorQuery().in(this).select('#cropStage').boundingClientRect((r) => {
      if (!r) return;
      let pct = (e.touches[0].clientY - r.top) / r.height * 100;
      pct = Math.max(0, Math.min(100, pct));
      if (which === 'top') {
        pct = Math.min(pct, this.data.y1 - 3);
        this.setData({ y0: pct }, () => this._schedulePreview());
      } else {
        pct = Math.max(pct, this.data.y0 + 3);
        this.setData({ y1: pct, y1Bottom: 100 - pct }, () => this._schedulePreview());
      }
    }).exec();
  },
  onLineEnd() { this._dragLine = null; this._makePreview(); },
  onTapStage(e) {
    const pt = (e.changedTouches && e.changedTouches[0]) || (e.touches && e.touches[0]);
    if (!pt) return;
    wx.createSelectorQuery().in(this).select('#cropStage').boundingClientRect((r) => {
      if (!r) return;
      const pct = Math.max(0, Math.min(100, (pt.clientY - r.top) / r.height * 100));
      const nearTop = Math.abs(pct - this.data.y0) <= Math.abs(pct - this.data.y1);
      if (nearTop) this.setData({ y0: Math.min(pct, this.data.y1 - 3) }, () => this._makePreview());
      else {
        const y1 = Math.max(pct, this.data.y0 + 3);
        this.setData({ y1, y1Bottom: 100 - y1 }, () => this._makePreview());
      }
    }).exec();
  },
  resetRange() { this.setData({ y0: 3, y1: 97, y1Bottom: 3 }, () => this._makePreview()); },

  zoomImage() { wx.previewImage({ current: this.data.src, urls: [this.data.src] }); },
  zoomPreview() { if (this.data.preview) wx.previewImage({ current: this.data.preview, urls: [this.data.preview] }); },

  rotate(dir) {
    if (this.data.busy || !this.data.src) return;
    const before = this.data.src;
    this.setData({ busy: true });
    const self = this;
    this._canvas(function (cv) {
      if (!cv) { self.setData({ busy: false }); wx.showToast({ title: '画布未就绪', icon: 'none' }); return; }
      cropUtil.rotate(before, dir, cv).then(function (p) {
        return cropUtil.imageInfo(p).then(function () { return p; });
      }).then(function (p) {
        self.setData({ src: p, busy: false, preview: '' }, function () {
          self._recalcHeight(p);
          self.resetRange();
        });
      }).catch(function () {
        self.setData({ src: before, busy: false, preview: '' }, function () {
          self._recalcHeight(before);
          self._makePreview();
        });
        wx.showToast({ title: '旋转未成功，已恢复原图', icon: 'none' });
      });
    });
  },
  rotateLeft() { this.rotate(-1); },
  rotateRight() { this.rotate(1); },
  retake() { this.pick('camera'); },
  album() { this.pick('album'); },

  // ---------- 确认切图 → 才送 AI（本轮唯一送识别的图） ----------
  recognize() {
    if (this.data.busy || !this.data.src) return;
    this.setData({ busy: true });
    const self = this;
    this._canvas(function (cv) {
      if (!cv) { self.setData({ busy: false }); wx.showToast({ title: '画布未就绪，请重试', icon: 'none' }); return; }
      cropUtil.cropRange(self.data.src, { y0: self.data.y0 / 100, y1: self.data.y1 / 100 }, cv, { maxSide: 2048, quality: 0.82 })
        .then(function (r) {
          wx.setStorageSync('zd_crop_result', r.path);
          wx.setStorageSync('zd_crop_full', self.data.src);
          self.setData({
            figure: r.path, busy: false, stage: S.SCAN,
            scanHint: '正在识别你框出的题…', fail: null,
          }, () => self.runRecognize());
        })
        .catch(function (e) {
          const fallback = self.data.preview || '';
          if (fallback) {
            wx.setStorageSync('zd_crop_result', fallback);
            wx.setStorageSync('zd_crop_full', self.data.src);
            self.setData({ figure: fallback, busy: false, stage: S.SCAN }, () => {
              wx.showToast({ title: '已用核对过的预览图识别', icon: 'none' });
              self.runRecognize();
            });
          } else {
            self.setData({ busy: false });
            self.showFail('切图未成功', '没能完整切出题目，请重新拖线框选后再识别。',
              (e && e.message) || '', 'content');
          }
        });
    });
  },

  // ---------- 识别（同一工作台内的 scan 阶段） ----------
  async runRecognize() {
    if (!this.data.figure) { this.showFail('没有拿到题图', '请重新拍照后切图。', '', 'unknown'); return; }
    this.setData({ stage: S.SCAN, scanHint: '正在识别题干…', fail: null, busy: true });
    try {
      let detected;
      try {
        detected = await model.recognizeImage(this.data.figure, {
          onModel: (id, i, total) => {
            this.setData({ scanHint: '正在识别题干…（模型 ' + i + '/' + total + '：' + id + '）' });
          },
        });
      } catch (e) {
        if (!this.data.aiReady) detected = this.demoDetect();
        else throw e;
      }
      // 乱码兜底：链内已把乱码判为该模型失败并换模型；这里对每一题再判一次，
      // 仍乱码自动再次识别（最多 2 次），绝不把乱码展示给用户。
      const badOf = () => !detected || !detected.length || detected.some(function (x) { return model.recognitionGarbage(x); });
      let bad = badOf();
      let retries = 0;
      while (bad && retries < 2 && this.data.aiReady) {
        retries++;
        this.setData({ scanHint: '识别结果有乱码，正在重新识别（第 ' + retries + ' 次）…' });
        try {
          detected = await model.recognizeImage(this.data.figure, {
            onModel: (id, i, total) => {
              this.setData({ scanHint: '重新识别中…（模型 ' + i + '/' + total + '）' });
            },
          });
          bad = badOf();
        } catch (e) { bad = false; throw e; }
      }
      if (bad) throw new Error('识别出的题干疑似乱码，已重新识别仍未恢复');
      const gate = model.reflowGate;
      // 逐题归一化：识别阶段答案留空（以图为准），再由求解补全
      let list = (detected || []).map(function (raw, i) {
        let q = gate.normalizeDetected(raw, { sourcePlatform: 'workbuddy' }) || Object.assign({}, raw);
        q.no = String(raw.no || i + 1);
        q.annotations = gate.sanitizeAnnotations(q, q.stem || '');
        q.figurePath = this.data.figure;
        q.source = '拍照识别';
        return q;
      }, this).filter(function (q) { return q && q.stem; });
      if (!list.length) throw new Error('没有识别到有效题目');
      this._questions = list;

      // 裁切内容含多题（>1）：进入选题页，按题号逐条确认录入；只在裁切图内触发
      if (list.length > 1) {
        const picks = list.map(function (q, i) {
          return { index: i, no: q.no || String(i + 1), preview: shortOf(q.stem), selected: i === 0 };
        });
        this.setData({
          stage: S.PICK, busy: false,
          pickList: picks,
          pickTitle: '框选范围内识别出 ' + list.length + ' 道题，选要录入的（可多选）',
          pickCount: 1,
        });
        return;
      }
      // 单题：直接进入确认
      await this._prepareOne(list[0], false);
    } catch (e) {
      const kind = (model.errorKind && model.errorKind(e)) ||
        (reflowLib.classifyFailure && reflowLib.classifyFailure(e)) || 'unknown';
      let copy = reflowLib.FAILURE_COPY[kind] || reflowLib.FAILURE_COPY.unknown;
      const tried = e && e.triedModels;
      const triedText = Array.isArray(tried) && tried.length ? '已尝试模型：' + tried.join(' → ') : '';
      if (kind === 'customAuth') {
        copy = '自带 AI 的 API Key 无效或没有权限访问该模型。请到设置页检查 Key 与文本模型；这个问题换模型或登录 WorkBuddy 都解决不了。';
      } else if (kind === 'customDomain') {
        copy = '小程序不能请求未登记的域名。请把自带 AI 的 API 地址加入小程序后台的 request 合法域名，或在设置页改用预设平台。';
      } else if (kind === 'timeout') {
        copy = 'AI 在 ' + (model.CHAT_TIMEOUT / 1000) + ' 秒内没有返回。' +
          (triedText ? triedText + '。' : '') + '建议重拍一张清楚的题。本次没有用模拟样例代替。';
      } else if (triedText) {
        copy = copy + ' ' + triedText + '。';
      }
      this.showFail('没能取到题目', copy, (e && e.message) || String(e), kind);
    }
  },

  // ---------- 多题选题：题号徽标 + 前 10 字预览，多选，逐条录入 ----------
  togglePick(e) {
    const i = Number(e.currentTarget.dataset.index);
    const picks = this.data.pickList.map(function (p) {
      return Object.assign({}, p, { selected: p.index === i ? !p.selected : p.selected });
    });
    const n = picks.filter(function (p) { return p.selected; }).length;
    this.setData({ pickList: picks, pickCount: n });
  },
  pickAll() {
    const on = this.data.pickCount !== this.data.pickList.length;
    const picks = this.data.pickList.map(function (p) { return Object.assign({}, p, { selected: on }); });
    this.setData({ pickList: picks, pickCount: on ? picks.length : 0 });
  },
  async confirmPicks() {
    const chosen = this.data.pickList.filter(function (p) { return p.selected; }).map(function (p) { return p.index; });
    if (!chosen.length) { wx.showToast({ title: '请至少选一道题', icon: 'none' }); return; }
    const self = this;
    this._batchList = chosen.map(function (i) { return self._questions[i]; });
    this._batchIdx = 0;
    this.setData({ batchMode: true, batchTotal: this._batchList.length, batchDone: 0 });
    await this._prepareOne(this._batchList[0], true);
  },

  // ---------- 单题确认：带图求解 + 恢复知识点分层树 + 错因 ----------
  async _prepareOne(q, batch) {
    this.setData({ scanHint: '正在求解这道题…', stage: S.SCAN, busy: true, fail: null,
      answerHint: '', answerEngine: '', answerRefreshing: false });
    let cands = [];
    if (this.data.aiReady) {
      try { cands = await model.aiCandidates(); } catch (e) { cands = []; }
    }
    this._answerCandidates = cands;
    let sol = null;
    if (this.data.aiReady) {
      // 网页版实测定论：带图题只传文字 0/3 全错，带原卷图 6/6。求解必须带题面原卷图。
      try { sol = await model.answer(q, this.data.figure); } catch (e) { /* 求解失败不影响转录呈现 */ }
    } else {
      sol = this.demoSolution(q);
    }
    if (sol) {
      // 最后一道闸门：任何乱码答案都不呈现、不入库，只提示用户点「刷新答案」换 AI。
      const bad = model.answerGarbled(sol);
      if (bad) {
        this.setData({ answerHint: '答案返回' + bad + '，已拦截。请点右上角「刷新答案」换 AI 重试。' });
      } else {
        q.answer = sol.answer || '';
        q.turn = sol.turn || '';
        q.analysis = sol.analysis || '';
        const used = sol._ai;
        let cursor = -1;
        if (used) {
          for (let i = 0; i < cands.length; i++) {
            if (cands[i].engine === used.engine && cands[i].model === used.model) { cursor = i; break; }
          }
          let label = used.engine === 'custom' ? '自带 AI' : 'WorkBuddy';
          if (cursor >= 0) label = cands[cursor].label;
          else label += ' · ' + (used.model || '');
          this.setData({ answerEngine: label });
        }
        this._answerCursor = cursor >= 0 ? cursor : (cands.length ? 0 : -1);
      }
    } else if (this.data.aiReady && !this.data.answerHint) {
      this.setData({ answerHint: '这次没取到答案，可点右上角「刷新答案」换 AI 重试。' });
    }
    const subjects = this.data.subjects;
    let sIdx = 0;
    for (let i = 0; i < subjects.length; i++) if (subjects[i].id === q.subject) { sIdx = i; break; }
    // 学科跟随识别结果；知识点默认取识别建议（若落在当前学科）
    const defaultKp = q.kp || '';
    const expanded = {};
    const flat = store.kpTreeFlat(subjects[sIdx].id, expanded, defaultKp);
    const kpNode = store.kpById(defaultKp);
    this.setData({
      q, stage: S.RESULT, busy: false, analysisOpen: false,
      cause: '', causeSubs: [], customCause: '', showCustom: false,
      subjectIndex: sIdx, kpExpanded: expanded, kpSelected: defaultKp,
      kpFlat: flat, kpLabel: kpNode ? kpNode.name : '',
    });
  },

  // ---------- 单独刷新答案：直接换一家 AI，不动题干/选项/知识点/错因 ----------
  async refreshAnswer() {
    if (this.data.answerRefreshing || this.data.busy) return;
    const q = this.data.q;
    if (!q || !q.stem) { wx.showToast({ title: '题目无效', icon: 'none' }); return; }
    if (!this.data.figure) { wx.showToast({ title: '没有题图，无法重算答案', icon: 'none' }); return; }
    let cands = this._answerCandidates || [];
    if (!cands.length) {
      try { cands = await model.aiCandidates(); } catch (e) { cands = []; }
    }
    if (!cands.length) {
      wx.showToast({ title: '请在设置里配置自带 AI 或登录 WorkBuddy', icon: 'none' });
      return;
    }
    const cur = Number(this._answerCursor);
    const currentEngine = (cur >= 0 && cands[cur]) ? cands[cur].engine : '';
    // 手工刷新优先换"另一家"平台：自带 AI ↔ WorkBuddy；只有一家时才在同一家换模型。
    let nextIdx = -1;
    for (let i = 0; i < cands.length; i++) {
      const at = (cur + 1 + i) % cands.length;
      if (currentEngine && cands[at].engine !== currentEngine) { nextIdx = at; break; }
    }
    if (nextIdx < 0) nextIdx = (cur + 1) % cands.length;
    const cand = cands[nextIdx];
    this.setData({ answerRefreshing: true, answerHint: '正在用 ' + cand.label + ' 重新生成答案…' });
    try {
      const sol = await model.answer(q, this.data.figure, { engine: cand.engine, model: cand.model });
      const bad = model.answerGarbled(sol);
      if (bad) throw new Error(cand.label + ' 返回' + bad + '，已保留原答案');
      // 原地改同一个 q 对象，批处理列表里的引用同步更新，不会录回旧乱码答案。
      q.answer = sol.answer || '';
      q.turn = sol.turn || '';
      q.analysis = sol.analysis || '';
      this._answerCursor = nextIdx;
      this._answerCandidates = cands;
      this.setData({
        q: Object.assign({}, q), answerRefreshing: false, analysisOpen: false,
        answerEngine: cand.label,
        answerHint: cands.length > 1 ? '已换 ' + cand.label + ' 更新答案' : '已用当前 AI 重新生成答案',
      });
      wx.showToast({ title: '答案已刷新', icon: 'success' });
    } catch (e) {
      const msg = (e && e.message) || '刷新失败';
      this.setData({ answerRefreshing: false, answerHint: msg });
      wx.showToast({ title: '刷新未成功', icon: 'none' });
    }
  },

  demoDetect() {
    return [{
      stem: '1．已知复数 z = (2 + 3i)(1 - i)，则 z 的虚部为（ ）', no: '1',
      options: ['A. -1', 'B. 1', 'C. -5', 'D. 5'],
      type: '选择', subject: 'MATH', kp: 'MATH.H1.ALG.004', answer: '', turn: '', analysis: '',
    }];
  },
  demoSolution() {
    return { answer: 'A', turn: '展开后合并虚部：2i - 3i² 归零，虚部为 -1。', analysis: '示例解析，请以题面原卷为准核对。' };
  },
  showFail(title, text, raw, kind) {
    this.setData({ stage: S.FAIL, fail: { title, text, raw, kind }, busy: false });
  },
  retry() { this.runRecognize(); },
  recrop() { this.openGate(this.data.src); },
  skip() { this.setData({ stage: S.ENTRY }); },
  goLogin() { wx.navigateTo({ url: '/pages/login/login' }); },
  goSettings() { wx.navigateTo({ url: '/pages/settings/settings' }); },

  // ---------- 结果对照：题干在上、裁切原图在下（尽量大） ----------
  zoomFigure() { wx.previewImage({ current: this.data.figure, urls: [this.data.figure] }); },
  zoomFull() { if (this.data.src) wx.previewImage({ current: this.data.src, urls: [this.data.src] }); },
  toggleAnalysis() { this.setData({ analysisOpen: !this.data.analysisOpen }); },
  pickCause(e) {
    const id = e.currentTarget.dataset.id;
    this.setData({ cause: id, causeSubs: [], showCustom: id === 'OTHER' || id === 'unclear' });
  },
  onCustomCause(e) { this.setData({ customCause: e.detail.value }); },
  confirmCustom() {
    const v = (this.data.customCause || '').trim();
    if (!v) { wx.showToast({ title: '请输入标签', icon: 'none' }); return; }
    this.setData({ causeSubs: [v], cause: this.data.cause || 'unclear', showCustom: false });
  },
  cancelCustom() { this.setData({ showCustom: false }); },

  // ---------- 知识点分层树 ----------
  onSubject(e) {
    const idx = Number(e.detail.value);
    const sub = this.data.subjects[idx];
    const q = this.data.q || {};
    const selected = String(q.kp || '').indexOf(sub.id + '.') === 0 ? q.kp : '';
    const flat = store.kpTreeFlat(sub.id, {}, selected);
    const node = selected ? store.kpById(selected) : null;
    this.setData({ subjectIndex: idx, kpExpanded: {}, kpSelected: selected,
      kpFlat: flat, kpLabel: node ? node.name : '' });
  },
  onKpNode(e) {
    const id = e.currentTarget.dataset.id;
    if (String(id).indexOf('UNIT_') === 0) return; // 分组标题只作分隔
    const node = store.kpById(id);
    const isCustom = !!(node && node.custom);
    // 点词条＝选中；有下级时同时展开/收起下级
    const expanded = Object.assign({}, this.data.kpExpanded);
    if (store.kpChildrenOf(id).length) expanded[id] = !expanded[id];
    const sub = this.data.subjects[this.data.subjectIndex];
    const flat = store.kpTreeFlat(sub.id, expanded, id);
    this.setData({ kpSelected: id, kpExpanded: expanded, kpFlat: flat,
      kpLabel: node ? node.name : id });
  },
  openKpCreate(e) {
    const parent = e.currentTarget.dataset.id || '';
    const parentNode = parent ? store.kpById(parent) : null;
    this.setData({ showKpCreate: true, kpCreateParent: parent,
      kpCreateName: '', _kpCreateParentName: parentNode ? parentNode.name : '' });
  },
  onKpCreateName(e) { this.setData({ kpCreateName: e.detail.value }); },
  cancelKpCreate() { this.setData({ showKpCreate: false }); },
  confirmKpCreate() {
    const name = (this.data.kpCreateName || '').trim();
    if (!name) { wx.showToast({ title: '请输入知识点名称', icon: 'none' }); return; }
    const sub = this.data.subjects[this.data.subjectIndex];
    const node = store.addCustomKp(name, this.data.kpCreateParent, sub.id);
    const expanded = Object.assign({}, this.data.kpExpanded);
    if (this.data.kpCreateParent) expanded[this.data.kpCreateParent] = true;
    const flat = store.kpTreeFlat(sub.id, expanded, node.id);
    this.setData({ showKpCreate: false, kpSelected: node.id, kpExpanded: expanded,
      kpFlat: flat, kpLabel: name });
    wx.showToast({ title: '已新建知识点', icon: 'success' });
  },

  // ---------- 录入：单题 / 逐条批处理 ----------
  async _recordOne(q) {
    const qid = store.uid ? store.uid('Q') : ('Q-' + Date.now());
    let figureKey = '';
    if (q.figurePath) {
      try { figureKey = await store.uploadImage(q.figurePath); } catch (e) { figureKey = q.figurePath; }
    }
    const kpNode = store.kpById(this.data.kpSelected);
    const item = {
      id: qid,
      kp: this.data.kpSelected || (store.D.KNOWLEDGE && store.D.KNOWLEDGE[0] && store.D.KNOWLEDGE[0].id) || '',
      kpCustom: kpNode && kpNode.custom ? kpNode.name : '',
      subject: this.data.subjects[this.data.subjectIndex].id,
      type: q.type || '选择',
      stem: stripNo(q.stem || ''),
      no: q.no || '',
      options: q.options || [],
      answer: q.answer || '',
      turn: q.turn || '',
      analysis: q.analysis || '',
      hints: q.hints || [],
      keyStep: q.keyStep || { prompt: '关键一步', kw: [] },
      annotations: q.annotations || [],
      figureKey: figureKey || q.figurePath || '',
      figurePath: q.figurePath || '',
      source: q.source || '拍照识别',
    };
    const causeId = this.data.cause;
    if (causeId) item.cause = causeId;
    if (this.data.causeSubs.length) {
      item.sub = this.data.causeSubs[0];
      item.cause = causeId || 'unclear';
    }
    store.addQuestion(item);
    return qid;
  },
  async record() {
    const q = this.data.q;
    if (!q || !q.stem) { wx.showToast({ title: '题目无效', icon: 'none' }); return; }
    // 录入前最后一道闸门：乱码题干/答案绝不写进错题本，给用户明确的刷新出口。
    if (model.recognitionGarbage(q)) { wx.showToast({ title: '题干含乱码，请重新切题识别', icon: 'none' }); return; }
    if (model.answerGarbled(q)) {
      wx.showToast({ title: '答案含乱码，请点「刷新答案」', icon: 'none' });
      return;
    }
    if (!this.data.kpSelected) { wx.showToast({ title: '请选择知识点', icon: 'none' }); return; }
    const qid = await this._recordOne(q);
    store.save();
    if (this.data.batchMode) {
      const done = this.data.batchDone + 1;
      this.setData({ batchDone: done });
      if (this._batchIdx + 1 < this._batchList.length) {
        this._batchIdx++;
        await this._prepareOne(this._batchList[this._batchIdx], true);
        wx.showToast({ title: '已录入第 ' + done + ' 题，继续下一题', icon: 'none' });
      } else {
        wx.showToast({ title: '已录入 ' + this.data.batchTotal + ' 题', icon: 'success' });
        setTimeout(() => { wx.redirectTo({ url: '/pages/question/detail?id=' + qid }); }, 600);
      }
    } else {
      wx.showToast({ title: '已录入错题本', icon: 'success' });
      setTimeout(() => { wx.redirectTo({ url: '/pages/question/detail?id=' + qid }); }, 500);
    }
  },
  previewOnly() {
    wx.showModal({
      title: '只看答案', content: '不录入错题本，仅在当前页查看。可点「录入错题本」随时保存。',
      showCancel: false,
    });
  },
  recropAnother() { this.openGate(this.data.src); },
});
