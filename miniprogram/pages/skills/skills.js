const theme = require('../../utils/theme');
const app = getApp();
const store = require('../../utils/store');
const hub = require('../../utils/hub');

const DEFS = [
  { key: 'recognize', name: '拍照识别', desc: '把试卷照片转录成结构化题目' },
  { key: 'explain', name: '分级讲题', desc: '按概念、方法、完整解析三级提示' },
  { key: 'variant', name: '变式出题', desc: '同知识点换数据出一道新题' },
  { key: 'judge', name: 'AI 判题点评', desc: '标准答案判定后补一句错因点评' },
  { key: 'annotate', name: '题干圈画', desc: '在题干上标出关键条件（实验中）' },
];

const SKILL_TYPES = hub.skillsLib.TYPES; // 外部AI工具 / 提示词 / 自蒸馏skill / 答题工具

Page({
  data: {
    themeStyle: theme.rootStyle(),
    tab: 'builtin',           // builtin | cabinet | submit
    list: [],
    cabinet: { list: [], total: 0, count: 0 },
    types: SKILL_TYPES,
    typeIndex: 0,
    form: {
      name: '', type: SKILL_TYPES[0], scene: '', usage: '',
      effect: '', recommend: '', ref: '', source_declared: false,
    },
    submitMsg: '',
    filterType: '',
  },

  async onLoad() {
    await app.ready();
    this.refreshBuiltin();
    await this.refreshCabinet();
  },

  onShow() {
    this.setData({ themeStyle: theme.rootStyle() });
    this.refreshBuiltin();
    this.refreshCabinet();
  },

  setTab(e) { this.setData({ tab: e.currentTarget.dataset.tab }); },

  refreshBuiltin() {
    const enabled = store.getState().settings.aiSkills || {};
    this.setData({
      list: DEFS.map(function (d) { return Object.assign({}, d, { on: enabled[d.key] !== false }); }),
    });
  },

  toggle(e) {
    const key = e.currentTarget.dataset.key;
    const s = store.getState();
    s.settings.aiSkills[key] = !s.settings.aiSkills[key];
    store.save();
    this.refreshBuiltin();
  },

  async refreshCabinet() {
    const cab = await hub.skills.cabinet('me', { includeOffline: false });
    this.setData({ cabinet: cab });
  },

  onType(e) {
    const idx = Number(e.detail.value);
    this.setData({ 'form.type': this.data.types[idx], typeIndex: idx });
  },
  onField(e) {
    const key = e.currentTarget.dataset.key;
    this.setData({ ['form.' + key]: e.detail.value });
  },
  toggleSource() { this.setData({ 'form.source_declared': !this.data.form.source_declared }); },

  async submitSkill() {
    const f = this.data.form;
    if (!f.name.trim() || !f.scene.trim() || !f.usage.trim()) {
      this.setData({ submitMsg: '名称 / 适用场景 / 使用说明为必填' }); return;
    }
    const card = {
      id: 'SK-' + Date.now() + '-' + Math.floor(Math.random() * 1000),
      name: f.name.trim(), type: f.type, scene: f.scene.trim(), usage: f.usage.trim(),
      effect: f.effect.trim(), recommend: f.recommend.trim(), ref: f.ref.trim(),
      source_declared: !!f.source_declared,
      source: '提交者自述', effectNote: '仅供参考',
    };
    const res = await hub.skills.submit('me', card);
    if (!res.ok) {
      const reasons = {
        NO_NAME: '缺少名称', BAD_TYPE: '类型不合法', NO_SCENE: '缺少适用场景', NO_USAGE: '缺少使用说明',
        AD_CONTENT: '含营销/广告内容，不予收录', NO_SOURCE: '需勾选已标注来源', NO_DEPENDENCY: '自蒸馏 skill 需填写依赖（基于哪个模型/工具）',
        DUPLICATE: '与已有技能卡高度相似，不重复收录',
      };
      this.setData({ submitMsg: '提交未通过：' + (reasons[res.reason] || res.reason) });
      return;
    }
    this.setData({
      submitMsg: '已提交并通过审核，进入技能柜',
      form: { name: '', type: SKILL_TYPES[0], scene: '', usage: '', effect: '', recommend: '', ref: '', source_declared: false },
    });
    await this.refreshCabinet();
    this.setData({ tab: 'cabinet' });
  },

  openSkill(e) {
    const id = e.currentTarget.dataset.id;
    const card = this.data.cabinet.list.filter(function (c) { return c.id === id; })[0];
    if (!card) return;
    wx.showModal({
      title: card.name,
      content: '类型：' + card.type + '\n场景：' + card.scene + '\n说明：' + card.usage +
        '\n效果：' + (card.effect || '未填写') + '\n推荐：' + (card.recommend || '未填写') +
        '\n引用：' + (card.ref || '窗口引用') +
        '\n\n基础 ' + card.computed.base + ' · 采纳 ' + card.computed.adopt + ' · 效果 ' + card.computed.effect +
        ' · 总分 ' + card.computed.score + '\n好评率 ' + card.computed.usefulRate + '%',
      showCancel: false,
    });
  },

  markOffline(e) {
    const id = e.currentTarget.dataset.id;
    const self = this;
    wx.showModal({
      title: '标记待更新', content: '外部工具失效时可标记 offline，不计活跃分但仍展示。确定吗？',
      success: async (res) => {
        if (res.confirm) { await hub.skills.markOffline(id); await self.refreshCabinet(); }
      },
    });
  },
});
