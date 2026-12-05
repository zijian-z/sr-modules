# sr-modules

个人 Shadowrocket 模块合集。每个模块一个目录，包含模块配置（`.conf`）与所需脚本。

## 模块列表

### 🆁🆄🆃🅴🆁🆂 Reuters 自动翻译

为 Reuters iOS App 生成中英双语对照：标题（`headlines.basic`）与正文段落（`content_elements[].content`）追加 Google 翻译译文。

- 安装地址：
  ```
  https://raw.githubusercontent.com/zijian-z/sr-modules/main/reuters-translate/REUTERS.conf
  ```
- Reuters App 为 webview 架构：文章正文来自 `www.reuters.com` 文章路径返回的 JSON 页面模型；模块拦截常见板块路径（world/business/markets/legal/technology/politics/sustainability/sports/lifestyle/investigates）的响应，非 JSON（图片/脚本）自动放行
- 依赖：需在 Shadowrocket 中开启 HTTPS 解密（MITM）并安装信任根证书；拒绝 `reuters.com` / `reutersmedia.net` 的 QUIC 强制走 TCP
- 列表页/图片等无正文响应自动跳过；翻译接口三域名自动降级
- 目标语言可在模块参数中修改（默认 `zh-CN`）
- 遇到未覆盖的板块路径（文章没翻译且调试通知显示脚本已运行）时，往 conf 的 pattern 里加该板块前缀即可

### WSJ AI 英语精读

在 WSJ iOS App 的原生文章页阅读英文。GLM-5.3-Flash 只在少量有阅读难点的段落后加「英语笔记」，解释词组在文中的含义，必要时拆解长句。比如 `price in＝提前反映在价格里`。

- [安装 WSJ AI 英语精读](https://raw.githubusercontent.com/zijian-z/sr-modules/main/wsj-ai-reading/WSJ-AI-Reading.conf)
- 在 Shadowrocket 打开「配置 → 模块 → WSJ AI 英语精读 → 编辑参数」，填写 `ZAI_API_KEY`。脚本会清理粘贴时附带的首尾空白和零宽空格。
- 需开启 HTTPS 解密并信任根证书。与下方 Google 模块拦截同一文章接口，启用其中一个即可。已读文章可能命中 App 缓存，首次验证可打开一篇未读文章。
- 模块通过 Z.AI 通用 API 生成注释，发送的内容仅包括标题、副标题和正文中的文本，长度有上限（约 16,000 个字符）。调用需要账户开通 `GLM-5.3-Flash` 通用 API 并有可用余额或资源包。[Coding Plan 额度仅适用于 Z.AI 官方支持的工具](https://docs.z.ai/legal-agreement/subscription-terms)，无法用于此模块。
- 同一篇文章的重复请求复用正在生成的结果。最近一篇的注释在设备上复用 15 分钟。生成期间打开另一篇文章时本次显示英文原文，收到 HTTP 429 后暂停发出新请求 30 秒。
- 缺少 Key、请求失败或超时时，WSJ 会照常显示英文原文。相同错误在 1 分钟内只提示一次。需要确认脚本是否触发时，可以把「调试通知」设为「开」。

### 🆆🆂🅹 WSJ 自动翻译

为 WSJ iOS App 生成中英双语对照：原生文章（标题、副标题与正文逐段）与 **Webview 互动文章**（HTML 正文段落）追加 Google 翻译译文。

- 安装地址：
  ```
  https://raw.githubusercontent.com/zijian-z/sr-modules/main/wsj-translate/WSJ.conf
  ```
- 依赖：需在 Shadowrocket 中开启 HTTPS 解密（MITM）并安装信任根证书
- 原生文章：拦截 `shared-data.dowjones.io` 的 GraphQL `ArticleContent` 响应，翻译后写回
- Webview 文章：拦截 `webview.wsj.com/webview/` 的 HTML，剥离 script/style 后提取 h1/h2/h3/p 段落，译文以带样式段落插在原文之后（730KB 长文实测约 6 秒）
- 拒绝 `dowjones.io` 与 `webview.wsj.com` 的 QUIC（UDP 443）以强制走可解密的 TCP
- 翻译接口：Google 翻译免费接口（`translate_a/single`），三个等价域名自动降级重试
- **已读文章命中 App 本地缓存时不会发请求，模块无从介入——对文章下拉刷新可强制重新请求**（已抓包实测），译文会写回缓存，之后再打开保持双语
- 诊断方法：模块参数开「调试通知」后打开文章——完全不弹通知 = 缓存命中（下拉刷新即可）；弹「已译 N/M 段」= 正常；弹「0 段需要翻译」= 结构异常；弹「翻译失败」= 接口问题
- 目标语言可在模块参数中修改（默认 `zh-CN`，支持 `zh-TW` / `zh-HK` / `ja` / `ko` 等）
- 脚本地址带 `?v=` 版本号：脚本更新后无需重装模块；模块配置（.conf）变更仍需删掉重装

## 目录结构

```
sr-modules/
├── README.md
├── reuters-translate/
│   ├── REUTERS.conf
│   └── reuters_translate.js
├── wsj-ai-reading/
│   ├── WSJ-AI-Reading.conf
│   └── wsj_ai_reading.js
└── wsj-translate/
    ├── WSJ.conf
    ├── wsj_translate.js           # 原生文章(GraphQL)
    └── wsj_webview_translate.js   # Webview 文章(HTML)
```

新增模块时：新建 `<模块名>/` 目录，放入 `.conf` 与脚本，脚本地址引用本仓库 raw 链接，并更新本 README。
