// 旧识别独立页：链路已收进拍错题工作台（同一界面浮层），此页仅作兼容跳转。
Page({
  onLoad() {
    wx.setStorageSync('zd_capture_auto', 'result');
    wx.redirectTo({ url: '/pages/capture/capture' });
  },
});
