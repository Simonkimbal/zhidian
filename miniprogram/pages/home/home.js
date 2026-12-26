const theme = require('../../utils/theme');
const store = require('../../utils/store');

Page({
  data: {
    themeStyle: theme.rootStyle(),
    mode: 'guest',
    greeting: '',
    userName: '同学',
    stats: { month: 0, total: 0, solved: 0 },
    recent: [],
  },

  async onShow() {
    this.setData({ themeStyle: theme.rootStyle() });
    const app = getApp();
    await app.ready();
    const s = store.getState();
    const stats = store.homeStats();
    const hour = new Date().getHours();
    const greeting = hour < 11 ? '早上好' : (hour < 14 ? '中午好' : (hour < 19 ? '下午好' : '晚上好'));
    const recent = store.wrongbook().slice(0, 3).map(function (d) {
      return {
        qid: d.qid,
        stem: d.q.stem,
        kp: d.kpLabel,
        cause: d.causeLabel,
        date: store.dayKey(d.capturedAt),
      };
    });
    this.setData({
      mode: app.globalData.mode,
      aiReady: app.globalData.aiReady,
      greeting: greeting,
      userName: s.profile.name || '同学',
      stats,
      recent,
    });
  },

  // 首页拍照 / 相册：进入拍错题工作台，切图是同一界面内的浮层（不跳独立页）
  takePhoto() { wx.navigateTo({ url: '/pages/capture/capture?auto=camera' }); },
  chooseAlbum() { wx.navigateTo({ url: '/pages/capture/capture?auto=album' }); },
  // 手动录题仍进 capture 页
  goCapture() { wx.navigateTo({ url: '/pages/capture/capture' }); },
  goReflow() { wx.navigateTo({ url: '/pages/reflow/reflow' }); },
  goProfile() { wx.navigateTo({ url: '/pages/profile/profile' }); },
  goParent() { wx.navigateTo({ url: '/pages/parent/parent' }); },
  goTopic() { wx.navigateTo({ url: '/pages/topic/config' }); },
  goPaper() { wx.navigateTo({ url: '/pages/paper/paper' }); },
  goSettings() { wx.navigateTo({ url: '/pages/settings/settings' }); },
  goLogin() { wx.navigateTo({ url: '/pages/login/login' }); },
  goDetail(e) {
    const id = e.currentTarget.dataset.id;
    wx.navigateTo({ url: '/pages/question/detail?id=' + id });
  },
  goWrongbook() { wx.switchTab({ url: '/pages/wrongbook/wrongbook' }); },
});
