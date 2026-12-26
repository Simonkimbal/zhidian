const theme = require('../../utils/theme');
const store = require('../../utils/store');
const model = require('../../utils/model');

const recorder = wx.getRecorderManager && wx.getRecorderManager();

Page({
  data: {
    themeStyle: theme.rootStyle(),
    qid: '', q: null, messages: [], input: '', busy: false,
    inputMode: 'text', recording: false, showPlus: false, scrollToMsg: '',
  },

  async onLoad(options) {
    const app = getApp();
    await app.ready();
    const d = store.questionDetail(options.qid || '');
    if (!d) { wx.showToast({ title: '题目不存在', icon: 'none' }); return; }
    this.setData({
      qid: d.qid,
      q: {
        stem: d.q.stem, answer: d.q.answer || '', analysis: d.q.analysis || '',
        kp: d.kpLabel, cause: d.causeLabel,
      },
      messages: [{
        id: 'm0', role: 'ai', text: '针对这道题，你想先问哪一步？我会一直记得这道题和我们的对话。', time: Date.now(),
      }],
      scrollToMsg: 'msg-m0',
    });
    if (recorder) {
      recorder.onStop((res) => {
        const text = '[语音消息]' + (res && res.duration ? '（' + Math.round(res.duration / 1000) + '″）' : '');
        this.pushUser(text, true);
      });
      recorder.onError(() => this.setData({ recording: false }));
    }
  },

  onInput(e) { this.setData({ input: e.detail.value }); },
  toggleInputMode() { this.setData({ inputMode: this.data.inputMode === 'text' ? 'voice' : 'text', showPlus: false }); },
  togglePlus() { this.setData({ showPlus: !this.data.showPlus }); },

  onVoiceStart() {
    if (!recorder) { wx.showToast({ title: '当前环境不支持录音', icon: 'none' }); return; }
    this.setData({ recording: true, showPlus: false });
    recorder.start({ duration: 60000, format: 'mp3' });
  },
  onVoiceEnd() {
    if (!this.data.recording) return;
    this.setData({ recording: false });
    recorder.stop();
  },

  plusPhoto() {
    this.setData({ showPlus: false });
    const self = this;
    wx.chooseMedia({
      count: 1, mediaType: ['image'], sourceType: ['album', 'camera'],
      success(res) {
        const f = res.tempFiles && res.tempFiles[0];
        if (f) self.pushUser('[图片] ' + (f.tempFilePath || ''), true);
      },
    });
  },
  plusQuestion() {
    this.setData({ showPlus: false });
    this.pushUser('这道题的关键一步应该从哪里入手？', false);
  },

  pushUser(text, autoSend) {
    const id = 'm' + Date.now();
    const messages = this.data.messages.concat([{ id, role: 'user', text, time: Date.now() }]);
    this.setData({ messages, scrollToMsg: 'msg-' + id });
    if (autoSend) this.askAI(text);
  },

  async sendText() {
    const text = (this.data.input || '').trim();
    if (!text || this.data.busy) return;
    this.setData({ input: '' });
    this.pushUser(text, false);
    await this.askAI(text);
  },

  async askAI(text) {
    if (this.data.busy) return;
    const app = getApp();
    if (!app.globalData.aiReady) {
      this.addAI('当前未接入 AI。请到「系统设置」微信登录，或配置自带 AI 的 API Key，之后即可多轮讨论这道题。');
      return;
    }
    this.setData({ busy: true });
    try {
      // 构造多轮上下文：题目快照 + 历史问答（与 WorkBuddy 对话框同口径）
      const history = this.data.messages
        .filter((m) => m.role === 'ai' && m.id !== 'm0')
        .slice(-6)
        .map((m) => 'AI：' + m.text).join('\n');
      const ctx = '题目：' + this.data.q.stem + '\n知识点：' + this.data.q.kp + '\n参考答案：' + this.data.q.answer +
        '\n' + (history ? '此前讨论：\n' + history : '');
      const reply = await model.chat(text, { context: ctx, temperature: 0.4 });
      this.addAI(reply || '（无返回内容）');
    } catch (e) {
      this.addAI('讨论失败：' + ((e && e.message) || '请稍后重试'));
    } finally {
      this.setData({ busy: false });
    }
  },

  addAI(text) {
    const id = 'm' + Date.now() + 'a';
    const messages = this.data.messages.concat([{ id, role: 'ai', text, time: Date.now() }]);
    this.setData({ messages, scrollToMsg: 'msg-' + id });
  },
});
