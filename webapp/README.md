# webapp · Web 深度工作台

`app/` 是主应用（单页、零构建、可直接静态托管）；`src/` 与 `ui/` 是 2026-12-01 沉淀的分层模块与阶段演示页，`app/` 在它们之上还原了产品的四项主功能并做了增量改造。

## 运行

```bash
cd app
npx serve .        # 或 python -m http.server 8080
```

不填 `index.html` 里的 `ZD_CLOUD` 时以**演示模式**运行：内置演示种子（5 题 / 19 事件 / 本月统计），数据写 localStorage，界面全部可用。

## 目录

```
app/
├── index.html          页面骨架与全部面板
├── app.js              主流程（拍照工作台 / 错题本 / 搭子 / 学情 / 设置）
├── core.js             派生纯函数（学情、掌握度、组卷 pickQuiz、判分 gradeKeyStep）
├── data.js             学科 / 知识点树 / 错因五类
├── model.js            多模型候选链、识别/求解/圈画提示词、乱码闸门、云注入
├── cloud-sdk.js        WorkBuddy 云 SDK 浏览器打包（同源加载，不走外部 CDN）
├── custom-ai.js        自带 API Key（OpenAI 兼容）适配层
├── features.js         搭子（联系人 / 群组 / 圈子 / 英雄榜）
├── features-topic.js   专题自测
├── features-paper.js   组卷打印
├── demo-seed.js        演示种子数据
├── module-bridge.js    技能 / 榜单 / 点赞的独立本地存储桥
├── identity.js · social.js · rank.js · skills.js · redo.js · quiz.js · printpaper.js · graph.js
├── styles.css · features.css
└── tools/
    ├── test-core.mjs        169 项核心层单测
    ├── test-custom-ai.mjs   17 项第三方 AI 适配验证
    └── check-features.mjs   39 项界面改造检查（无头 Edge）
src/                   分层模块：datasource · derived · reflow · confirm · quiz · printpaper · redo · identity · explain · rank · skills
ui/                    阶段演示页：reflow.html · quiz.html · explain.html · rank.html（+ vendor/）
tests/                 harness.js + 225 项阶段断言（test-phase1..5 / test-ui / test-latency-budget）
schema/                01-tables.sql（9 张表）· 02-rls.sql（行级安全）
```

## 说明

- 页面里的「重新标注」「重新识别题干」入口已在 2026-12-07 / 12-08 定为移除，截图批次早于该改动，以代码为准。
- 云同步不是必需路径：演示模式已覆盖完整学习闭环，接云只是把本地数据源换成云端数据源（同接口）。
