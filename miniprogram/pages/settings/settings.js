const theme = require('../../utils/theme');
const store = require('../../utils/store');
const auth = require('../../utils/cloud');
const hub = require('../../utils/hub');
const customAi = require('../../utils/custom-ai');
const model = require('../../utils/model');

const MODE_KEYS = ['auto', 'light', 'dark'];
const MODE_NAMES = ['跟随系统', '浅色', '深色'];
const MOTION_KEYS = ['auto', 'reduce', 'full'];
const MOTION_NAMES = ['跟随系统', '减少动态效果', '保持动态效果'];
const AI_PRESETS = ['DeepSeek', '豆包（火山方舟）', '通义千问（百炼）', '自定义（OpenAI 兼容）'];
const AI_PRESET_KEYS = ['deepseek', 'doubao', 'qianwen', 'custom'];

Page({
  data: {
    themeStyle: theme.rootStyle(),
    mode: 'guest', profile: {}, skin: 'paper',
    loginError: '', nicknameDraft: '', avatarUrl: '',
    systemCode: '', nameChanged: false, nameHint: '',
    hideExactRegion: false,
    aiReady: false, engineName: '未接入 AI', aiStatus: '',
    skillsOpen: false,
    modeNames: MODE_NAMES, modeIndex: 0,
    motionNames: MOTION_NAMES, motionIndex: 0,
    aiPresets: AI_PRESETS, aiPresetIndex: 0,
    customBase: '', customKey: '', customModel: '', customVision: '', customAiStatus: '',
  },

  async onShow() {
    this.setData({ themeStyle: theme.rootStyle() });
    const app = getApp();
    await app.ready();
    const s = store.getState();
    if (!s.profile.display_name) {
      s.profile.display_name = s.profile.name || '知点同学';
      s.profile.name_changed = !!s.profile.nicknameEdited;
    }
    if (!s.profile.system_code) s.profile.system_code = hub.identityLib.genSystemCode();
    store.save();
    const privacy = s.profile.privacy || {};
    const cai = customAi.read();
    const customOn = customAi.isEnabled(cai);
    const cloudOn = app.globalData.mode === 'cloud';
    this.setData({
      mode: app.globalData.mode,
      profile: s.profile,
      skin: s.settings.skin,
      loginError: app.globalData.loginError || '',
      nicknameDraft: s.profile.display_name || s.profile.name || '',
      avatarUrl: s.profile.avatarUrl || '',
      systemCode: s.profile.system_code || '',
      nameChanged: !!s.profile.name_changed,
      hideExactRegion: !!privacy.hideExactRegion,
      aiReady: customOn || cloudOn,
      engineName: customOn ? '自带 AI（' + ((customAi.PRESETS[cai.preset] || {}).name || 'OpenAI 兼容') + '）'
        : (cloudOn ? 'WorkBuddy 免密钥' : '未接入 AI'),
      aiStatus: customOn
        ? ('拍题与讲题走你自己的 API Key（' + (cai.vision || cai.model) + '），无需 WorkBuddy 登录；仅存本机，不跨设备同步。')
        : (cloudOn ? '已连接 WorkBuddy 免密钥 AI，错题与学情同时云端同步。'
          : '未接入 AI：可微信登录使用免密钥 AI，或在下方填写自带 AI 的 API Key。'),
      modeIndex: Math.max(0, MODE_KEYS.indexOf(s.settings.mode || 'auto')),
      motionIndex: Math.max(0, MOTION_KEYS.indexOf(s.settings.motion || 'auto')),
      aiPresetIndex: Math.max(0, AI_PRESET_KEYS.indexOf(cai.preset)),
      customBase: cai.baseUrl || '', customKey: '', customModel: cai.model || '', customVision: cai.vision || '',
      customAiStatus: customOn
        ? ('已启用 · Key ' + customAi.maskKey(cai.key) + ' · 模型 ' + (cai.vision || cai.model))
        : '未配置：留空 Key 表示保留原 Key；地址与模型必填。',
    });
  },

  async login() {
    const app = getApp();
    const res = await app.login();
    if (!res.ok) this.setData({ loginError: res.error || '登录失败' });
    else this.onShow();
  },
  async logout() { await getApp().logout(); this.onShow(); },

  onChooseAvatar(e) {
    const url = e.detail.avatarUrl;
    const s = store.getState();
    s.profile.avatarUrl = url;
    store.save();
    this.setData({ avatarUrl: url });
  },
  onNickname(e) { this.setData({ nicknameDraft: e.detail.value }); },
  async saveNickname() {
    const draft = (this.data.nicknameDraft || '').trim();
    const s = store.getState();
    if (s.profile.name_changed) {
      this.setData({ nameHint: '昵称已修改过一次，不可再改（防刷榜）' });
      return;
    }
    const chk = hub.identityLib.checkNickname(draft);
    if (!chk.ok) {
      const reasons = { EMPTY: '昵称不能为空', TOO_LONG: '昵称不超过 16 字', IDENTIFIABLE: '不能包含真名 / 学校 / 班级等可识别信息' };
      this.setData({ nameHint: reasons[chk.reason] || '昵称不合规' });
      return;
    }
    const res = await hub.identity.rename(chk.value, {});
    if (!res.ok) {
      this.setData({ nameHint: res.reason === 'RENAME_LOCKED' ? '昵称已修改过一次，不可再改' : '修改失败' });
      return;
    }
    s.profile.display_name = chk.value;
    s.profile.name = chk.value;
    s.profile.name_changed = true;
    s.profile.nicknameEdited = true;
    store.save();
    this.setData({ profile: s.profile, nicknameDraft: chk.value, nameChanged: true, nameHint: '昵称已更新（本次为唯一一次修改机会）' });
    wx.showToast({ title: '已保存' });
  },

  togglePrivacy(e) {
    const key = e.currentTarget.dataset.key;
    const s = store.getState();
    if (!s.profile.privacy) s.profile.privacy = {};
    s.profile.privacy[key] = !s.profile.privacy[key];
    store.save();
    this.setData({ hideExactRegion: !!s.profile.privacy.hideExactRegion });
  },

  goProfile() { wx.navigateTo({ url: '/pages/profile/profile' }); },
  goParent() { wx.navigateTo({ url: '/pages/parent/parent' }); },
  goSkills() { wx.navigateTo({ url: '/pages/skills/skills' }); },

  toggleSkills() { this.setData({ skillsOpen: !this.data.skillsOpen }); },
  onMode(e) {
    const idx = Number(e.detail.value) || 0;
    const s = store.getState();
    s.settings.mode = MODE_KEYS[idx] || 'auto';
    store.save();
    this.setData({ modeIndex: idx, themeStyle: theme.rootStyle() });
  },
  onMotion(e) {
    const idx = Number(e.detail.value) || 0;
    const s = store.getState();
    s.settings.motion = MOTION_KEYS[idx] || 'auto';
    store.save();
    this.setData({ motionIndex: idx });
  },

  onAiPreset(e) {
    const idx = Number(e.detail.value) || 0;
    const key = AI_PRESET_KEYS[idx] || 'custom';
    const p = customAi.PRESETS[key] || customAi.PRESETS.custom;
    const patch = { aiPresetIndex: idx };
    // 只在用户没填过时带出预设值，避免覆盖自定义地址/模型。
    if (!this.data.customBase) patch.customBase = p.baseUrl;
    if (!this.data.customModel) patch.customModel = p.model;
    if (!this.data.customVision) patch.customVision = p.vision;
    this.setData(patch);
  },
  onCustomBase(e) { this.setData({ customBase: e.detail.value }); },
  onCustomKey(e) { this.setData({ customKey: e.detail.value }); },
  onCustomModel(e) { this.setData({ customModel: e.detail.value }); },
  onCustomVision(e) { this.setData({ customVision: e.detail.value }); },

  saveCustomAi() {
    const cur = customAi.read();
    const baseUrl = (this.data.customBase || '').trim();
    const key = (this.data.customKey || '').trim();
    const modelName = (this.data.customModel || '').trim();
    const vision = (this.data.customVision || '').trim();
    if (!baseUrl || !modelName || (!key && !cur.key)) {
      this.setData({ customAiStatus: '请填写 API 地址、文本模型和 API Key（已配置时 Key 可留空）。' });
      return;
    }
    const cfg = customAi.save({
      enabled: true,
      preset: AI_PRESET_KEYS[this.data.aiPresetIndex] || 'custom',
      baseUrl, key: key || cur.key, model: modelName, vision,
    });
    getApp().refreshAiState();
    this.setData({
      customKey: '',
      customAiStatus: '已启用 · Key ' + customAi.maskKey(cfg.key) + ' · 模型 ' + (cfg.vision || cfg.model),
      engineName: '自带 AI（' + ((customAi.PRESETS[cfg.preset] || {}).name || 'OpenAI 兼容') + '）',
      aiReady: true,
    });
    wx.showToast({ title: '已保存并启用' });
  },
  clearCustomAi() {
    customAi.clear();
    getApp().refreshAiState();
    this.setData({
      customBase: '', customKey: '', customModel: '', customVision: '',
      customAiStatus: '未配置：留空 Key 表示保留原 Key；地址与模型必填。',
      engineName: getApp().globalData.mode === 'cloud' ? 'WorkBuddy 免密钥' : '未接入 AI',
      aiReady: getApp().globalData.aiReady,
    });
    wx.showToast({ title: '已清除自带 AI' });
  },
  async testCustomAi() {
    if (!customAi.isEnabled()) {
      this.setData({ customAiStatus: '请先保存完整的 API 地址、Key 与文本模型。' });
      return;
    }
    this.setData({ customAiStatus: '正在测试连接…' });
    try {
      const reply = await model.chat('只回复两个字：成功。', { temperature: 0 });
      this.setData({ customAiStatus: '连接成功：' + String(reply || '').slice(0, 16) });
      wx.showToast({ title: '连接成功' });
    } catch (e) {
      const kind = model.errorKind(e);
      let msg = (e && e.message) || '连接失败';
      if (kind === 'customAuth') msg = 'API Key 无效或没有权限访问该模型';
      else if (kind === 'customDomain') msg = '该地址未加入小程序 request 合法域名';
      else if (kind === 'timeout') msg = '平台 15 秒内未返回，可换模型重试';
      this.setData({ customAiStatus: '测试失败：' + msg });
      wx.showToast({ title: '测试失败', icon: 'none' });
    }
  },

  setSkin(e) {
    const skin = e.currentTarget.dataset.skin;
    const s = store.getState();
    s.settings.skin = skin;
    store.save();
    this.setData({ skin, themeStyle: theme.rootStyle() });
    wx.showToast({ title: '已切换「' + theme.THEMES[skin].name + '」', icon: 'none' });
  },

  resetDemo() {
    wx.showModal({
      title: '重置为演示数据', content: '将联系人、榜单、技能柜恢复为演示数据，错题记录不变。确定吗？',
      success: (res) => {
        if (!res.confirm) return;
        const s = store.getState();
        s.contacts = []; s.groups = []; s.circles = [];
        store.seedDemo();
        store.save();
        wx.showToast({ title: '已重置' });
      },
    });
  },

  exportData() {
    const text = store.exportJSON();
    const path = wx.env.USER_DATA_PATH + '/知点备份-' + store.dayKey(Date.now()) + '.json';
    try {
      wx.getFileSystemManager().writeFileSync(path, text, 'utf8');
      if (wx.shareFileMessage) wx.shareFileMessage({ filePath: path, fail() {} });
      else wx.setClipboardData({ data: text });
    } catch (e) { wx.showToast({ title: '导出失败', icon: 'none' }); }
  },
  exportDiag() {
    const s = store.getState();
    const diag = {
      app: '知点小程序', version: '2026-12-08',
      mode: getApp().globalData.mode, skin: s.settings.skin, aiReady: getApp().globalData.aiReady,
      counts: { questions: Object.keys(s.questions || {}).length, events: (s.events || []).length, contacts: (s.contacts || []).length },
      hasCustomAi: customAi.isEnabled(),
    };
    const text = JSON.stringify(diag, null, 2);
    const path = wx.env.USER_DATA_PATH + '/知点诊断-' + store.dayKey(Date.now()) + '.json';
    try {
      wx.getFileSystemManager().writeFileSync(path, text, 'utf8');
      if (wx.shareFileMessage) wx.shareFileMessage({ filePath: path, fail() {} });
      else wx.setClipboardData({ data: text });
    } catch (e) { wx.showToast({ title: '导出失败', icon: 'none' }); }
  },
  importData() {
    wx.chooseMessageFile({
      count: 1, type: 'file', extension: ['json'],
      success: (res) => {
        const file = res.tempFiles && res.tempFiles[0];
        if (!file) return;
        try {
          const text = wx.getFileSystemManager().readFileSync(file.path, 'utf8');
          const r = store.importJSON(text);
          wx.showToast({ title: r.ok ? '导入成功' : (r.error || '导入失败'), icon: r.ok ? 'success' : 'none' });
          if (r.ok) this.onShow();
        } catch (e) { wx.showToast({ title: '读取失败', icon: 'none' }); }
      },
    });
  },
  resetData() {
    wx.showModal({
      title: '清空为空白起点', content: '将删除所有错题与练习记录，保留称呼与设置；操作前会先自动下载一份备份。确定吗？',
      success: (res) => {
        if (!res.confirm) return;
        try { const text = store.exportJSON(); const path = wx.env.USER_DATA_PATH + '/知点清空前备份-' + store.dayKey(Date.now()) + '.json'; wx.getFileSystemManager().writeFileSync(path, text, 'utf8'); } catch (e) {}
        store.resetBlank();
        wx.showToast({ title: '已清空' });
        this.onShow();
      },
    });
  },
});
