(() => {
  const DEFAULT_TARGET_LANGUAGE = "zh-CN";
  const SEPARATOR = "\n|||\n";
  const CHUNK_CHAR_LIMIT = 1600;
  const REQUEST_TIMEOUT = 6;
  const MAX_CONCURRENT = 2;
  const MAX_BLOCKS = 200;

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

  const body = $response.body;

  if (!body || typeof body !== "string") {
    return $done({});
  }

  let data;

  try {
    data = JSON.parse(body);
  } catch (err) {
    // 非 JSON(HTML/图片/脚本等)直接放行
    return $done({});
  }

  const zhRatio = (s) =>
    ((s || "").match(/[一-龥]/g) || []).length /
    Math.max(s.length, 1);

  const isEnglish = (s) =>
    typeof s === "string" && s.trim().length > 1 && zhRatio(s) < 0.4;

  // 递归收集:含 content_elements 数组的对象即文章,
  // 翻译其段落(content 字段)与标题(headlines.basic)
  const targets = [];
  let headlineNode = null;

  const collect = (obj, depth) => {
    if (!obj || typeof obj !== "object" || depth > 12) {
      return;
    }

    if (Array.isArray(obj)) {
      for (const item of obj) {
        collect(item, depth + 1);
      }
      return;
    }

    if (Array.isArray(obj.content_elements)) {
      const headline =
        obj.headlines && typeof obj.headlines.basic === "string"
          ? obj.headlines
          : null;

      if (headline && isEnglish(headline.basic) && !headlineNode) {
        headlineNode = headline;
        headlineNode.originalBasic = headline.basic;
        targets.push(headline);
      }

      for (const element of obj.content_elements) {
        if (
          element &&
          typeof element === "object" &&
          isEnglish(element.content)
        ) {
          targets.push(element);
        }
      }
    }

    for (const key of Object.keys(obj)) {
      collect(obj[key], depth + 1);
    }
  };

  collect(data, 0);

  if (targets.length === 0) {
    if (
      DEBUG &&
      typeof $notification !== "undefined" &&
      $notification.post
    ) {
      $notification.post(
        "🆁🆄🆃🅴🆁🆂 翻译调试",
        "脚本已运行，但 0 段需要翻译",
        "可能是列表页/图片或已是译文"
      );
    }
    return $done({});
  }

  const blocks = targets.slice(0, MAX_BLOCKS);

  // 分块翻译(与其他脚本同一套引擎)
  const chunks = [];
  let currentChunk = [];
  let currentLength = 0;

  for (const block of blocks) {
    const text = block.basic !== undefined ? block.basic : block.content;

    if (
      currentLength + text.length > CHUNK_CHAR_LIMIT &&
      currentChunk.length > 0
    ) {
      chunks.push(currentChunk);
      currentChunk = [];
      currentLength = 0;
    }
    currentChunk.push(block);
    currentLength += text.length + SEPARATOR.length;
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
      totalFail ? "🆁🆄🆃🅴🆁🆂 翻译失败" : "🆁🆄🆃🅴🆁🆂 翻译调试",
      `已译 ${translatedCount}/${blocks.length} 段，失败分块 ${failedChunks}/${chunks.length}`,
      reason
    );
  };

  const finish = () => {
    try {
      let translatedCount = 0;
      let bilingualHeadline = null;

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

        chunk.forEach((block, blockIndex) => {
          const translatedText = (translatedParts[blockIndex] || "").trim();
          const isHeadline = block === headlineNode;
          const original = isHeadline ? block.basic : block.content;

          if (!translatedText || translatedText === original.trim()) {
            return;
          }

          const prefix = isHeadline ? `${TRANSLATE_FLAG} ` : "";

          if (isHeadline) {
            bilingualHeadline = `${original}\n${prefix}${translatedText}`;
            block.basic = bilingualHeadline;
          } else {
            block.content = `${original}\n${prefix}${translatedText}`;
          }

          translatedCount += 1;
        });
      });

      notify(translatedCount);

      if (translatedCount === 0) {
        return $done({});
      }

      // 标题在页面模型里有多个拷贝(页面头 data.title、
      // article.title、article.basic_headline、headlines.basic),
      // App 渲染的未必是哪一个——全文精确匹配替换所有同串
      if (bilingualHeadline) {
        const replaceExact = (obj) => {
          if (!obj || typeof obj !== "object") {
            return;
          }

          if (Array.isArray(obj)) {
            obj.forEach(replaceExact);
            return;
          }

          for (const key of Object.keys(obj)) {
            const value = obj[key];

            if (typeof value === "string") {
              if (
                value.length > 10 &&
                value === headlineNode.originalBasic
              ) {
                obj[key] = bilingualHeadline;
              }
            } else if (value && typeof value === "object") {
              replaceExact(value);
            }
          }
        };

        replaceExact(data);
      }

      return $done({ body: JSON.stringify(data) });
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
      encodeURIComponent(
        chunk
          .map((block) =>
            block.basic !== undefined ? block.basic : block.content
          )
          .join(SEPARATOR)
      );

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
