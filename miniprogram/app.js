try {
  require('@tencent-ai/workbuddy-analytics').init({ applicationId: 'YOUR_APPLICATION_ID' }); // 换成你自己的应用 ID；占位符下埋点不生效，不影响功能
} catch (_) {}

const store = require('./utils/store');
const auth = require('./utils/cloud');
const customAi = require('./utils/custom-ai');

App({
  globalData: {
    appName: '知点',
    mode: 'guest',
    ready: false,
    launchOptions: null,
    shareParams: null,
    loginError: '',
    // AI 就绪 = 有 WorkBuddy 会话（免密钥网关）或已配置自带 AI；与是否登录解耦
    aiReady: false,
  },

  onLaunch(options) {
    this.globalData.launchOptions = options;
    this.globalData.shareParams = this.parseShare(options);
    this.readyPromise = this.prepare();
  },

  onShow(options) {
    this.globalData.launchOptions = options;
    const sp = this.parseShare(options);
    if (sp.shareId) this.globalData.shareParams = sp;
  },

  parseShare(options) {
    const q = (options && options.query) || {};
    return { shareId: q.shareId || '', token: q.token || '', from: q.from || '' };
  },

  /* 迁移旧版 state.settings.customAi 到本地独立存储，并刷新 AI 就绪状态。
     迁移后立刻保存一次，把可能已上传过云的密钥从 zd_states 里清掉。 */
  refreshAiState() {
    const s = store.getState();
    if (customAi.migrateFromState(s)) store.save();
    this.globalData.aiReady = customAi.isEnabled() || this.globalData.mode === 'cloud';
    return this.globalData.aiReady;
  },

  async prepare() {
    const local = await store.load(false);
    this.globalData.mode = local.mode;
    this.refreshAiState();
    const session = await auth.ensureSession();
    if (session.error || !session.session) {
      // 微信内尝试静默登录；H5 预览无法完成真实 wx.login，保留演示模式。
      const signed = await auth.signInWechat();
      if (!signed.error && signed.session) {
        const cloudState = await store.load(false);
        this.globalData.mode = cloudState.mode;
        this.refreshAiState();
        this.globalData.loginError = '';
      } else {
        this.globalData.loginError = signed.error && signed.error.message ? signed.error.message : '未登录';
      }
    }
    this.globalData.ready = true;
    return { mode: this.globalData.mode };
  },

  ready() {
    if (!this.readyPromise) this.readyPromise = this.prepare();
    return this.readyPromise;
  },

  async login() {
    const res = await auth.signInWechat();
    if (!res.error && res.session) {
      const s = await store.load(false);
      this.globalData.mode = s.mode;
      this.refreshAiState();
      this.globalData.loginError = '';
      return { ok: true };
    }
    this.globalData.loginError = res.error && res.error.message ? res.error.message : '登录失败';
    return { ok: false, error: this.globalData.loginError };
  },

  async logout() {
    await auth.signOut();
    this.globalData.mode = 'guest';
    await store.load(true);
    this.refreshAiState();
    return { ok: true };
  },
});
