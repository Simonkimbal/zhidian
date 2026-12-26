const theme = require('../../utils/theme');
Page({
  data: {
    themeStyle: theme.rootStyle(), error: '', loading: false },
  async login() {
    this.setData({ loading: true, error: '' });
    const r = await getApp().login();
    this.setData({ loading: false, error: r.ok ? '' : (r.error || '登录失败') });
    if (r.ok) {
      wx.showToast({ title: '登录成功' });
      setTimeout(function () { wx.switchTab({ url: '/pages/home/home' }); }, 600);
    }
  },
});
