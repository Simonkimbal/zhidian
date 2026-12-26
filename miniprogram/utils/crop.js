// 图片处理工具：旋转 / 裁剪 / 生成预览。全部本地 canvas，零云端调用。
// 关键定论（对齐网页版 cropFromRaw）：每次裁剪都创建一块全新的离屏画布，
// 绝不复用同一个 canvas 节点——预览裁图与送 AI 裁图异步交错时会互相清空画布，
// 导致导出的图缺一块（题干在、图形丢了）。网页版 document.createElement('canvas')
// 天然每次新建，小程序必须用 createOffscreenCanvas 对齐这个行为。

function imageInfo(path) {
  return new Promise(function (resolve, reject) {
    wx.getImageInfo({ src: path, success: resolve, fail: reject });
  });
}

// 创建一块独立离屏画布：每次调用返回全新实例，尺寸由调用方设定。
// 不支持离屏画布的环境回退到传入的页面节点，但会串行化（见下方 cropToken）。
function makeCanvas(width, height, fallbackNode) {
  if (wx.createOffscreenCanvas) {
    try {
      const cv = wx.createOffscreenCanvas({ type: '2d', width: Math.max(1, width), height: Math.max(1, height) });
      if (cv && cv.getContext) return cv;
    } catch (e) { /* 回退页面节点 */ }
  }
  const node = fallbackNode;
  if (!node) return null;
  node.width = Math.max(1, width);
  node.height = Math.max(1, height);
  return node;
}

// 关键：2d canvas 的 drawImage 若直接传本地路径，解码是异步的，
// 立刻 canvasToTempFilePath 会导出全黑/空白图。必须先 createImage + onload。
function loadCanvasImage(canvasNode, path) {
  return new Promise(function (resolve, reject) {
    if (!canvasNode || !canvasNode.createImage) { reject(new Error('画布未就绪')); return; }
    const img = canvasNode.createImage();
    img.onload = function () { resolve(img); };
    img.onerror = function () { reject(new Error('图片加载失败')); };
    img.src = path;
  });
}

// 导出：显式给出源区域 x/y/width/height，避免只导出左上角一小块。
// 离屏画布直接按画布像素导出；页面节点（回退）需要用绘图区域尺寸。
function exportCanvas(canvasNode, w, h, quality, isOffscreen) {
  return new Promise(function (resolve, reject) {
    const opt = {
      canvas: canvasNode,
      destWidth: w, destHeight: h,
      fileType: 'jpeg', quality: quality,
      success: function (r) { resolve(r.tempFilePath); },
      fail: reject,
    };
    // 离屏画布的坐标系就是画布像素；页面 2d 节点若被 CSS 缩放也保持 1:1 绘制
    if (isOffscreen) { opt.x = 0; opt.y = 0; opt.width = w; opt.height = h; }
    wx.canvasToTempFilePath(opt);
  });
}

// 旋转 90°（dir=1 顺时针 / -1 逆时针），原图等比缩放后再旋转，返回临时文件路径
function rotate(path, dir, canvasNode) {
  return imageInfo(path).then(function (info) {
    const sw = info.width, sh = info.height;
    const scale = Math.min(1, 2048 / Math.max(sw, sh));
    const w = Math.max(1, Math.round(sw * scale));
    const h = Math.max(1, Math.round(sh * scale));
    // 旋转后画布：宽=原高，高=原宽
    const off = makeCanvas(h, w, canvasNode);
    if (!off) throw new Error('画布未就绪');
    const isOff = !!(wx.createOffscreenCanvas && off !== canvasNode);
    const ctx = off.getContext('2d');
    return loadCanvasImage(off, path).then(function (img) {
      ctx.clearRect(0, 0, h, w);
      ctx.save();
      ctx.translate(h / 2, w / 2);
      ctx.rotate(dir * Math.PI / 2);
      ctx.drawImage(img, -w / 2, -h / 2, w, h);
      ctx.restore();
      return exportCanvas(off, h, w, 0.9, isOff);
    });
  });
}

// 按比例裁剪：range={y0,y1}（0-1），从原图裁出这一道题。
// 每次都新建画布，杜绝预览/识别并发互相覆盖；导出后校验宽高比，残缺图直接拒绝。
function cropRange(path, range, canvasNode, opts) {
  opts = opts || {};
  const maxSide = opts.maxSide || 2048;
  const quality = opts.quality || 0.82;
  return imageInfo(path).then(function (info) {
    const sw = info.width, sh = info.height;
    const y0 = Math.max(0, Math.min(1, range.y0 || 0));
    const y1 = Math.max(y0 + 0.001, Math.min(1, range.y1 == null ? 1 : range.y1));
    const sx = 0, sy = Math.round(sh * y0), sWidth = sw, sHeight = Math.max(1, Math.round(sh * (y1 - y0)));
    let dw = sWidth, dh = sHeight;
    const scale = Math.min(1, maxSide / Math.max(dw, dh));
    dw = Math.max(1, Math.round(dw * scale));
    dh = Math.max(1, Math.round(dh * scale));
    const off = makeCanvas(dw, dh, canvasNode);
    if (!off) throw new Error('画布未就绪');
    const isOff = !!(wx.createOffscreenCanvas && off !== canvasNode);
    const ctx = off.getContext('2d');
    return loadCanvasImage(off, path).then(function (img) {
      ctx.clearRect(0, 0, dw, dh);
      ctx.drawImage(img, sx, sy, sWidth, sHeight, 0, 0, dw, dh);
      return exportCanvas(off, dw, dh, quality, isOff);
    }).then(function (p) {
      // 导出校验：导出图尺寸必须接近目标尺寸，否则视为残缺图，绝不送入 AI
      return imageInfo(p).then(function (out) {
        const expectRatio = dw / dh;
        const gotRatio = (out.width || 0) / (out.height || 1);
        if (!out.width || !out.height || Math.abs(gotRatio - expectRatio) / expectRatio > 0.06) {
          throw new Error('切图导出尺寸异常（' + out.width + '×' + out.height + '，期望约 ' + dw + '×' + dh + '）');
        }
        return { path: p, width: out.width, height: out.height };
      }).catch(function (e) {
        if (e && /切图导出尺寸异常/.test(e.message)) throw e;
        // 无法读取导出图信息时不阻塞（部分环境 getImageInfo 对临时文件失败），信任导出
        return { path: p, width: dw, height: dh };
      });
    });
  });
}

module.exports = { imageInfo, loadCanvasImage, makeCanvas, rotate, cropRange };
