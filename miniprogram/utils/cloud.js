// 知点小程序 · 云服务统一入口
const { createMiniProgramWorkBuddyCloud } = require('@tencent-ai/workbuddy-cloud-sdk/miniprogram');
const { createDiagnosticWx } = require('./workbuddy-cloud-diagnostics');

// publicConfig 来自你自己的云服务开通结果，前端仅持有可公开配置，不含任何长期密钥。
// ↓ 公开仓库里是占位符；跑通云同步前请替换为你自己的三项（见 README「快速开始」）。
//   未替换时小程序仍可在演示模式下浏览界面与本地数据，只是云端读写会失败。
const publicConfig = {
  endpoint: 'https://your-cloud-endpoint.example.com',
  publishableKey: 'wbpk_YOUR_PUBLISHABLE_KEY',
  workBuddyOAuthClientId: 'cb_YOUR_OAUTH_CLIENT_ID',
};

const cloud = createMiniProgramWorkBuddyCloud({
  endpoint: publicConfig.endpoint,
  publishableKey: publicConfig.publishableKey,
  workBuddyOAuthClientId: publicConfig.workBuddyOAuthClientId,
  wx: createDiagnosticWx(wx),
});

let cachedSession = null;

async function getSession() {
  const res = await cloud.auth.getSession();
  if (res && !res.error && res.data) cachedSession = res.data;
  return res;
}

async function ensureSession() {
  const res = await getSession();
  if (!res.error && res.data) return { session: res.data, error: null };
  return { session: null, error: res.error || { message: '尚未登录' } };
}

// 微信一键登录：wx.login 拿 code，交给 SDK 换取 WorkBuddy 会话。
function signInWechat() {
  return new Promise((resolve) => {
    wx.login({
      success: async (loginRes) => {
        if (!loginRes.code) {
          resolve({ session: null, error: { message: '微信登录未返回 code' } });
          return;
        }
        try {
          const appid = wx.getAccountInfoSync().miniProgram.appId;
          const res = await cloud.auth.signInWithWechat(loginRes.code, appid);
          if (res && !res.error && res.data) cachedSession = res.data;
          resolve({ session: res && res.data ? res.data : null, error: res ? res.error : { message: '登录失败' } });
        } catch (e) {
          resolve({ session: null, error: { message: (e && e.message) || '登录失败' } });
        }
      },
      fail: (err) => resolve({ session: null, error: { message: (err && err.errMsg) || '微信登录失败' } }),
    });
  });
}

async function signOut() {
  const res = await cloud.auth.signOut();
  cachedSession = null;
  return res;
}

function currentUser() {
  return cachedSession && cachedSession.user ? cachedSession.user : null;
}

module.exports = {
  cloud,
  publicConfig,
  getSession,
  ensureSession,
  signInWechat,
  signOut,
  currentUser,
};
