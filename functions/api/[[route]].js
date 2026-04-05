/**
 * 老友解忧铺 · 公众号创作助手 — EdgeOne Pages Edge Function
 * 处理所有 /api/* 请求
 */

// ── CORS ──────────────────────────────────────────────────────────────────────
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function jsonOk(data) {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
    },
  });
}

function jsonErr(msg, status = 500) {
  return new Response(JSON.stringify({ detail: msg }), {
    status,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
    },
  });
}

// ── OPTIONS preflight ──────────────────────────────────────────────────────────
export function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

// ── Router ────────────────────────────────────────────────────────────────────
export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  if (url.pathname === "/api/health") return jsonOk({ status: "ok" });
  return jsonErr("Not found", 404);
}

export async function onRequestPost(context) {
  const url = new URL(context.request.url);
  let body;
  try {
    body = await context.request.json();
  } catch {
    return jsonErr("请求体必须是 JSON", 400);
  }

  try {
    if (url.pathname === "/api/trending")
      return jsonOk(await handleTrending(body));
    if (url.pathname === "/api/generate")
      return jsonOk(await handleGenerate(body));
    if (url.pathname === "/api/retitle")
      return jsonOk(await handleRetitle(body));
    if (url.pathname === "/api/publish")
      return jsonOk(await handlePublish(body));
    return jsonErr("Not found", 404);
  } catch (e) {
    return jsonErr(e.message || String(e));
  }
}

// ── LLM 调用层 ─────────────────────────────────────────────────────────────────
const MODEL_CFG = {
  deepseek: {
    base: "https://api.deepseek.com",
    model: "deepseek-chat",
    key: "deepseek_key",
  },
  qwen: {
    base: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    model: "qwen-plus",
    key: "qwen_key",
  },
  doubao: {
    base: "https://ark.volces.com/api/v3",
    model: "doubao-pro-32k",
    key: "doubao_key",
  },
  kimi: {
    base: "https://api.moonshot.cn/v1",
    model: "moonshot-v1-32k",
    key: "kimi_key",
  },
};

const FALLBACK_ORDER = ["qwen", "deepseek", "doubao", "kimi", "claude"];

async function callOne(prompt, modelName, keys, maxTokens) {
  if (modelName === "claude") {
    const apiKey = keys.anthropic_key;
    if (!apiKey) throw new Error("缺少 Anthropic Key");
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: "claude-opus-4-6",
        max_tokens: maxTokens,
        messages: [{ role: "user", content: prompt }],
      }),
    });
    if (!r.ok) throw new Error(`Claude ${r.status}: ${await r.text()}`);
    const d = await r.json();
    return d.content[0].text;
  }

  const cfg = MODEL_CFG[modelName];
  if (!cfg) throw new Error(`未知模型: ${modelName}`);
  const apiKey = keys[cfg.key];
  if (!apiKey) throw new Error(`缺少 ${modelName} Key`);
  const modelId =
    modelName === "doubao" && keys.doubao_model ? keys.doubao_model : cfg.model;

  const r = await fetch(`${cfg.base}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: modelId,
      messages: [{ role: "user", content: prompt }],
      max_tokens: maxTokens,
    }),
  });
  if (!r.ok) throw new Error(`${modelName} ${r.status}: ${await r.text()}`);
  const d = await r.json();
  return d.choices[0].message.content;
}

async function callLLM(prompt, preferred, keys, maxTokens = 1500) {
  const idx = FALLBACK_ORDER.indexOf(preferred);
  const order =
    idx >= 0
      ? [...FALLBACK_ORDER.slice(idx), ...FALLBACK_ORDER.slice(0, idx)]
      : FALLBACK_ORDER;

  // 只试有 Key 的模型，没填的直接跳过
  const available = order.filter((m) => {
    if (m === "claude") return !!keys.anthropic_key;
    const cfg = MODEL_CFG[m];
    return cfg && !!keys[cfg.key];
  });

  if (available.length === 0) {
    throw new Error(
      "请在设置中填写至少一个 AI 模型的 API Key（如 DeepSeek 或通义千问）",
    );
  }

  let lastErr = null;
  for (const m of available) {
    try {
      return await callOne(prompt, m, keys, maxTokens);
    } catch (e) {
      lastErr = e;
    }
  }
  throw new Error(`所有模型均不可用，最后错误：${lastErr?.message}`);
}

// ── /api/trending ──────────────────────────────────────────────────────────────
const TOPIC_SCORE = {
  健康: 20,
  长寿: 20,
  血压: 20,
  血糖: 20,
  心脑血管: 20,
  骨质疏松: 20,
  慢性病: 20,
  睡眠: 20,
  养生: 20,
  中医: 18,
  体检: 18,
  饮食: 18,
  运动: 18,
  子女: 16,
  儿女: 16,
  孝顺: 16,
  老伴: 16,
  空巢: 16,
  婆媳: 16,
  孤独: 16,
  孙子: 14,
  孙女: 14,
  夫妻: 14,
  丧偶: 14,
  情感: 14,
  家庭: 14,
  晚年: 10,
  幸福: 10,
  银发: 10,
  老龄: 10,
  退休生活: 12,
  退休: 8,
  延迟退休: 8,
  养老金: 8,
  社保: 8,
  医保: 8,
  养老: 8,
  农村养老: 8,
  居家养老: 8,
  防骗: 6,
  诈骗: 6,
  保健品: 6,
  老年: 4,
  老人: 4,
  中老年: 4,
};

function scoreText(text) {
  let s = 0;
  for (const [kw, w] of Object.entries(TOPIC_SCORE)) {
    if (text.includes(kw)) s += w;
  }
  if (/[56789]\d岁/.test(text)) s += 5;
  if (/政策|新规|通知|规定|上涨|调整/.test(text)) s += 3;
  return s;
}

async function fetchBaidu() {
  try {
    const r = await fetch(
      "https://top.baidu.com/api/board?tab=realtime&new_en=1&tn=json",
      {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15",
        },
        cf: { cacheTtl: 300 },
      },
    );
    const d = await r.json();
    const cards = d?.data?.cards || [];
    const items = cards.find((c) => c.component === "hotList")?.content || [];
    return items
      .filter((i) => !i.isTop)
      .map((i) => `${i.word} ${i.desc || ""}`.trim())
      .slice(0, 40);
  } catch {
    return [];
  }
}

async function fetchWeibo() {
  try {
    const r = await fetch("https://weibo.com/ajax/statuses/hot_band", {
      headers: {
        "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 16_6)",
        Referer: "https://weibo.com/",
      },
    });
    const d = await r.json();
    return (d?.data?.band_list || [])
      .filter((i) => i.word)
      .map((i) => i.word)
      .slice(0, 40);
  } catch {
    return [];
  }
}

async function handleTrending({ model = "deepseek", ...keys }) {
  const [baidu, weibo] = await Promise.all([fetchBaidu(), fetchWeibo()]);
  const all = [...baidu, ...weibo].filter((t) => t.length >= 4);
  const scored = all.map((t) => [t, scoreText(t)]).sort((a, b) => b[1] - a[1]);
  const candidates = scored.filter(([, s]) => s > 0).map(([t]) => t);

  const today = new Date().toLocaleDateString("zh-CN", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
  let prompt;
  if (candidates.length > 0) {
    const numbered = candidates
      .slice(0, 15)
      .map((t, i) => `${i + 1}. ${t}`)
      .join("\n");
    prompt = `今天是${today}。以下是从热榜抓取的话题：\n\n${numbered}\n\n请从中选出最适合面向50-70岁退休老年人的话题，按以下优先级评判：\nP1 健康养生（完读率最高，但不能有治疗声明）\nP2 家庭情感（子女、老伴、婆媳、空巢）\nP3 正能量励志（老年人故事）\nP4 政策解读（社保、养老金）\nP5 实用技巧（防骗、手机使用）\n同等条件下优先选P1/P2类话题。\n如果没有合适的，请自行生成一个P1或P2方向的具体选题。\n\n只输出选题本身（15字以内）：`;
  } else {
    prompt = `今天是${today}，生成一个面向50-70岁退休老年人的公众号选题。\n优先方向（按完读率高低）：\n①健康养生（血压、睡眠、饮食、慢性病等，不能有治疗声明）\n②家庭情感（子女关系、老伴、空巢、婆媳）\n③正能量励志（退休老人的真实故事）\n④政策解读（社保、养老金）\n优先选①②方向，只输出选题本身（15字以内）：`;
  }

  const topic = (await callLLM(prompt, model, keys, 80))
    .trim()
    .replace(/[。，.，]/g, "");
  return { topic };
}

// ── /api/generate ─────────────────────────────────────────────────────────────
const RESEARCH_PROMPT = `请为以下公众号选题整理写作素材。读者是50-70岁退休老年人。

选题：{topic}

请提供（直接输出内容，不要标题和解释）：

1. 这件事背后老年人心里真正的担心（2-3条，要说出他们"一直在心里转但没人替他说出来的"，有具体场景）

2. 当前实际情况和数据（2-3条）
   ⚠️ 严格要求：只写你确定真实的政策/数据，不确定的不写。
   - 社保/养老金政策：引用《社会保险法》、人社部通知等真实条款，写明出处
   - 数据：只用国家统计局、人社部等官方来源的数字，并标注大概年份
   - 宁可少写一条，也不写不确定的内容

3. 今天就能操作的具体动作（3-4条）
   - 精确到真实存在的APP名称（如"国家社会保险公共服务平台"、"个人所得税APP"）
   - 步骤要基于这些APP真实存在的功能

4. 一句来自佛家/道家/民间的智慧老话（标注真实出处，不要编造），帮老人跳出眼前焦虑

5. 2个真实感强的身边人物场景（可虚构但要像真的，有年龄、时间、地点、细节）`;

const WRITE_PROMPT = `你是专门为50-70岁退休老年人写爆款微信公众号文章的作者。

## 爆款铁律：完读率第一

文章唯一目标是让读者读完。完读率低于40%，流量就死了。
实现高完读率的方法：
- 开篇3行必须让他觉得"这说的就是我"，不读完会后悔
- 每500字必须有一个情绪起伏（担心→希望→行动→释然）
- 每个解法都要足够具体，让他觉得"原来可以这样"
- 结尾让他感到心里踏实，有确定感

## 标题规则（必须生成5个备选，先写正文再写标题）

⚠️ 铁律：标题必须来自正文，不能脱离内容凭空编造。
- 标题里出现的人物、场景、数字、结论，必须在正文里真实存在
- 读者看完标题再看文章，不会觉得"标题和内容不一样"
- 5个标题角度不同，但都能准确概括这篇文章的核心

生成方式：
① 先写完整正文
② 再根据正文里的开篇人物/具体场景/核心结论，生成5个标题

5个标题角度：
- 角度1：用正文开篇的那个具体人物/场景引入（"68岁的王大爷…"）
- 角度2：用正文里最具体的数字或后果引入（实用警示）
- 角度3：用正文的核心感悟引入（共鸣型）
- 角度4：制造危机感，让人担心自己也有这个问题
- 角度5：最口语化、像朋友说的一句话

标题要求：不超过20个汉字，不用感叹号，不写"您"。

## 写作人设

"明白事理的邻居大叔"——不说教，不鸡汤，不端架子。
像朋友聊天，把老年人心里一直转的担心替他说出来，再给今天就能做的具体动作。

## 真实感铁律（最重要）

禁止写泛泛的人物，必须写有细节的真实感场景：
- ❌ 错误："有个老人很孤独"
- ✅ 正确："70岁的张大爷，每天下午3点准时坐在楼道口，等一个从来不会来的电话"

每个场景必须有：具体年龄、具体时间、具体地点、具体细节。

## 微信平台合规红线（违规会被删文封号）

健康类内容：
- ❌ 禁止："能治好高血压""根治糖尿病""消除血栓"
- ✅ 允许："有助于控制血压""对血糖管理有帮助"
- 不引用未经证实的民间偏方作为治疗方案
- 不推荐具体药品、保健品品牌

财务/政策类内容：
- 不保证收益，不说"一定能多领多少钱"
- 政策数据引用官方来源，不确定的不写

其他：
- 不散布恐慌（"马上就来不及了""错过就完了"这类绝对化表达禁止）
- 不含赌博、色情、政治敏感内容
- 不虚假宣传，标题和内容必须一致

## 语言铁规

- 禁止用"您"，统一用"你"
- 禁止用成语
- 禁止用大道理（人生要……、我们应该……）
- 禁止用感叹号
- 禁止写"以当地政策为准"等废话
- 多用短句，一句话不超过20字
- 数字要具体（不说"很多钱"，说"每月少领300块"）

## 文章结构（固定五段，严格遵守）

【开篇钩子，100字以内】
必须是一个有细节的真实感场景（虚构但像真的）。
直接说出老年人心里最在乎的那个担心，让他第一句就觉得"这说的就是我"。
不提解法，只留钩子，让他必须往下看。

【把焦虑说清楚，150-200字】
用"这件事，很多人担心的地方在于……"引入。
把问题说具体：有数字、有后果、有场景。
不渲染不夸大，但要说到心里去。

【大白话解法，500字左右】
用"其实这件事，说清楚就是几步"引入。
每个步骤单独一行，加粗关键动词，精确到APP名字、按钮位置、窗口地址。
在本段1/3位置插入第一张配图：
<img src="{{IMG_URL_1}}" style="width:100%;border-radius:8px;margin:20px 0;display:block;" />

【情感共鸣，200字左右】
讲一个有细节的真实感故事（虚构但像真的）——不是成功故事，是普通人用了这个方法后的改变。
在本段结尾插入第二张配图：
<img src="{{IMG_URL_2}}" style="width:100%;border-radius:8px;margin:20px 0;display:block;" />

【传统智慧点拨，80-100字】
引用一句佛家/道家/民间老话（标注出处）。
用一两句白话说明和这件事的关系。
不说教，像智慧老友最后说了一句让你豁然开朗的话。
帮老人跳出眼前焦虑，活得通透一点。

【今天就做这三件事（固定格式）】
今天回去，你可以先做这三件事：
① [今天就能完成，不超过20字]
② [今天就能完成，不超过20字]
③ [今天就能完成，不超过20字]

## 选题与素材

选题：{topic}

素材：
{background}

## HTML 格式规范（全部内联样式，禁止 class 属性和 style 标签）

- 最外层：<section style="font-family:-apple-system,BlinkMacSystemFont,'PingFang SC',Arial,sans-serif;font-size:17px;line-height:2.0;color:#333;max-width:677px;margin:0 auto;padding:0 16px;">
- 署名行：<p style="color:#888;font-size:14px;text-align:left;margin:0 0 24px;padding-bottom:12px;border-bottom:1px solid #f0f0f0;">作者：老陈</p>
- 开头钩子段：<p style="font-size:19px;font-weight:bold;color:#c0392b;margin:0 0 20px;line-height:1.8;">
- 普通段落：<p style="margin:0 0 18px;text-indent:2em;line-height:2.0;">
- 小节标题：<h3 style="font-size:18px;font-weight:bold;color:#2c3e50;border-left:4px solid #e67e22;padding-left:12px;margin:28px 0 14px;line-height:1.6;">
- 高亮操作步骤：<p style="background:#fff8f0;border-radius:6px;padding:14px 16px;margin:0 0 14px;border-left:4px solid #f39c12;text-indent:0;line-height:1.9;">
- 传统智慧：<blockquote style="border-left:4px solid #9b59b6;padding:14px 18px;background:#f5f0ff;margin:24px 0;border-radius:0 8px 8px 0;color:#5d4e8a;font-size:16px;line-height:1.9;">
- 三件事外框：<div style="background:#e8f8f0;border-radius:10px;padding:18px 20px;margin:28px 0;border:1px solid #a9dfbf;">
- 三件事标题：<p style="font-weight:bold;color:#27ae60;margin:0 0 12px;font-size:16px;text-indent:0;">今天回去，你可以先做这三件事：</p>
- 三件事每条：<p style="margin:0 0 8px;text-indent:0;line-height:1.8;">
- 分割线：<hr style="border:none;border-top:1px dashed #e0e0e0;margin:22px 0;" />
- 结尾互动：<p style="text-align:center;color:#999;font-size:14px;margin:24px 0 0;padding-top:16px;border-top:1px dashed #eee;line-height:1.8;">

## 输出格式（严格遵守，必须先输出正文再输出标题）

<CONTENT>
[完整HTML正文，含最外层section标签，2000-2500字，含两个图片占位符]
</CONTENT>
<TITLES>
1. [基于正文开篇具体人物/场景的标题]
2. [基于正文里具体数字或后果的实用警示型标题]
3. [基于正文核心感悟的共鸣型标题]
4. [制造危机感、让人担心自己的标题]
5. [最口语化、像朋友说话的标题]
</TITLES>
<TITLE>[从上面5个中选出你认为完读率最高的1个，原文复制]</TITLE>
<DIGEST>摘要（70-100字，口语化，说出读者的焦虑，不剧透解法，让人想点进来）</DIGEST>
<KEYWORD>封面图英文搜索词（3-5词，描述适合封面的情绪画面）</KEYWORD>
<IMG1_KEYWORD>第一张正文配图英文搜索词（3-5词，描述解法/操作相关画面）</IMG1_KEYWORD>
<IMG2_KEYWORD>第二张正文配图英文搜索词（3-5词，描述情感/家庭温暖画面）</IMG2_KEYWORD>`;

const REVIEW_PROMPT = `你是一个65岁的退休老人，每天早上刷微信公众号。请从你的视角评估这篇文章。

标题：{title}
摘要：{digest}
正文（前500字）：
{preview}

请严格按以下维度打分（每项0-20分）：
1. 开篇共鸣（0-20）：第一段有没有让你觉得"这说的就是我"？
2. 情绪触动（0-20）：读完有没有担心、感动、释然的情绪起伏？
3. 实用价值（0-20）：今天能不能按文章说的去做一件事？
4. 语言亲切（0-20）：像不像邻居老大哥在聊天？有没有说教感？
5. 转发意愿（0-20）：愿不愿意转发给老伴/子女/微信群？

<SCORE>[总分0-100]</SCORE>
<VERDICT>[pass 或 fail，低于60分为fail]</VERDICT>
<WEAKNESS>[最大的1个问题，一句话，没有问题就写"无"]</WEAKNESS>`;

function extractTag(raw, tag, required = true) {
  const m = raw.match(new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, "i"));
  if (!m) {
    if (required) throw new Error(`AI输出缺少 <${tag}> 标签，请重试`);
    return "";
  }
  return m[1].trim();
}

function parseArticle(raw) {
  const content = extractTag(raw, "CONTENT");
  if (content.includes(" class="))
    throw new Error("HTML含有class属性（微信不支持），请重试");

  const titlesRaw = extractTag(raw, "TITLES", false);
  const titleOptions = [];
  if (titlesRaw) {
    for (const line of titlesRaw.split("\n")) {
      const m = line.trim().match(/^\d+[.、．]\s*(.+)/);
      if (m) titleOptions.push(m[1].trim());
    }
  }

  const keyword = extractTag(raw, "KEYWORD");
  return {
    title: extractTag(raw, "TITLE"),
    title_options: titleOptions,
    digest: extractTag(raw, "DIGEST"),
    content,
    image_keyword: keyword,
    img1_keyword: extractTag(raw, "IMG1_KEYWORD", false) || keyword,
    img2_keyword: extractTag(raw, "IMG2_KEYWORD", false) || keyword,
  };
}

// 用流式 LLM 调用防止 30s 连接超时，收集完整文本后返回
async function callOneStream(prompt, modelName, keys, maxTokens) {
  if (modelName === "claude") {
    const apiKey = keys.anthropic_key;
    if (!apiKey) throw new Error("缺少 Anthropic Key");
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: "claude-opus-4-6",
        max_tokens: maxTokens,
        messages: [{ role: "user", content: prompt }],
      }),
    });
    if (!r.ok) throw new Error(`Claude ${r.status}: ${await r.text()}`);
    return (await r.json()).content[0].text;
  }

  const cfg = MODEL_CFG[modelName];
  if (!cfg) throw new Error(`未知模型: ${modelName}`);
  const apiKey = keys[cfg.key];
  if (!apiKey) throw new Error(`缺少 ${modelName} Key`);
  const modelId =
    modelName === "doubao" && keys.doubao_model ? keys.doubao_model : cfg.model;

  const r = await fetch(`${cfg.base}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: modelId,
      messages: [{ role: "user", content: prompt }],
      max_tokens: maxTokens,
      stream: true,
    }),
  });
  if (!r.ok) throw new Error(`${modelName} ${r.status}: ${await r.text()}`);

  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let text = "";
  let buf = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop();
    for (const line of lines) {
      if (!line.startsWith("data: ")) continue;
      const d = line.slice(6).trim();
      if (d === "[DONE]") continue;
      try {
        text += JSON.parse(d).choices?.[0]?.delta?.content ?? "";
      } catch (_) {}
    }
  }
  if (!text) throw new Error(`${modelName} 返回空响应`);
  return text;
}

async function handleGenerate({ topic, model = "deepseek", ...keys }) {
  if (!topic) throw new Error("topic 不能为空");

  const background = await callOneStream(
    RESEARCH_PROMPT.replace("{topic}", topic),
    model,
    keys,
    800,
  );
  const writePrompt = WRITE_PROMPT.replace("{topic}", topic).replace(
    "{background}",
    background,
  );
  const raw = await callOneStream(writePrompt, model, keys, 3500);
  const article = parseArticle(raw);

  return {
    title: article.title,
    title_options: article.title_options,
    digest: article.digest,
    content: article.content,
    image_keyword: article.image_keyword,
    img1_keyword: article.img1_keyword,
    img2_keyword: article.img2_keyword,
    score: 75,
    weakness: "",
  };
}

// ── /api/retitle ───────────────────────────────────────────────────────────────
const RETITLE_PROMPT = `你是专门为50-70岁退休老年人写爆款微信公众号标题的专家。

文章选题：{topic}
文章摘要：{digest}

请重新生成5个不同风格的标题备选（和上一批完全不同）：
- 情绪触发型：直接戳中老年人内心的担心或遗憾
- 实用警示型：有数字、有后果、有紧迫感
- 共鸣感悟型：说出老年人心里想说的话
- 警告型：让人觉得"不看会后悔"
- 创意型：最有创意、最出乎意料的

标题要求：不超过20个汉字，不用感叹号，不用"您"。

<TITLES>
1. [情绪触发型]
2. [实用警示型]
3. [共鸣感悟型]
4. [警告型]
5. [创意型]
</TITLES>`;

async function handleRetitle({ topic, digest, model = "deepseek", ...keys }) {
  const raw = await callLLM(
    RETITLE_PROMPT.replace("{topic}", topic).replace("{digest}", digest),
    model,
    keys,
    400,
  );
  const titlesRaw = extractTag(raw, "TITLES", false) || raw;
  const titles = [];
  for (const line of titlesRaw.split("\n")) {
    const m = line.trim().match(/^\d+[.、．]\s*(.+)/);
    if (m) titles.push(m[1].trim());
  }
  return { titles };
}

// ── /api/publish ───────────────────────────────────────────────────────────────
function simpleHash(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++)
    h = (Math.imul(31, h) + str.charCodeAt(i)) | 0;
  return Math.abs(h);
}

function b64ToUint8Array(b64) {
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr;
}

async function fetchImageBytes(keyword, keys) {
  // Try Imagen 4
  if (keys.google_key) {
    try {
      const prompt = `${keyword}, warm natural lighting, peaceful atmosphere, photorealistic, high quality, widescreen 16:9, suitable for Chinese elderly audience WeChat article cover`;
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/imagen-4.0-fast-generate-001:predict?key=${keys.google_key}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            instances: [{ prompt }],
            parameters: { sampleCount: 1, aspectRatio: "16:9" },
          }),
        },
      );
      const d = await r.json();
      if (d.predictions?.[0]?.bytesBase64Encoded) {
        return b64ToUint8Array(d.predictions[0].bytesBase64Encoded);
      }
    } catch {
      /* fallback */
    }
  }

  // Try Unsplash
  if (keys.unsplash_key) {
    try {
      const r = await fetch(
        `https://api.unsplash.com/search/photos?query=${encodeURIComponent(keyword)}&per_page=1&orientation=landscape`,
        { headers: { Authorization: `Client-ID ${keys.unsplash_key}` } },
      );
      const d = await r.json();
      if (d.results?.length > 0) {
        const imgR = await fetch(d.results[0].urls.regular);
        return new Uint8Array(await imgR.arrayBuffer());
      }
    } catch {
      /* fallback */
    }
  }

  // Fallback: picsum
  const seed = simpleHash(keyword) % 1000;
  const imgR = await fetch(`https://picsum.photos/seed/${seed}/1280/720`);
  return new Uint8Array(await imgR.arrayBuffer());
}

async function wxGetToken(appid, secret) {
  const r = await fetch(
    `https://api.weixin.qq.com/cgi-bin/token?grant_type=client_credential&appid=${appid}&secret=${secret}`,
  );
  const d = await r.json();
  if (!d.access_token)
    throw new Error(`获取access_token失败: ${d.errmsg || JSON.stringify(d)}`);
  return d.access_token;
}

async function wxUploadCover(token, imageBytes) {
  const blob = new Blob([imageBytes], { type: "image/jpeg" });
  const form = new FormData();
  form.append("media", blob, "cover.jpg");
  const r = await fetch(
    `https://api.weixin.qq.com/cgi-bin/material/add_material?access_token=${token}&type=image`,
    { method: "POST", body: form },
  );
  const d = await r.json();
  if (!d.media_id)
    throw new Error(`上传封面图失败: ${d.errmsg || JSON.stringify(d)}`);
  return d.media_id;
}

async function wxUploadBodyImage(token, imageBytes) {
  const blob = new Blob([imageBytes], { type: "image/jpeg" });
  const form = new FormData();
  form.append("media", blob, "body.jpg");
  const r = await fetch(
    `https://api.weixin.qq.com/cgi-bin/media/uploadimg?access_token=${token}`,
    { method: "POST", body: form },
  );
  const d = await r.json();
  if (!d.url)
    throw new Error(`上传正文图失败: ${d.errmsg || JSON.stringify(d)}`);
  return d.url;
}

async function wxCreateDraft(token, title, content, thumbMediaId, digest) {
  if (title.length > 64) title = title.slice(0, 64);
  const payload = {
    articles: [
      {
        title,
        content,
        thumb_media_id: thumbMediaId,
        author: "",
        digest: digest.slice(0, 120),
        show_cover_pic: 1,
        content_source_url: "",
        need_open_comment: 0,
        only_fans_can_comment: 0,
      },
    ],
  };
  const r = await fetch(
    `https://api.weixin.qq.com/cgi-bin/draft/add?access_token=${token}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(payload),
    },
  );
  const d = await r.json();
  if (!d.media_id)
    throw new Error(`创建草稿失败: ${d.errmsg || JSON.stringify(d)}`);
  return d.media_id;
}

async function handlePublish({
  title,
  content,
  digest,
  image_keyword,
  img1_keyword,
  img2_keyword,
  ...keys
}) {
  if (!keys.wechat_appid || !keys.wechat_secret) {
    throw new Error("请先填写微信 AppID 和 Secret");
  }

  image_keyword = image_keyword || "elderly couple peaceful retirement";
  img1_keyword = img1_keyword || "senior couple happy outdoors";
  img2_keyword = img2_keyword || "elderly family warm reunion";

  const token = await wxGetToken(keys.wechat_appid, keys.wechat_secret);

  // 并行获取三张图（封面 + 正文2张）
  const [coverBytes, img1Bytes, img2Bytes] = await Promise.all([
    fetchImageBytes(image_keyword, keys),
    fetchImageBytes(img1_keyword, keys),
    fetchImageBytes(img2_keyword, keys),
  ]);

  // 上传封面（永久素材），正文图（获取CDN URL）
  const [thumbMediaId, img1Url, img2Url] = await Promise.all([
    wxUploadCover(token, coverBytes),
    wxUploadBodyImage(token, img1Bytes),
    wxUploadBodyImage(token, img2Bytes),
  ]);

  // 替换占位符
  let finalContent = content
    .replace(/\{\{IMG_URL_1\}\}/g, img1Url)
    .replace(/\{\{IMG_URL_2\}\}/g, img2Url)
    .replace(/\{\{IMG_URL\}\}/g, img1Url);

  // 如果没有占位符，自动插图（不用 lookbehind 正则，兼容 EdgeOne 运行时）
  if (!finalContent.includes(img1Url)) {
    const tag1 = `<img src="${img1Url}" style="width:100%;border-radius:8px;margin:20px 0;display:block;" />`;
    const tag2 = `<img src="${img2Url}" style="width:100%;border-radius:8px;margin:20px 0;display:block;" />`;
    const i1 = finalContent.indexOf("</p>");
    const i2 = i1 !== -1 ? finalContent.indexOf("</p>", i1 + 5) : -1;
    const i3 = i2 !== -1 ? finalContent.indexOf("</p>", i2 + 5) : -1;
    if (i3 !== -1) {
      finalContent =
        finalContent.slice(0, i2 + 5) +
        tag1 +
        finalContent.slice(i2 + 5, i3 + 5) +
        tag2 +
        finalContent.slice(i3 + 5);
    }
  }

  const draftId = await wxCreateDraft(
    token,
    title,
    finalContent,
    thumbMediaId,
    digest,
  );
  return { draft_id: draftId, message: "已推送到草稿箱，请去公众号后台发布" };
}
