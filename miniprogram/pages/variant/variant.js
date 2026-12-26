const theme = require('../../utils/theme');
const store = require('../../utils/store');
const model = require('../../utils/model');

Page({
  data: {
    themeStyle: theme.rootStyle(),
    qid: '', kp: '', loading: true, message: '',
    q: null, picked: [], pickedMap: {}, submitted: false, result: null,
  },

  async onLoad(options) {
    const app = getApp();
    await app.ready();
    const d = store.questionDetail(options.qid || '');
    if (!d) { wx.showToast({ title: '题目不存在', icon: 'none' }); return; }
    this.setData({ qid: d.qid, kp: d.kpLabel });
    await this.generate();
  },

  async generate() {
    this.setData({ loading: true, message: '', submitted: false, result: null, picked: [], pickedMap: {} });
    try {
      const q = await model.generateVariant(store.getState().questions[this.data.qid].kp, this.data.q ? this.data.q.stem : '');
      this.setData({
        q: {
          stem: q.stem || '', options: q.options || [], answer: q.answer || '',
          type: q.type || '选择', analysis: q.analysis || '', turn: q.turn || '',
        },
        loading: false,
      });
    } catch (e) {
      this.setData({ loading: false, message: (e && e.message) || '生成失败，请重试' });
    }
  },

  toggleOption(e) {
    if (this.data.submitted) return;
    const i = Number(e.currentTarget.dataset.index);
    const q = this.data.q || {};
    const multi = q.type === '多选';
    let picked = this.data.picked.slice();
    if (multi) {
      const pos = picked.indexOf(i);
      if (pos >= 0) picked.splice(pos, 1); else picked.push(i);
    } else picked = [i];
    const pickedMap = {};
    picked.forEach((x) => { pickedMap[x] = true; });
    this.setData({ picked, pickedMap });
  },

  async submit() {
    if (!this.data.picked.length) { wx.showToast({ title: '请先选择答案', icon: 'none' }); return; }
    const q = this.data.q;
    const letters = this.data.picked.map((i) => String.fromCharCode(65 + i));
    let result;
    try { result = await model.judge(q, letters); }
    catch (e) { result = { ok: false, comment: (e && e.message) || '判题失败' }; }
    this.setData({ submitted: true, result });
  },

  saveToBook() {
    if (!this.data.q) return;
    const q = Object.assign({}, this.data.q, { kp: store.getState().questions[this.data.qid].kp, source: 'AI 同知识点生成' });
    store.addQuestion(q);
    wx.showToast({ title: '已录入错题本' });
  },
});
