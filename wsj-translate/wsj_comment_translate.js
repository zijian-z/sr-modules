(() => {
  const DEFAULT_TARGET_LANGUAGE = "zh-CN";
  const SEPARATOR = "\n|||\n";
  const CHUNK_CHAR_LIMIT = 1600;
  const REQUEST_TIMEOUT = 6;
  const MAX_CONCURRENT = 2;
  const MAX_BLOCKS = 150;

  // 读取模块参数：翻译目标语言|调试通知
  const args = typeof $argument === "string" ? $argument.split("|") : [];

  const targetLanguage = (args[0] || "").trim();
  const TARGET_LANGUAGE =
    /^[a-zA-Z0-9-]+$/.test(targetLanguage)
      ? targetLanguage
      : DEFAULT_TARGET_LANGUAGE;

  const debugArg = (args[1] || "").trim().toLowerCase();
  const DEBUG = debugArg === "开" || debugArg === "on";

  const body = $response.body;

  if (!body) {
    return $done({});
  }

  let data;

  try {
    data = JSON.parse(body);
  } catch (err) {
    return $done({});
  }

  const zhRatio = (s) =>
    ((s || "").match(/[一-龥]/g) || []).length /
    Math.max(s.length, 1);

  // 递归收集评论文本块:对象须有 content 数组且具备评论特征字段,
  // 兼容 conversation/read 与 realtime/read 的任意嵌套
  const targets = [];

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

    const looksLikeComment =
      Array.isArray(obj.content) &&
      (obj.user_id !== undefined ||
        obj.written_at !== undefined ||
        obj.replies_count !== undefined);

    if (looksLikeComment && !obj.deleted) {
      for (const block of obj.content) {
        if (
          block &&
          typeof block === "object" &&
          typeof block.text === "string" &&
          block.text.trim().length > 1 &&
          zhRatio(block.text) < 0.4
        ) {
          targets.push(block);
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
        "🆆🆂🅹 评论翻译调试",
        "脚本已运行，但 0 条评论需要翻译",
        "可能没有评论或已是译文"
      );
    }
    return $done({});
  }

  // 截断保护:超量时只翻前 MAX_BLOCKS 条
  const blocks = targets.slice(0, MAX_BLOCKS);

  // 分块翻译(与其他脚本同一套引擎)
  const chunks = [];
  let currentChunk = [];
  let currentLength = 0;

  for (const block of blocks) {
    if (
      currentLength + block.text.length > CHUNK_CHAR_LIMIT &&
      currentChunk.length > 0
    ) {
      chunks.push(currentChunk);
      currentChunk = [];
      currentLength = 0;
    }
    currentChunk.push(block);
    currentLength += block.text.length + SEPARATOR.length;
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
      totalFail ? "🆆🆂🅹 评论翻译失败" : "🆆🆂🅹 评论翻译调试",
      `已译 ${translatedCount}/${blocks.length} 条，失败分块 ${failedChunks}/${chunks.length}`,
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

        chunk.forEach((block, blockIndex) => {
          const translatedText = (translatedParts[blockIndex] || "").trim();

          if (!translatedText || translatedText === block.text.trim()) {
            return;
          }

          block.text = `${block.text}\n${translatedText}`;
          translatedCount += 1;
        });
      });

      notify(translatedCount);

      if (translatedCount === 0) {
        return $done({});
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
      encodeURIComponent(chunk.map((block) => block.text).join(SEPARATOR));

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
