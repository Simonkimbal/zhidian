const theme = require('../../utils/theme');
const app = getApp();
const store = require('../../utils/store');
const hub = require('../../utils/hub');

Page({
  data: {
    themeStyle: theme.rootStyle(),
    profile: {},
    radarLabels: [],
    badges: [],
    cabinet: { list: [], groups: {}, total: 0, count: 0 },
    seasonRows: [],
    likesReceived: 0,
    // 他人公开主页（从英雄榜点人名进入）：只用榜单公开字段，不读好友备注、不造私有数据
    isViewer: false,
    viewer: null,
  },

  async onLoad(options) {
    await app.ready();
    if (options && options.viewer === '1') {
      this.buildViewer();
      return;
    }
    this.build();
  },

  onShow() {
    this.setData({ themeStyle: theme.rootStyle() });
    if (this.data.profile && this.data.profile.displayName) this.build();
  },

  async build() {
    const s = store.getState();
    const p = s.profile || {};
    const displayName = p.display_name || p.name || '知点同学';
    const systemCode = p.system_code || '（未分配）';

    const radar = hub.profileRadar(s);
    const max = Math.max(10, ...radar.map(function (r) { return r.score; }));
    const radarLabels = radar.map(function (r, i) {
      return { name: r.name, score: r.score };
    });

    // 徽章墙
    const badges = (p.badges || []).slice();
    const masteredCount = s.events.filter(function (e) { return e && e.e === 'mastered'; }).length;
    if (masteredCount >= 1) badges.push({ name: '初露锋芒', desc: '首个知识点达标', icon: '★' });
    if (masteredCount >= 5) badges.push({ name: '渐入佳境', desc: '五个知识点达标', icon: '✦' });
    const capturedCount = s.events.filter(function (e) { return e && e.e === 'captured'; }).length;
    if (capturedCount >= 10) badges.push({ name: '题本建设者', desc: '录入十道错题', icon: '▤' });

    const seasonRows = radar.map(function (r) {
      return { name: r.name, game: r.game, score: r.score, tier: r.tier, tags: r.tags };
    });

    const cabinet = await hub.skills.cabinet('me', { includeOffline: false });

    let likesReceived = 0;
    const likes = s.likes || {};
    Object.keys(likes).forEach(function (k) {
      if (k.endsWith('|me')) likesReceived += likes[k].count || 0;
    });

    this.setData({
      profile: Object.assign({}, p, { displayName, systemCode, initial: displayName.slice(0, 1) }),
      radarLabels, badges, cabinet, seasonRows, likesReceived,
    }, () => this.drawRadar(radar, max));
  },

  // 他人公开主页：数据来自榜单行的真实公开字段，绝不读好友备注、不冒充 TA 的私有数据。
  // 雷达/徽章/技能柜属于本人或需授权，公开视图不展示也不伪造，只给"公开可见"说明。
  buildViewer() {
    let v = null;
    try { v = wx.getStorageSync('rankViewer'); } catch (e) { v = null; }
    if (!v || !v.uid) {
      this.setData({ isViewer: true, viewer: null });
      return;
    }
    const tags = v.tags || [];
    const seasonRows = [{
      name: v.dim || '', game: v.game || '当前赛道', score: v.score,
      tier: v.tier || '', tags: tags, rank: v.rank,
      period: v.period || '', region: v.region || '',
    }];
    const viewer = {
      uid: v.uid,
      displayName: v.name || '匿名玩家',
      systemCode: v.systemCode || '（未分配）',
      initial: v.initial || (v.name || '匿').slice(0, 1),
      rank: v.rank, score: v.score, tier: v.tier || '',
      reputation: v.reputation || 0,
      top3: !!v.top3,
      decoration: v.top3 ? { title: '前三 · 专属装扮' } : {},
      reward: v.reward || {},
      tagLine: tags.join(' · '),
    };
    this.setData({
      isViewer: true, viewer, profile: viewer,
      seasonRows, radarLabels: [], badges: [], likesReceived: viewer.reputation,
      cabinet: { list: [], count: 0 },
    });
  },

  drawRadar(radar, max) {
    const query = wx.createSelectorQuery().in(this);
    query.select('#radarCanvas').fields({ node: true, size: true }).exec((res) => {
      if (!res || !res[0] || !res[0].node) return;
      const canvas = res[0].node;
      const ctx = canvas.getContext('2d');
      const dpr = wx.getWindowInfo ? (wx.getWindowInfo().pixelRatio || 2) : 2;
      const W = res[0].width, H = res[0].height;
      canvas.width = W * dpr; canvas.height = H * dpr;
      ctx.scale(dpr, dpr);
      const cx = W / 2, cy = H / 2 + 6, R = Math.min(W, H) / 2 - 34;
      const n = radar.length;
      const angles = radar.map(function (_, i) { return -Math.PI / 2 + i * 2 * Math.PI / n; });
      function pt(ratio, i) { return [cx + Math.cos(angles[i]) * R * ratio, cy + Math.sin(angles[i]) * R * ratio]; }
      function polygon(ratio) {
        ctx.beginPath();
        for (let i = 0; i < n; i++) { const p = pt(ratio, i); if (i === 0) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]); }
        ctx.closePath();
      }
      // 网格
      ctx.strokeStyle = '#dbe4ee'; ctx.lineWidth = 1;
      [0.25, 0.5, 0.75, 1].forEach(function (r) { polygon(r); ctx.stroke(); });
      angles.forEach(function (a) {
        ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R); ctx.stroke();
      });
      // 数据面
      ctx.beginPath();
      radar.forEach(function (r, i) {
        const p = pt(Math.max(0.05, r.score / max), i);
        if (i === 0) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]);
      });
      ctx.closePath();
      ctx.fillStyle = 'rgba(31,78,121,.22)'; ctx.fill();
      ctx.strokeStyle = '#1f4e79'; ctx.lineWidth = 2; ctx.stroke();
      // 顶点与标签
      ctx.fillStyle = '#1f4e79'; ctx.font = '11px sans-serif'; ctx.textAlign = 'center';
      radar.forEach(function (r, i) {
        const p = pt(Math.max(0.05, r.score / max), i);
        ctx.beginPath(); ctx.arc(p[0], p[1], 3, 0, Math.PI * 2); ctx.fill();
        const lp = pt(1.22, i);
        ctx.fillText(r.name, lp[0], lp[1] + 4);
      });
    });
  },

  goBack() { wx.navigateBack({ delta: 1 }); },
  goRank() { wx.navigateTo({ url: '/pages/rank/rank' }); },
  goSkills() { wx.navigateTo({ url: '/pages/skills/skills' }); },
  goSettings() { wx.navigateTo({ url: '/pages/settings/settings' }); },

  openSkill(e) {
    const id = e.currentTarget.dataset.id;
    const card = this.data.cabinet.list.filter(function (c) { return c.id === id; })[0];
    if (!card) return;
    wx.showModal({
      title: card.name,
      content: '类型：' + card.type + '\n场景：' + card.scene + '\n说明：' + card.usage +
        '\n效果：' + (card.effect || '未填写') + '\n推荐：' + (card.recommend || '未填写') +
        '\n引用：' + (card.ref || '窗口引用') + '\n\n被采纳 ' + (card.adopt_count || 0) +
        ' · 被调用 ' + (card.call_count || 0) + ' · 好评率 ' + card.computed.usefulRate + '%',
      showCancel: false,
    });
  },
});
