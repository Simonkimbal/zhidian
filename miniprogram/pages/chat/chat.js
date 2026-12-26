const theme = require('../../utils/theme');
const store = require('../../utils/store');

Page({
  data: {
    themeStyle: theme.rootStyle(),
    peerId: '', peerName: '', messages: [], input: '',
    inputMode: 'text',          // text | voice
    recording: false,
    showPlus: false,            // 加号面板
    showPick: false, pickList: [],
    scrollToMsg: '',
  },

  async onLoad(options) {
    const app = getApp();
    await app.ready();
    this.setData({
      peerId: options.peerId || '',
      peerName: decodeURIComponent(options.name || '搭子'),
    });
    this.render();
  },

  render() {
    const list = store.chatWith(this.data.peerId).map(function (m) {
      return Object.assign({}, m, { timeText: store.dayKey(m.t) });
    });
    const last = list.length ? list[list.length - 1].id : '';
    this.setData({ messages: list, scrollToMsg: 'msg-' + last });
  },

  onInput(e) { this.setData({ input: e.detail.value }); },

  // 麦克风 / 键盘切换
  toggleInputMode() {
    this.setData({ inputMode: this.data.inputMode === 'text' ? 'voice' : 'text', showPlus: false });
  },

  // 按住说话（录音按钮）
  onVoiceStart() {
    this.setData({ recording: true });
  },
  onVoiceEnd() {
    if (!this.data.recording) return;
    this.setData({ recording: false });
    // 演示版：录音以文本占位入库；真实录音可用 wx.getRecorderManager + 云存储上传
    wx.showModal({
      title: '发送语音', content: '录好了吗？演示版将以语音占位发送，正式版会上传真实语音。',
      success: (res) => {
        if (res.confirm) {
          store.sendMessage(this.data.peerId, { type: 'voice', text: '[语音消息]', duration: 3 });
          this.render();
        }
      },
    });
  },

  // 加号面板开关
  togglePlus() { this.setData({ showPlus: !this.data.showPlus }); },
  closePlus() { this.setData({ showPlus: false }); },

  // 加号面板：图片
  plusImage() {
    this.setData({ showPlus: false });
    this.sendImage();
  },
  // 加号面板：文件（转发文件给搭子）
  plusFile() {
    this.setData({ showPlus: false });
    const self = this;
    wx.chooseMessageFile({
      count: 1, type: 'file',
      success(res) {
        const f = res.tempFiles && res.tempFiles[0];
        if (!f) return;
        store.sendMessage(self.data.peerId, { type: 'file', fileName: f.name, path: f.path, text: '📎 ' + f.name });
        self.render();
      },
    });
  },
  // 加号面板：错题卡
  plusWrongcard() {
    this.setData({ showPlus: false });
    this.openPick();
  },

  sendText() {
    const text = (this.data.input || '').trim();
    if (!text) return;
    store.sendMessage(this.data.peerId, { type: 'text', text });
    this.setData({ input: '' });
    this.render();
  },

  sendImage() {
    const self = this;
    wx.chooseMedia({
      count: 1, mediaType: ['image'], sourceType: ['album', 'camera'],
      success(res) {
        const file = res.tempFiles && res.tempFiles[0];
        if (!file) return;
        store.sendMessage(self.data.peerId, { type: 'image', image: file.tempFilePath });
        self.render();
      },
    });
  },

  sendVoice() {
    this.setData({ inputMode: this.data.inputMode === 'text' ? 'voice' : 'text' });
  },

  openPick() {
    const list = store.wrongbook().slice(0, 20).map(function (d) {
      return { qid: d.qid, stem: d.q.stem, kp: d.kpLabel, cause: d.causeLabel };
    });
    this.setData({ pickList: list, showPick: true });
  },
  closePick() { this.setData({ showPick: false }); },
  noop() {},
  sendCard(e) {
    const item = this.data.pickList[Number(e.currentTarget.dataset.index)];
    store.sendMessage(this.data.peerId, {
      type: 'wrongcard', qid: item.qid, stem: item.stem, kp: item.kp, cause: item.cause,
    });
    this.setData({ showPick: false });
    this.render();
  },
  openCard(e) {
    const id = e.currentTarget.dataset.id;
    if (id) wx.navigateTo({ url: '/pages/question/detail?id=' + id });
  },
  openFile(e) {
    const idx = Number(e.currentTarget.dataset.index);
    const msg = this.data.messages[idx];
    if (msg && msg.path) {
      wx.openDocument({ filePath: msg.path, showMenu: true, fail() {} });
    }
  },
});
