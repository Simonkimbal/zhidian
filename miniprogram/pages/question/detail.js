const theme = require('../../utils/theme');
const store = require('../../utils/store');
const model = require('../../utils/model');

const CAUSE_TIPS = {
  concept: '先回到定义，确认这个结论的适用条件。',
  calc: '每一步写完回头验算一次，别跳步。',
  read: '先圈出设问里的关键词和限制条件。',
  stuck: '先把已知条件和目标各写一行，再找切口。',
  unclear: '把当时卡住的那一句写下来，下次对照。',
};

function wrapText(ctx, text, x, y, maxWidth, lineHeight, maxLines) {
  const lines = [];
  let line = '';
  for (let i = 0; i < String(text || '').length; i++) {
    const test = line + String(text).charAt(i);
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line); line = String(text).charAt(i);
    } else line = test;
  }
  if (line) lines.push(line);
  for (let i = 0; i < Math.min(lines.length, maxLines); i++) ctx.fillText(lines[i], x, y + i * lineHeight);
}

/* AI 题干圈画：五类样式（对齐网页版 styles.css:475-482，线型为主、颜色为辅）。
   rich-text 内节点用内联 style，class 在小程序 rich-text 里不保证生效。 */
const MARK_STYLE = {
  '已知条件': 'font-weight:650;border-bottom:2px solid #b03a2e;padding:0 1px;',
  '所求目标': 'font-weight:650;border-bottom:3px double #b03a2e;padding:0 1px;',
  '关键数值': 'font-weight:650;background:#fff3cd;border-bottom:2px solid transparent;padding:0 2px;',
  '隐含条件': 'font-weight:650;border-bottom:2px dashed #c8862a;padding:0 1px;',
  '考点词': 'font-weight:650;border-bottom:2px dotted #7b8794;padding:0 1px;',
};
const MARK_KINDS = [
  { kind: '已知条件', desc: '题目给出的前提或范围' },
  { kind: '所求目标', desc: '最后要求什么、证明什么' },
  { kind: '关键数值', desc: '代入时不能抄错的数据' },
  { kind: '隐含条件', desc: '没明说但解题要用' },
  { kind: '考点词', desc: '决定公式或方法的词' },
];

/* 把带 pos 的标注切成 rich-text 节点：按位置排序、越界/重叠跳过（安全阀在 model 层已做一次，
   这里按网页版 paintAnnotatedText 再守一次，绝不把原文没有的字标出来）。 */
function buildStemNodes(stem, anns) {
  const src = String(stem || '');
  const list = (Array.isArray(anns) ? anns : []).slice().sort(function (a, b) { return (a.pos || 0) - (b.pos || 0); });
  const nodes = [];
  let cursor = 0;
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    const p = Number(a.pos);
    if (!isFinite(p) || p < cursor || p >= src.length) continue;
    const end = Math.min(src.length, p + String(a.text || '').length);
    if (end <= p) continue;
    const style = MARK_STYLE[a.kind] || MARK_STYLE['考点词'];
    if (p > cursor) nodes.push({ type: 'text', text: src.slice(cursor, p) });
    nodes.push({ name: 'span', attrs: { style: style }, children: [{ type: 'text', text: src.slice(p, end) }] });
    cursor = end;
  }
  if (cursor < src.length) nodes.push({ type: 'text', text: src.slice(cursor) });
  if (!nodes.length) nodes.push({ type: 'text', text: src });
  return nodes;
}

/* 与网页版同口径：本题被抽中/答对次数 + 时间线 */
function qStats(qid) {
  const evs = (store.getState().events || []);
  let picked = 0, right = 0;
  evs.forEach(function (ev) {
    if (ev.qid !== qid) return;
    if (ev.e === 'question_picked') picked++;
    else if (ev.e === 'question_answered') { if (ev.ok) right++; }
  });
  return { picked, right };
}
function kpTimeline(kpId, qid) {
  const evs = (store.getState().events || []);
  const out = [];
  evs.forEach(function (ev) {
    if (ev.kp !== kpId) return;
    if (ev.e === 'captured') out.push({ t: ev.t, text: '录入错题', qid: ev.qid });
    else if (ev.e === 'practice_done') out.push({ t: ev.t, text: ev.ok ? '练习：写对关键一步' : '练习：关键一步没写对', qid: ev.qid });
    else if (ev.e === 'retired') out.push({ t: ev.t, text: '这个点当前不用再练了', qid: null });
  });
  out.sort(function (a, b) { return a.t - b.t; });
  return out.filter(function (x) { return x.qid === qid || x.text.indexOf('不用再练') >= 0; });
}
function detCauseOf(qid) {
  const evs = (store.getState().events || []);
  for (let i = evs.length - 1; i >= 0; i--) {
    if (evs[i].e === 'cause_tagged' && evs[i].qid === qid) return evs[i].cause || '';
  }
  return '';
}
/* 线索栏三项里的两项：优先用户手改（cueCustom/selfTestCustom）→ AI 圈画同通道产出（dCue/dSelfTest）
 * → 按错因的通用文案兜底。主观题 AI 固定留空，自然落到兜底。 */
function cueOf(q, cause) {
  const tip = (q && (q.cueCustom || q.dCue)) || CAUSE_TIPS[cause] || '先盖住订正栏，自己重做一遍。';
  const test = (q && (q.selfTestCustom || q.dSelfTest)) ||
    ((q && q.keyStep && q.keyStep.prompt) ? q.keyStep.prompt + '？' : '这道题的关键一步是什么？');
  return { cueTip: tip, selfTest: test };
}

Page({
  data: {
    themeStyle: theme.rootStyle(),
    id: '', qid: '', detail: null, mode: 'guest', aiReady: false, message: '',
    figureUrl: '', priority: false, isShared: false,
    cueTip: '', selfTest: '', statsLine: '', timeline: [],
    covered: false, analysisOpen: false,
    sharePath: '', shareImage: '',
    // 分析栏可修订 + AI 线索；左侧栏标题/内容同字号，长名词条自动缩字号保单行
    annoBusy: false, annoNote: '', annoKinds: [],
    stemNodes: [], hasAnno: false, annoState: '',
    kpFont: 22, causeFont: 22,
    causeOptions: [], causeNames: [], causeIdx: 0, showCauseEdit: false,
    kpOptions: [], kpNames: [], kpIdx: 0, showKpEdit: false,
  },

  async onLoad(options) {
    const app = getApp();
    await app.ready();
    let detail = null, isShared = false;
    if (options.shareId) {
      const q = await store.getShare(options.shareId, options.token);
      if (q) {
        detail = {
          qid: q.id || q.shareId, q, capturedAt: q.createdAt || Date.now(),
          subject: q.subject || 'MATH', subjectLabel: store.subjectName(q.subject),
          grade: '', kpLabel: store.kpLabel(q), typeLabel: store.typeName(q.type),
          cause: q.cause || '', causeLabel: store.causeLabel(q.cause),
          myAnswer: q.myAnswer || '', note: q.note || '',
          figureKey: q.figureKey || '', answerPhoto: q.answerPhoto || '',
          priority: false, source: q.source || '分享题',
        };
        isShared = true;
      }
    } else if (options.id) {
      detail = store.questionDetail(options.id);
    }
    if (!detail) {
      wx.showToast({ title: '题目不存在或已过期', icon: 'none' });
      setTimeout(function () { wx.navigateBack(); }, 800);
      return;
    }
    const figureUrl = await store.imageUrl(detail.figureKey || detail.q.figurePath || '');
    const qid = detail.qid;
    const st = qStats(qid);
    let statsLine = '被抽中 ' + st.picked + ' 次 · 答对 ' + st.right + ' 次';
    if (detail.priority) statsLine += ' · 已列入优先组题序列';
    if (!st.recent) statsLine += ' · 还没有复练记录';
    const cause = detCauseOf(qid) || detail.cause;
    const q = detail.q || {};
    const cues = cueOf(q, cause);
    const timeline = kpTimeline(q.kp, qid).map(function (x) {
      return Object.assign({}, x, { time: store.dayKey(x.t) });
    });
    // 修订选项：错因 5 类 + 当前学科知识点分层树（扁平化给 picker 用）
    const causes = store.D.CAUSES || [];
    const kpOptions = this._kpOptions(detail.subject || q.subject || 'MATH');
    const cachedAnns = q.annotations || [];
    this.setData({
      id: options.id || '', qid, detail, isShared,
      mode: app.globalData.mode, aiReady: app.globalData.aiReady, priority: detail.priority, figureUrl,
      cueTip: cues.cueTip, selfTest: cues.selfTest, statsLine, timeline,
      stemNodes: buildStemNodes(q.stem, cachedAnns),
      hasAnno: cachedAnns.length > 0,
      annoState: cachedAnns.length ? this._annoStateText(cachedAnns) : '',
      annoKinds: this._annoKinds(cachedAnns),
      causeOptions: causes, causeNames: causes.map(function (c) { return c.name; }),
      causeIdx: Math.max(0, causes.map(function (c) { return c.id; }).indexOf(cause)),
      kpOptions, kpNames: kpOptions.map(function (k) { return k.name; }),
      kpIdx: Math.max(0, kpOptions.map(function (k) { return k.id; }).indexOf(q.kp)),
      kpFont: 22, causeFont: 22,
    }, () => this.fitLeftValues());
    if (!isShared) this.prepareShareCard(detail);
    // 按需 AI 圈画：产出错因以外的线索栏两项 + 题干圈画，缓存进题目快照
    this.ensureAnnotations(qid);
  },

  /* 圈画状态行：有标注显示已圈画数量与类别（对齐网页版 annoState），无标注/失败留空由提示接手 */
  _annoStateText(anns) {
    if (!anns || !anns.length) return '';
    const kinds = [];
    (anns || []).forEach(function (a) { if (a && a.kind && kinds.indexOf(a.kind) < 0) kinds.push(a.kind); });
    return '已圈画 ' + anns.length + ' 处关键元素' + (kinds.length ? ' · ' + kinds.join('/') : '');
  },
  /* 圈画图例：只列出本次实际用到的类别，样式样本与 rich-text mark 同一套 token */
  _annoKinds(anns) {
    const used = {};
    (anns || []).forEach(function (a) { if (a && a.kind) used[a.kind] = true; });
    return MARK_KINDS.filter(function (k) { return used[k.kind]; }).map(function (k) {
      return { kind: k.kind, desc: k.desc, style: 'display:inline-block;' + MARK_STYLE[k.kind] };
    });
  },
  _kpOptions(subjectId) {
    const out = [];
    (store.D.KNOWLEDGE || []).forEach(function (k) {
      if (String(k.id).indexOf(subjectId + '.') === 0) out.push({ id: k.id, name: (k.unit ? k.unit + ' / ' : '') + k.name });
    });
    ((store.getState() || {}).knowledgeExt || []).forEach(function (k) {
      if (k.subject === subjectId) out.push({ id: k.id, name: '◆ ' + k.name });
    });
    return out;
  },

  /* 左侧栏知识点/错因若一行放不下，按实测宽度等比缩字号，最少 12rpx，保证单行读完。
     测量的是渲染后的 inline-block 实际文本宽度；每次文案变化先复位 22rpx 再测，避免逐次累积变小。 */
  fitLeftValues() {
    const query = wx.createSelectorQuery();
    query.selectAll('.qd-field-fit').boundingClientRect();
    query.selectAll('.qd-field').boundingClientRect();
    query.exec((res) => {
      const vals = (res && res[0]) || [];
      const boxes = (res && res[1]) || [];
      const patch = {};
      ['kpFont', 'causeFont'].forEach((key, i) => {
        const val = vals[i], box = boxes[i];
        if (!val || !box || !val.width || !box.width) return;
        const avail = box.width - 6;
        if (val.width <= avail) return;
        const next = Math.max(12, Math.floor(22 * avail / val.width * 10) / 10);
        if (next < this.data[key]) patch[key] = next;
      });
      if (Object.keys(patch).length) this.setData(patch);
    });
  },

  /* 按需圈画（网页版 ensureAnnotations 同构）：已有结论/无图/AI 未就绪/在途则跳过，
   * 成功把 cue/selfTest/annotations 缓存进题目快照，下次打开直接命中、不重复发调用。 */
  async ensureAnnotations(qid) {
    if (this.data.isShared || !this.data.aiReady) return;
    const raw = store.questionById ? store.questionById(qid) : null;
    const q = raw || ((store.getState().questions || {})[qid]);
    if (!q) return;
    if (q.annoStatus === 'done' || q.annoStatus === 'failed' || q.annoStatus === 'pending' || this._annoInFlight) return;
    const fig = this.data.figureUrl || q.figureKey || q.figurePath || '';
    if (!fig) return;
    this._annoInFlight = true;
    q.annoStatus = 'pending';
    q.annoAt = Date.now();
    store.save();
    this.setData({ annoBusy: true, annoNote: '线索生成中…' });
    try {
      const r = await model.annotate(q, fig);
      const cur = store.questionById ? store.questionById(qid) : q;
      if (r && r.ok) {
        cur.annotations = r.annotations || [];
        cur.dCue = r.cue || '';
        cur.dSelfTest = r.selfTest || '';
        cur.annoStatus = 'done';
        cur.annoError = '';
      } else {
        cur.annoStatus = 'failed';
        cur.annoError = (r && r.error) || '未知错误';
      }
      store.save();
      const freshest = store.questionDetail(qid) || this.data.detail;
      const causeNow = detCauseOf(qid) || (freshest && freshest.cause) || '';
      const cues = cueOf(freshest.q || {}, causeNow);
      const anns = (cur.annotations || []);
      this.setData({
        detail: freshest, annoBusy: false,
        annoNote: (r && r.ok) ? '' : 'AI 线索暂不可用',
        cueTip: cues.cueTip, selfTest: cues.selfTest,
        stemNodes: buildStemNodes(freshest.q && freshest.q.stem, anns),
        hasAnno: anns.length > 0,
        annoState: anns.length ? this._annoStateText(anns) : '',
        annoKinds: this._annoKinds(anns),
        kpFont: 22, causeFont: 22,
      }, () => this.fitLeftValues());
    } catch (e) {
      if (q) { q.annoStatus = 'failed'; q.annoError = (e && e.message) || ''; store.save(); }
      this.setData({ annoBusy: false, annoNote: 'AI 线索暂不可用' });
    } finally {
      this._annoInFlight = false;
    }
  },

  async prepareShareCard(detail) {
    const share = await store.createShare(detail.qid);
    if (!share) return;
    this.setData({ sharePath: '/pages/question/detail?shareId=' + share.shareId + '&token=' + share.token });
    const query = wx.createSelectorQuery();
    query.select('#shareCanvas').fields({ node: true, size: true }).exec((res) => {
      if (!res || !res[0] || !res[0].node) return;
      const canvas = res[0].node;
      const ctx = canvas.getContext('2d');
      const dpr = wx.getSystemInfoSync().pixelRatio || 1;
      canvas.width = 500 * dpr; canvas.height = 400 * dpr;
      ctx.scale(dpr, dpr);
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 500, 400);
      ctx.fillStyle = '#eaf2ff'; ctx.fillRect(0, 0, 500, 92);
      ctx.fillStyle = '#1f4e79'; ctx.font = '500 24px sans-serif';
      ctx.fillText('知点错题卡', 28, 44);
      ctx.fillStyle = '#5b6b7b'; ctx.font = '13px sans-serif';
      ctx.fillText(detail.subjectLabel + ' · ' + detail.typeLabel, 28, 74);
      ctx.fillStyle = '#1f2933'; ctx.font = '500 17px sans-serif';
      wrapText(ctx, detail.q.stem, 28, 132, 444, 28, 4);
      ctx.fillStyle = '#52606d'; ctx.font = '14px sans-serif';
      ctx.fillText('知识点：' + detail.kpLabel, 28, 270);
      ctx.fillText('错因：' + detail.causeLabel, 28, 302);
      ctx.fillStyle = '#7b8794'; ctx.font = '12px sans-serif';
      ctx.fillText('点开卡片，直接进入错题本', 28, 366);
      wx.canvasToTempFilePath({ canvas, success: (r) => this.setData({ shareImage: r.tempFilePath }) }, this);
    });
  },

  onShareAppMessage() {
    const d = this.data.detail;
    return {
      title: d ? ('错题卡｜' + d.kpLabel + '｜' + d.typeLabel) : '知点错题卡',
      imageUrl: this.data.shareImage || '',
      path: this.data.sharePath || '/pages/home/home',
    };
  },

  togglePriority() {
    const on = !this.data.priority;
    store.setPriority(this.data.qid, on);
    this.setData({ priority: on });
  },

  /* 点击原题进入全屏预览：支持双指放大缩小、拖动查看 */
  previewFigure() {
    if (!this.data.figureUrl) return;
    wx.previewImage({ current: this.data.figureUrl, urls: [this.data.figureUrl] });
  },
  toggleCovered() { this.setData({ covered: !this.data.covered }); },
  toggleAnalysis() { this.setData({ analysisOpen: !this.data.analysisOpen }); },

  // ---------- 分析栏（线索栏）可修订：点词条文字本身进入，不显示"改"按钮 ----------
  toggleCauseEdit() {
    if (this.data.isShared) return;
    this.setData({ showCauseEdit: !this.data.showCauseEdit, showKpEdit: false });
  },
  onCauseChange(e) {
    const idx = Number(e.detail.value);
    const c = this.data.causeOptions[idx];
    if (!c) return;
    store.tagCause(this.data.qid, c.id, '');
    const q = this.data.detail.q;
    const cues = cueOf(q, c.id);
    const d = Object.assign({}, this.data.detail, { cause: c.id, causeLabel: store.causeLabel(c.id) });
    this.setData({ detail: d, causeIdx: idx, cueTip: cues.cueTip, selfTest: cues.selfTest,
      showCauseEdit: false, causeFont: 22 },
      () => this.fitLeftValues());
    wx.showToast({ title: '错因已更新', icon: 'success' });
  },
  toggleKpEdit() {
    if (this.data.isShared) return;
    this.setData({ showKpEdit: !this.data.showKpEdit, showCauseEdit: false });
  },
  onKpChange(e) {
    const idx = Number(e.detail.value);
    const k = this.data.kpOptions[idx];
    if (!k) return;
    store.retagKp(this.data.qid, k.id, '');
    const d = Object.assign({}, this.data.detail, {
      kp: k.id, kpLabel: store.kpLabel({ kp: k.id }),
      grade: (store.kpById(k.id) || {}).grade || '',
    });
    this.setData({ detail: d, kpIdx: idx, showKpEdit: false, kpFont: 22 }, () => this.fitLeftValues());
    wx.showToast({ title: '知识点已更新', icon: 'success' });
  },
  // 本题提醒 / 自测问题按最新口径只读展示，不提供修订入口
  closeEdits() { this.setData({ showCauseEdit: false, showKpEdit: false }); },
  goDiscuss() {
    if (this.data.isShared) { wx.showToast({ title: '请先录入到自己的错题本', icon: 'none' }); return; }
    wx.navigateTo({ url: '/pages/ai-chat/ai-chat?qid=' + this.data.qid });
  },
  goVariant() {
    if (!this.data.aiReady) { wx.showToast({ title: '登录或配置自带 AI 后可用', icon: 'none' }); return; }
    wx.navigateTo({ url: '/pages/variant/variant?qid=' + this.data.qid });
  },

  goRedo() {
    if (this.data.isShared) { wx.showToast({ title: '请先录入到自己的错题本', icon: 'none' }); return; }
    wx.navigateTo({ url: '/pages/redo/redo?qid=' + this.data.qid });
  },

  remove() {
    const self = this;
    wx.showModal({
      title: '移出错题本', content: '这道题及练习记录会一并删除，确定吗？',
      success(res) { if (res.confirm) { store.removeQuestion(self.data.qid); wx.navigateBack(); } },
    });
  },
});
