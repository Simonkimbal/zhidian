const theme = require('../../utils/theme');
const app = getApp();
const model = require('../../utils/model');
const store = require('../../utils/store');

Page({
  data: {
    themeStyle: theme.rootStyle(),
    platforms: ['DeepSeek', '豆包', '千问', '其他平台'],
    platformIndex: 0,
    sourcePlatform: 'DeepSeek',
    inputText: '',
    imagePath: '',
    parsing: false,
    result: null,        // { ok, question, annotations, diagnosis, warnings, message }
    startedAt: 0,
    confirmSeconds: null,
    causeNames: [],
    causeIndex: -1,
    kpName: '',
  },

  async onLoad() {
    await app.ready();
    const causes = (store.D.CAUSES || []).map(function (c) { return { id: c.id, name: c.name }; });
    this.setData({ causeNames: causes.map(function (c) { return c.name; }) });
    this._causes = causes;
  },

  onPlatform(e) {
    const idx = Number(e.detail.value);
    this.setData({ platformIndex: idx, sourcePlatform: this.data.platforms[idx] });
  },
  onInput(e) { this.setData({ inputText: e.detail.value }); },

  chooseImage() {
    const self = this;
    wx.chooseMedia({
      count: 1, mediaType: ['image'], sourceType: ['album', 'camera'],
      success(res) {
        const f = res.tempFiles && res.tempFiles[0];
        if (f) self.setData({ imagePath: f.tempFilePath });
      },
    });
  },

  async parse() {
    const text = (this.data.inputText || '').trim();
    if (!text && !this.data.imagePath) {
      wx.showToast({ title: '粘贴 AI 回答或上传截图', icon: 'none' }); return;
    }
    this.setData({ parsing: true, result: null, startedAt: Date.now() });
    try {
      let raw = text;
      // 若有截图：走多模态识别（"以图为准"），把识别文本并入 raw
      if (this.data.imagePath) {
        const qs = await model.recognizeImage(this.data.imagePath);
        raw = raw + '\n' + JSON.stringify(qs);
      }
      const result = await model.reflowParse(raw, {
        mode: 'solve',
        hasImage: !!this.data.imagePath,
        sourcePlatform: this.data.sourcePlatform,
      });
      this.setData({ result, parsing: false });
      if (result.ok) {
        const d = result.question;
        const causeId = '';
        const causeIdx = this._causes.findIndex(function (c) { return c.id === causeId; });
        this.setData({ causeIndex: causeIdx, kpName: store.kpLabel(d) });
      }
    } catch (e) {
      this.setData({
        parsing: false,
        result: {
          ok: false,
          errorKind: (model.errorKind && model.errorKind(e)) || 'network',
          message: (e && e.message) || '解析失败', raw: '',
        },
      });
    }
  },

  onCause(e) { this.setData({ causeIndex: Number(e.detail.value) }); },

  // 一键确认：从预览渲染到点确认的交互耗时（≤3s 达标）；业务 confirmLatency 另记
  async confirm() {
    const r = this.data.result;
    if (!r || !r.ok) return;
    const seconds = Math.round((Date.now() - this.data.startedAt) / 100) / 10;
    const cause = this.data.causeIndex >= 0 ? this._causes[this.data.causeIndex] : null;
    const q = Object.assign({}, r.question, {
      source: this.data.sourcePlatform + '回流',
      source_platform: this.data.sourcePlatform,
      cause: cause ? cause.id : '',
      annotations: r.annotations || [],
      diagnosis: r.diagnosis || {},
    });
    if (this.data.imagePath) {
      try { q.figurePath = await store.uploadImage(this.data.imagePath); } catch (e) {}
    }
    const qid = store.addQuestion(q);
    if (cause) store.tagCause(qid, cause.id, '');
    store.append('reflow_done', {
      qid, sourcePlatform: this.data.sourcePlatform,
      confirmLatency: Date.now() - this.data.startedAt,
    });
    store.save();
    this.setData({ confirmSeconds: seconds });
    wx.showModal({
      title: '已确认入库',
      content: '交互决策耗时 ' + seconds + ' 秒。题目与错因已写入错题本。',
      showCancel: false,
      success: () => wx.navigateTo({ url: '/pages/question/detail?id=' + qid }),
    });
  },

  retry() { this.setData({ result: null }); },
  retake() { this.setData({ result: null, imagePath: '' }); this.chooseImage(); },
  manual() {
    wx.setStorageSync('zd_manual_mode', true);
    wx.navigateTo({ url: '/pages/capture/capture' });
  },
});
