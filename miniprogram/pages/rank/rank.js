const theme = require('../../utils/theme');
const app = getApp();
const store = require('../../utils/store');
const hub = require('../../utils/hub');

Page({
  data: {
    themeStyle: theme.rootStyle(),
    dims: [],
    dimIndex: 0,
    dim: 'power',
    dimMeta: {},
    regions: ['district', 'city', 'province', 'national'],
    regionNames: ['区级', '市级', '省级', '全国'],
    regionIndex: 0,
    regionLevel: 'district',
    periods: ['week', 'season'],
    periodNames: ['周榜', '赛季'],
    periodIndex: 0,
    period: 'week',
    board: { list: [], me: null, total: 0 },
    loading: true,
    likedMap: {},
  },

  onLoad(options) {
    const dims = hub.rankLib.DIMENSIONS.map(function (d) {
      return { key: d.key, name: d.name, game: d.game, desc: d.desc };
    });
    this.setData({ dims, dimMeta: hub.rankLib.DIMENSIONS });
    if (options && options.dim) {
      const idx = dims.findIndex(function (d) { return d.key === options.dim; });
      if (idx >= 0) this.setData({ dimIndex: idx, dim: dims[idx].key });
    }
    this.refresh();
  },

  onShow() {
    this.setData({ themeStyle: theme.rootStyle() });
    if (!this.data.loading) this.refresh();
  },

  async refresh() {
    this.setData({ loading: true });
    await app.ready();
    try {
      const board = await hub.settleAndBoard({
        dimension: this.data.dim,
        period: this.data.period,
        regionLevel: this.data.regionLevel,
      });
      // 标注我已点赞的对象：点赞 key = dim|season|uid
      const likes = store.getState().likes || {};
      const myUid = 'me';
      const likedMap = {};
      board.list.forEach(function (r) {
        const key = board.dimension + '|' + (board.season || '') + '|' + r.uid;
        const row = likes[key];
        likedMap[r.uid] = !!(row && row.users && row.users[myUid]);
      });
      this.setData({ board, likedMap, loading: false });
    } catch (e) {
      this.setData({ loading: false });
      wx.showToast({ title: '榜单加载失败', icon: 'none' });
    }
  },

  switchDim(e) {
    const idx = Number(e.currentTarget.dataset.index);
    const d = this.data.dims[idx];
    this.setData({ dimIndex: idx, dim: d.key }, () => this.refresh());
  },

  onRegion(e) {
    const idx = Number(e.detail.value);
    this.setData({ regionIndex: idx, regionLevel: this.data.regions[idx] }, () => this.refresh());
  },

  onPeriod(e) {
    const idx = Number(e.detail.value);
    this.setData({ periodIndex: idx, period: this.data.periods[idx] }, () => this.refresh());
  },

  async like(e) {
    const uid = e.currentTarget.dataset.uid;
    if (uid === 'me') { wx.showToast({ title: '不能给自己点赞', icon: 'none' }); return; }
    await hub.rank.like(this.data.dim, this.data.board.season, uid, 'me');
    wx.showToast({ title: '声望 +1', icon: 'none' });
    this.refresh();
  },

  // 点人名看 TA 的公开主页：用榜单行真实公开数据交接，不读备注、不造私有数据。
  // 个人主页详情只给公开可见字段（昵称/代号/赛道名次/分数/段位/标签/声望/装扮）。
  viewProfile(e) {
    const uid = e.currentTarget.dataset.uid;
    if (!uid) return;
    if (uid === 'me') { wx.navigateTo({ url: '/pages/profile/profile' }); return; }
    const row = (this.data.board.list || []).filter(function (r) { return r.uid === uid; })[0];
    if (!row) return;
    const dimMeta = this.data.dimMeta[this.data.dimIndex] || {};
    const viewer = {
      uid: row.uid, name: row.name, systemCode: row.systemCode, tier: row.tier,
      score: row.score, rank: row.rank, tags: row.tags || [], reputation: row.reputation || 0,
      top3: !!row.top3, reward: row.reward || {},
      game: dimMeta.game || '', dim: this.data.dim,
      period: this.data.periodNames[this.data.periodIndex],
      region: this.data.regionNames[this.data.regionIndex],
      initial: (row.name || '匿').slice(0, 1),
    };
    try { wx.setStorageSync('rankViewer', viewer); } catch (err) { /* 存储不可用则退化为匿名展示 */ }
    wx.navigateTo({ url: '/pages/profile/profile?viewer=1' });
  },

  goProfile() {
    wx.navigateTo({ url: '/pages/profile/profile' });
  },
});
