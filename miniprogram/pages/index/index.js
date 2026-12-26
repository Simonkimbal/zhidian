const theme = require('../../utils/theme');
const store = require('../../utils/demo-store');

function wrapText(ctx, text, x, y, maxWidth, lineHeight, maxLines) {
  const lines = [];
  let line = '';
  for (let i = 0; i < text.length; i += 1) {
    const test = line + text.charAt(i);
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = text.charAt(i);
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  const count = Math.min(lines.length, maxLines);
  for (let i = 0; i < count; i += 1) {
    ctx.fillText(lines[i], x, y + i * lineHeight);
  }
}

Page({
  data: {
    themeStyle: theme.rootStyle(),
    questions: [],
    selectedId: '',
    shareImage: '',
    sharePath: '',
    cardReady: false,
    cardError: false,
  },

  onLoad() {
    const questions = store.listQuestions();
    const first = questions.length ? questions[0] : null;
    this.setData({ questions: questions, selectedId: first ? first.id : '' });
    if (first) this.prepareCard(first);
  },

  onSelect(event) {
    const id = event.currentTarget.dataset.id;
    const question = store.getQuestion(id);
    if (!question) return;
    this.setData({ selectedId: id, shareImage: '', sharePath: '', cardReady: false, cardError: false });
    this.prepareCard(question);
  },

  prepareCard(question) {
    const share = store.createShare(question.id);
    if (!share) return;
    const query = wx.createSelectorQuery();
    query.select('#shareCanvas').fields({ node: true, size: true }).exec((res) => {
      if (!res || !res[0] || !res[0].node) {
        this.setData({ cardError: true });
        return;
      }
      const canvas = res[0].node;
      const ctx = canvas.getContext('2d');
      const dpr = wx.getSystemInfoSync().pixelRatio || 1;
      canvas.width = 500 * dpr;
      canvas.height = 400 * dpr;
      ctx.scale(dpr, dpr);

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, 500, 400);
      ctx.fillStyle = '#eaf2ff';
      ctx.fillRect(0, 0, 500, 96);
      ctx.fillStyle = '#1f4e79';
      ctx.font = '500 24px sans-serif';
      ctx.fillText('知点错题卡', 28, 44);
      ctx.fillStyle = '#5b6b7b';
      ctx.font = '13px sans-serif';
      ctx.fillText(question.grade + ' · ' + question.subject + ' · ' + question.type, 28, 76);

      ctx.fillStyle = '#1f2933';
      ctx.font = '500 18px sans-serif';
      wrapText(ctx, question.stem, 28, 138, 444, 30, 4);

      ctx.fillStyle = '#52606d';
      ctx.font = '14px sans-serif';
      ctx.fillText('知识点：' + question.kp, 28, 278);
      ctx.fillText('主要错因：' + question.cause, 28, 310);

      ctx.fillStyle = '#7b8794';
      ctx.font = '12px sans-serif';
      ctx.fillText('点开卡片，直接进入错题本', 28, 366);

      wx.canvasToTempFilePath({
        canvas: canvas,
        success: (result) => {
          this.setData({
            shareImage: result.tempFilePath,
            sharePath: '/pages/question/detail?shareId=' + share.shareId + '&token=' + share.token,
            cardReady: true,
            cardError: false,
          });
        },
        fail: () => {
          this.setData({ cardError: true });
        },
      }, this);
    });
  },

  onShareAppMessage() {
    const selected = store.getQuestion(this.data.selectedId);
    const title = selected ? '错题卡｜' + selected.kp + '｜' + selected.type : '知点错题卡';
    return {
      title: title,
      imageUrl: this.data.shareImage || '',
      path: this.data.sharePath || '/pages/index/index',
    };
  },
});
