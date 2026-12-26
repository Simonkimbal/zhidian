// 错题本是 tabBar 页，wx.navigateTo 不能跳转且 switchTab 不能带 query。
// 与网页版 jumpToWrongbook 等价：筛选条件先落本地缓存，再切 tab，错题本 onShow 读取。
function jumpToWrongbook(filter) {
  filter = filter || {};
  try { wx.setStorageSync('zd_wrongbook_jump', filter); } catch (e) {}
  wx.switchTab({ url: '/pages/wrongbook/wrongbook' });
}

function takeWrongbookJump() {
  let filter = null;
  try {
    filter = wx.getStorageSync('zd_wrongbook_jump') || null;
    if (filter) wx.removeStorageSync('zd_wrongbook_jump');
  } catch (e) {}
  return filter;
}

module.exports = { jumpToWrongbook, takeWrongbookJump };
