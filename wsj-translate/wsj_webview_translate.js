(() => {
  const DEFAULT_TARGET_LANGUAGE = "zh-CN";
  const SEPARATOR = "\n|||\n";
  const CHUNK_CHAR_LIMIT = 1600;
  const REQUEST_TIMEOUT = 6;
  const MAX_CONCURRENT = 2;
  // webview 页面较大,限制参与翻译的块数,防止超时
  const MAX_BLOCKS = 160;

  // 读取模块参数：翻译目标语言|调试通知
  const args = typeof $argument === "string" ? $argument.split("|") : [];

  const targetLanguage = (args[0] || "").trim();
  const TARGET_LANGUAGE =
    /^[a-zA-Z0-9-]+$/.test(targetLanguage)
      ? targetLanguage
      : DEFAULT_TARGET_LANGUAGE;

  const debugArg = (args[1] || "").trim().toLowerCase();
  const DEBUG = debugArg === "开" || debugArg === "on";

  const LANGUAGE_FLAGS = {
    "zh-CN": "🇨🇳",
    "zh-SG": "🇸🇬",
    "zh-TW": "🇹🇼",
    "zh-HK": "🇭🇰",
    "en": "🇺🇸",
    "en-US": "🇺🇸",
    "en-GB": "🇬🇧",
    "ja": "🇯🇵",
    "ko": "🇰🇷",
    "fr": "🇫🇷",
    "de": "🇩🇪",
    "es": "🇪🇸",
    "pt": "🇧🇷",
    "ru": "🇷🇺",
    "it": "🇮🇹"
  };

  const TRANSLATE_FLAG = LANGUAGE_FLAGS[TARGET_LANGUAGE] || "🌐";

  const html = $response.body;

  if (!html || typeof html !== "string" || html.length < 500) {
    return $done({});
  }

  const zhCount = (s) =>
    ((s || "").match(/[一-龥]/g) || []).length;

  const decodeEntities = (s) =>
    s
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#0?39;|&apos;|&#x27;/g, "'")
      .replace(/&mdash;/g, "—")
      .replace(/&ndash;/g, "–")
      .replace(/&hellip;/g, "…")
      .replace(/&rsquo;/g, "’")
      .replace(/&lsquo;/g, "‘")
      .replace(/&ldquo;/g, "“")
      .replace(/&rdquo;/g, "”");

  const escapeHtml = (s) =>
    s
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");

  // 1. 计算 script/style 的禁区区间,其中的标签一律忽略
  const voidRanges = [];
  const stripRe = /<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi;
  let vm;
  while ((vm = stripRe.exec(html))) {
    voidRanges.push([vm.index, vm.index + vm[0].length]);
  }

  const inVoid = (pos) => {
    for (let i = 0; i < voidRanges.length; i++) {
      if (pos >= voidRanges[i][0] && pos < voidRanges[i][1]) {
        return true;
      }
    }
    return false;
  };

  // 2. 提取 h1/h2/h3/p 块
  const blockRe = /<(h1|h2|h3|p)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  const blocks = [];
  const seenTexts = {};
  let bm;

  while ((bm = blockRe.exec(html))) {
    if (inVoid(bm.index) || inVoid(bm.index + bm[0].length - 1)) {
      continue;
    }

    const tag = bm[1].toLowerCase();
    const text = decodeEntities(
      bm[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")
    ).trim();

    // 跳过 CSS/广告/过短/非英文内容
    if (/^\.css-|[{]/.test(text)) {
      continue;
    }

    const minLen = tag === "p" ? 40 : 8;

    if (
      text.length < minLen ||
      zhCount(text) / text.length >= 0.4 ||
      seenTexts[text]
    ) {
      continue;
    }

    seenTexts[text] = true;
    blocks.push({
      tag,
      insertAt: bm.index + bm[0].length,
      text
    });

    if (blocks.length >= MAX_BLOCKS) {
      break;
    }
  }

  if (blocks.length === 0) {
    // 诊断:能走到这里说明请求已发生、脚本已运行
    if (
      DEBUG &&
      typeof $notification !== "undefined" &&
      $notification.post
    ) {
      $notification.post(
        "🆆🆂🅹 Webview翻译调试",
        "脚本已运行，但页面无可翻译段落",
        "可能是结构变化或已是译文"
      );
    }
    return $done({});
  }

  // 3. 分块翻译(与原生模块同一套引擎)
  const chunks = [];
  let currentChunk = [];
  let currentLength = 0;

  for (const node of blocks) {
    if (
      currentLength + node.text.length > CHUNK_CHAR_LIMIT &&
      currentChunk.length > 0
    ) {
      chunks.push(currentChunk);
      currentChunk = [];
      currentLength = 0;
    }
    currentChunk.push(node);
    currentLength += node.text.length + SEPARATOR.length;
  }

  if (currentChunk.length > 0) {
    chunks.push(currentChunk);
  }

  const results = new Array(chunks.length).fill(null);
  let remaining = chunks.length;
  const failReasons = [];

  const TRANSLATE_HOSTS = [
    "translate.google.com",
    "clients5.google.com",
    "translate.googleapis.com"
  ];

  const notify = (translatedCount) => {
    if (typeof $notification === "undefined" || !$notification.post) {
      return;
    }

    const failedChunks = results.filter((r) => !r).length;
    const totalFail = translatedCount === 0;

    if (!DEBUG && !totalFail) {
      return;
    }

    const reason =
      failReasons.length > 0
        ? failReasons.slice(0, 2).join("；")
        : "全部成功";

    $notification.post(
      totalFail ? "🆆🆂🅹 Webview翻译失败" : "🆆🆂🅹 Webview翻译调试",
      `已译 ${translatedCount}/${blocks.length} 段，失败分块 ${failedChunks}/${chunks.length}`,
      reason
    );
  };

  const finish = () => {
    try {
      let translatedCount = 0;

      chunks.forEach((chunk, chunkIndex) => {
        const raw = results[chunkIndex];

        if (!raw) {
          return;
        }

        const res = JSON.parse(raw);
        const translatedCombined = (res[0] || [])
          .map((item) => (item && item[0] ? item[0] : ""))
          .join("");
        const translatedParts = translatedCombined.split(
          /\n\s*\|\|\|\s*\n/
        );

        if (translatedParts.length !== chunk.length) {
          failReasons.push(`块${chunkIndex + 1}: 段落数不匹配`);
          return;
        }

        chunk.forEach((node, nodeIndex) => {
          const translatedText = (translatedParts[nodeIndex] || "").trim();

          if (!translatedText || translatedText === node.text.trim()) {
            return;
          }

          node.translation = translatedText;
          translatedCount += 1;
        });
      });

      notify(translatedCount);

      if (translatedCount === 0) {
        return $done({});
      }

      // 4. 从后往前插入译文,保证偏移不失效
      let output = html;

      for (let i = blocks.length - 1; i >= 0; i--) {
        const node = blocks[i];

        if (!node.translation) {
          continue;
        }

        const isHeading = node.tag !== "p";
        const style = isHeading
          ? "font-weight:600;opacity:.9;margin:6px 0 12px 0;"
          : "opacity:.85;border-left:3px solid rgba(128,128,128,.45);" +
            "padding-left:10px;margin:4px 0 14px 0;";

        const flag = node.tag === "h1" ? `${TRANSLATE_FLAG} ` : "";

        const injected =
          `<p class="sr-translate" style="${style}">` +
          `${flag}${escapeHtml(node.translation)}</p>`;

        output =
          output.slice(0, node.insertAt) +
          injected +
          output.slice(node.insertAt);
      }

      return $done({ body: output });
    } catch (err) {
      return $done({});
    }
  };

  const requestChunk = (chunkIndex, hostIndex) => {
    const chunk = chunks[chunkIndex];
    const url =
      "https://" +
      TRANSLATE_HOSTS[hostIndex] +
      "/translate_a/single" +
      "?client=gtx&sl=auto&tl=" +
      encodeURIComponent(TARGET_LANGUAGE) +
      "&dt=t&q=" +
      encodeURIComponent(chunk.map((node) => node.text).join(SEPARATOR));

    $httpClient.get(
      {
        url,
        headers: {
          "User-Agent":
            "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) " +
            "AppleWebKit/605.1.15 (KHTML, like Gecko) " +
            "Version/17.0 Mobile/15E148 Safari/604.1"
        },
        timeout: REQUEST_TIMEOUT * 1000
      },
      function (error, response, responseData) {
        if (
          !error &&
          response &&
          response.status === 200 &&
          responseData
        ) {
          results[chunkIndex] = responseData;
        } else if (hostIndex + 1 < TRANSLATE_HOSTS.length) {
          return requestChunk(chunkIndex, hostIndex + 1);
        } else {
          results[chunkIndex] = null;
          failReasons.push(
            `块${chunkIndex + 1}: ` +
              (error
                ? "网络错误/超时"
                : `HTTP ${response ? response.status : "?"}`)
          );
        }

        remaining -= 1;
        active -= 1;
        pump();

        if (remaining === 0) {
          finish();
        }
      }
    );
  };

  let nextChunk = 0;
  let active = 0;

  const pump = () => {
    while (active < MAX_CONCURRENT && nextChunk < chunks.length) {
      active += 1;
      requestChunk(nextChunk, 0);
      nextChunk += 1;
    }
  };

  pump();
})();
