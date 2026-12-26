const theme = require('../../utils/theme');
const app = getApp();
const store = require('../../utils/store');
const hub = require('../../utils/hub');

Page({
  data: {
    themeStyle: theme.rootStyle(),
    report: null,
    subjectRows: [],
    trend: [],
    pendingNames: [],
    masteredNames: [],
  },

  async onLoad() {
    await app.ready();
    this.build();
  },

  onShow() {
    this.setData({ themeStyle: theme.rootStyle() }); if (this.data.report) this.build(); },

  async build() {
    const s = store.getState();
    const report = await hub.redo.parentReport();

    // 学科录入来源占比
    const subjRows = store.subjectStats().map(function (x) {
      return { name: x.name, captured: x.captured, solved: x.solved };
    });

    // 近 7 天录入趋势（只读，不实时监看）
    const days = store.activityDays(2).slice(-7).map(function (d) {
      return { label: d.date.slice(5), captured: d.captured, ok: d.ok, ng: d.ng };
    });

    // 知识点名称映射
    function kpName(id) { const k = store.kpById(id); return k ? k.name : id; }
    const pendingNames = report.pendingKps.slice(0, 8).map(kpName);
    const masteredNames = report.masteredKps.slice(0, 8).map(kpName);

    this.setData({
      report, subjectRows: subjRows, trend: days, pendingNames, masteredNames,
    });
  },

  goRedo() {
    const wb = store.wrongbook();
    if (wb.length) wx.navigateTo({ url: '/pages/redo/redo?qid=' + wb[0].qid });
    else wx.showToast({ title: '暂无错题', icon: 'none' });
  },
});
