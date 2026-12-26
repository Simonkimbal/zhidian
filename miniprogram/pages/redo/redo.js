const theme = require('../../utils/theme');
const app = getApp();
const store = require('../../utils/store');
const hub = require('../../utils/hub');

Page({
  data: {
    themeStyle: theme.rootStyle(),
    qid: '',
    detail: null,
    answerText: '',
    photoPath: '',
    grade: null,
    masteredNow: false,
    streak: 0,
    history: [],
    submitting: false,
  },

  async onLoad(options) {
    await app.ready();
    const qid = options && options.qid;
    if (!qid) { wx.showToast({ title: '缺少题目', icon: 'none' }); return; }
    const detail = store.questionDetail(qid);
    if (!detail) { wx.showToast({ title: '题目不存在', icon: 'none' }); return; }
    this.buildHistory(qid, detail.q.kp);
    this.setData({ qid, detail });
  },

  buildHistory(qid, kp) {
    const evs = store.getState().events || [];
    const history = evs.filter(function (e) {
      return e && e.e === 'practice_done' && e.qid === qid;
    }).map(function (e) {
      return { t: e.t, ok: e.ok, text: e.text || '' };
    }).sort(function (a, b) { return b.t - a.t; });
    // 连续达标计数（从最新往前）
    let streak = 0;
    const asc = history.slice().sort(function (a, b) { return a.t - b.t; });
    for (let i = asc.length - 1; i >= 0; i--) {
      if (asc[i].ok) streak++; else break;
    }
    this.setData({ history, streak });
  },

  onAnswerInput(e) { this.setData({ answerText: e.detail.value }); },

  choosePhoto() {
    const self = this;
    wx.chooseMedia({
      count: 1, mediaType: ['image'], sourceType: ['camera', 'album'],
      success: async (res) => {
        const temp = res.tempFiles[0].tempFilePath;
        // 拍照回传：图片存 figures，事件记溯源（不入事件流大字段）
        const data = wx.getFileSystemManager().readFileSync(temp).toString('base64');
        const key = 'REDO-' + self.data.qid + '-' + Date.now();
        const s = store.getState();
        s.figures[key] = 'data:image/jpeg;base64,' + data;
        store.append('redo_photo_saved', { qid: self.data.qid, mediaKey: key });
        store.save();
        self.setData({ photoPath: temp });
        wx.showToast({ title: '回传照片已保存', icon: 'none' });
      },
    });
  },

  async previewPhoto() {
    if (!this.data.photoPath) return;
    wx.previewImage({ urls: [this.data.photoPath] });
  },

  async submit() {
    if (this.data.submitting) return;
    const text = this.data.answerText;
    if (!text.trim()) { wx.showToast({ title: '先写下你的作答', icon: 'none' }); return; }
    this.setData({ submitting: true });
    const detail = this.data.detail;
    try {
      const res = await hub.redo.submit(detail.q, text, { sourceRole: 'child' });
      this.setData({
        grade: res.grade,
        masteredNow: res.masteredNow,
        submitting: false,
      });
      this.buildHistory(this.data.qid, detail.q.kp);
      if (res.grade.noRubric) {
        wx.showModal({
          title: '暂无判分依据',
          content: '这道题没有关键步骤关键词，无法自动判定。已记录你的作答，可请 AI 或搭子帮忙讲题。',
          showCancel: false,
        });
      } else if (res.masteredNow) {
        wx.showToast({ title: '连续三次达标，已巩固', icon: 'success' });
      }
    } catch (e) {
      this.setData({ submitting: false });
      wx.showToast({ title: '提交失败', icon: 'none' });
    }
  },

  askAI() { wx.navigateTo({ url: '/pages/question/detail?id=' + this.data.qid }); },
  goParent() { wx.navigateTo({ url: '/pages/parent/parent' }); },
});
