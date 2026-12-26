const theme = require('../../utils/theme');
const store = require('../../utils/store');
const hub = require('../../utils/hub');

Page({
  data: {
    themeStyle: theme.rootStyle(),
    tab: 'contacts',
    contacts: [], groups: [], circles: [],
    rankPreview: [],
    rankOpen: false,
  },

  async onShow() {
    this.setData({ themeStyle: theme.rootStyle() });
    const app = getApp();
    await app.ready();
    const s = store.getState();
    this.setData({
      contacts: store.contacts().map(function (c) {
        return Object.assign({}, c, { initial: String(c.display || '知').slice(0, 1) });
      }),
      groups: (s.groups || []).map(function (g) { return Object.assign({}, g, { open: false }); }),
      circles: (s.circles || []).map(function (c) { return Object.assign({}, c, { open: false }); }),
    });
    if (this.data.tab === 'rank') this.loadRankPreview();
  },

  setTab(e) {
    const tab = e.currentTarget.dataset.tab;
    this.setData({ tab });
    if (tab === 'rank') this.loadRankPreview();
    // 群组 / 圈子按用户拍板：只留按钮，点了没反应（不做实质功能）
  },

  async loadRankPreview() {
    try {
      const board = await hub.settleAndBoard({ dimension: 'power', period: 'week', regionLevel: 'district' });
      this.setData({ rankPreview: board.list.slice(0, 5), rankOpen: true });
    } catch (e) {
      this.setData({ rankPreview: [], rankOpen: false });
    }
  },

  openChat(e) {
    const id = e.currentTarget.dataset.id;
    const name = e.currentTarget.dataset.name;
    wx.navigateTo({ url: '/pages/chat/chat?peerId=' + id + '&name=' + encodeURIComponent(name) });
  },
  goRank() { wx.navigateTo({ url: '/pages/rank/rank' }); },
  goHome() { wx.switchTab({ url: '/pages/home/home' }); },
});
