#!/usr/bin/env node
/**
 * Video Studio — Standalone Web Backend (Zero External Dependencies)
 * Configurable via env: HOST (default 127.0.0.1), PORT (default 8108), DATA_DIR, DEFAULT_TARGET_URL
 * Features: Dynamic projects CRUD, file manager (uploads/outputs/BGM/archives),
 *           creation briefs, multi-provider SSE AI generation, 60fps render & fast remux.
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, "data"));
const ENGINE_DIR = path.join(__dirname, "engine");
const BRIEFS_PATH = path.join(DATA_DIR, "briefs.json");
const SCRIPTS_PATH = path.join(DATA_DIR, "scripts.json");
const HOST = process.env.HOST || "127.0.0.1";
const PORT = Number(process.env.PORT || 8108);
const DEFAULT_TARGET_URL = process.env.DEFAULT_TARGET_URL || "http://localhost:3000/";

const AI_PROVIDERS = {
  deepseek: {
    label: "DeepSeek",
    endpoint: "https://api.deepseek.com/v1/chat/completions",
    modelsEndpoint: "https://api.deepseek.com/v1/models",
    models: ["deepseek-chat", "deepseek-flash", "deepseek-reasoner"],
  },
  google: {
    label: "Google Gemini",
    endpoint: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    modelsEndpoint: "https://generativelanguage.googleapis.com/v1beta/openai/models",
    models: [
      "gemini-4-hydrogen",
      "gemini-4-neon",
      "gemini-4-carbon",
      "gemini-3.8-flash",
      "gemini-3.5-flash-lite",
    ],
  },
  openai: {
    label: "OpenAI",
    endpoint: "https://api.openai.com/v1/chat/completions",
    modelsEndpoint: "https://api.openai.com/v1/models",
    models: [
      "gpt-6.2-sol",
      "gpt-6.2-astra",
      "gpt-6.1-terra",
      "gpt-6-luna",
    ],
  },
  claude: {
    label: "Claude (Anthropic)",
    endpoint: "https://api.anthropic.com/v1/messages",
    modelsEndpoint: "https://api.anthropic.com/v1/models",
    models: [
      "claude-sonnet-5-5",
      "claude-opus-5-5",
      "claude-haiku-5-5",
      "claude-fable-5-2",
    ],
  },
  qwen: {
    label: "通义千问 (阿里云)",
    endpoint: "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions",
    modelsEndpoint: "https://dashscope.aliyuncs.com/compatible-mode/v1/models",
    models: ["qwen4-max", "qwen-max", "qwen3.8-flash", "qwen-flash", "qwen3.8-max", "qwen3.7-plus"],
  },
  zhipu: {
    label: "智谱清言 (GLM)",
    endpoint: "https://open.bigmodel.cn/api/paas/v4/chat/completions",
    modelsEndpoint: "https://open.bigmodel.cn/api/paas/v4/models",
    models: ["glm-5.4", "glm-5.3-flash", "glm-5.3", "glm-5", "glm-4.7-flash"],
  },
  kimi: {
    label: "月之暗面 (Kimi)",
    endpoint: "https://api.moonshot.cn/v1/chat/completions",
    modelsEndpoint: "https://api.moonshot.cn/v1/models",
    models: ["kimi-k3.1-pro", "kimi-k3.1-pro-highspeed", "kimi-k3"],
  },
  doubao: {
    label: "火山引擎 (豆包)",
    endpoint: "https://ark.cn-beijing.volces.com/api/v3/chat/completions",
    modelsEndpoint: "https://ark.cn-beijing.volces.com/api/v3/models",
    models: ["doubao-seed-2-1-pro-260915", "doubao-seed-2-1-turbo-260628", "doubao-seed-2.1-lite", "doubao-seed-evolving"],
  },
  siliconflow: {
    label: "硅基流动 (SiliconFlow)",
    endpoint: "https://api.siliconflow.cn/v1/chat/completions",
    modelsEndpoint: "https://api.siliconflow.cn/v1/models",
    models: ["deepseek-ai/DeepSeek-V3", "deepseek-ai/DeepSeek-R1", "Qwen/Qwen3-32B"],
  },
  openrouter: {
    label: "OpenRouter (全球聚合)",
    endpoint: "https://openrouter.ai/api/v1/chat/completions",
    modelsEndpoint: "https://openrouter.ai/api/v1/models",
    models: ["google/gemini-4-hydrogen", "anthropic/claude-sonnet-5-5", "openai/gpt-6.2-sol", "deepseek/deepseek-chat"],
  },
  custom: {
    label: "自定义 (OpenAI 兼容/中转)",
    endpoint: "",
    modelsEndpoint: "",
    models: ["deepseek-chat", "gemini-4-hydrogen", "gpt-6.2-sol", "claude-sonnet-5-5"],
  },
};

async function streamOnlineAi({ provider, model, apiKey, baseUrl, title, summary, onChunk }) {
  const p = AI_PROVIDERS[provider];
  if (!p) throw new Error(`不支持的厂商: ${provider}`);
  const endpoint =
    provider === "custom"
      ? `${(baseUrl || "").replace(/\/+$/, "")}/chat/completions`
      : p.endpoint;
  if (!endpoint || endpoint.startsWith("/")) throw new Error("自定义接口请先填写完整的 Base URL（例如 https://xxx/v1）");
  const sysPrompt = `你是全屋智能与3D数字孪生短视频资深编导。请根据用户需求，严格只输出合法 JSON（不要 markdown 代码块包裹，不要任何额外解释），包含以下 5 个字段：
{
  "projectName": "简短项目名（不超过16字）",
  "voice": "从 zh-CN-YunxiNeural / zh-CN-YunyangNeural / zh-CN-XiaoxiaoNeural / 空字符串 四选一",
  "narration": "150~200字中文口播稿（若为纯视觉ASMR则留空字符串）",
  "xiaohongshuCopy": "完整小红书发布文案（含3个备选标题、正文、评论区引流钩子、话题标签，Markdown格式）",
  "flowPrompts": "3条适用于Google Flow的9:16竖屏英文视频提示词（分别标注 1. 01_hook.mp4 / 2. 02_transition.mp4 / 3. 04_outro.mp4，每条含 Vertical 9:16, 4k, no text）"
}`;
  const userPrompt = `创作主题：${title}\n详细需求：${summary || "结合110平3D全屋智能控灯与空间可视化优势，打造高完播短视频。"}`;

  let rawText = "";
  const isClaude = provider === "claude";
  const resp = await fetch(endpoint, {
    method: "POST",
    headers: isClaude
      ? {
          "Content-Type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
        }
      : {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
    body: JSON.stringify(
      isClaude
        ? {
            model,
            max_tokens: 2048,
            stream: true,
            system: sysPrompt,
            messages: [{ role: "user", content: userPrompt }],
          }
        : {
            model,
            temperature: 0.7,
            stream: true,
            messages: [
              { role: "system", content: sysPrompt },
              { role: "user", content: userPrompt },
            ],
          }
    ),
  });

  if (!resp.ok) {
    const errTxt = await resp.text();
    let msg = `${provider} HTTP ${resp.status}`;
    try { msg = JSON.parse(errTxt)?.error?.message || msg; } catch {}
    throw new Error(msg);
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buf = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop() || "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) continue;
      const payload = trimmed.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      try {
        const ev = JSON.parse(payload);
        let delta = "";
        if (isClaude) {
          if (ev.type === "content_block_delta" && ev.delta?.text) delta = ev.delta.text;
        } else {
          delta = ev.choices?.[0]?.delta?.content || "";
        }
        if (delta) {
          rawText += delta;
          if (onChunk) onChunk(delta);
        }
      } catch {}
    }
  }

  const cleaned = rawText.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  const parsed = JSON.parse(cleaned);
  return { parsed };
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mp4": "video/mp4",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
};

const VALID_SLOTS = new Set(["01_hook.mp4", "02_transition.mp4", "04_outro.mp4"]);
const STYLE_ID_RE = /^[a-z0-9][a-z0-9_-]{1,24}$/;

let currentJob = {
  running: false,
  style: null,
  fast: false,
  startedAt: null,
  finishedAt: null,
  exitCode: null,
  logs: "",
  proc: null,
};

function ensureDataDirs() {
  for (const sub of ["clips", "work", "output", "archive", "bgm"]) {
    fs.mkdirSync(path.join(DATA_DIR, sub), { recursive: true });
  }
  if (!fs.existsSync(SCRIPTS_PATH)) {
    const examplePath = path.join(__dirname, "data", "scripts.example.json");
    if (fs.existsSync(examplePath)) {
      fs.copyFileSync(examplePath, SCRIPTS_PATH);
    } else {
      const seed = {
        url: DEFAULT_TARGET_URL,
        styles: {
          demo_1: {
            name: "默认演示项目",
            voice: "zh-CN-YunxiNeural",
            rate: "+4%",
            bgm: "none",
            narration: "欢迎使用 Video Studio，一键完成网页 60fps 录屏、AI 配音、字幕与短视频合成。",
            actions: ["orbit", "scenes", "light-dimmer"],
          },
        },
      };
      fs.writeFileSync(SCRIPTS_PATH, JSON.stringify(seed, null, 2) + "\n", "utf8");
    }
  }
  if (!fs.existsSync(BRIEFS_PATH)) {
    fs.writeFileSync(BRIEFS_PATH, "[]\n", "utf8");
  }
}
ensureDataDirs();

function ensureBriefsFile() {
  if (!fs.existsSync(BRIEFS_PATH)) {
    fs.writeFileSync(BRIEFS_PATH, "[]\n", "utf8");
  }
}

function uniqueName(existingNames, base) {
  const clean = (base || "").trim();
  const set = new Set(existingNames.map((x) => String(x || "").trim()));
  if (!set.has(clean)) return clean;
  let n = 2;
  while (set.has(`${clean} (${n})`)) n++;
  return `${clean} (${n})`;
}

function readBriefs() {
  ensureBriefsFile();
  try {
    return JSON.parse(fs.readFileSync(BRIEFS_PATH, "utf8"));
  } catch {
    return [];
  }
}

function writeBriefs(list) {
  fs.writeFileSync(BRIEFS_PATH, JSON.stringify(list, null, 2), "utf8");
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > maxBytes) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
      } catch (e) {
        reject(e);
      }
    });
    req.on("error", reject);
  });
}

function fileInfo(p) {
  try {
    const st = fs.statSync(p);
    return { exists: true, size: st.size, mtime: st.mtimeMs };
  } catch {
    return { exists: false, size: 0, mtime: 0 };
  }
}

function listFiles(dir, exts) {
  try {
    return fs
      .readdirSync(dir)
      .filter((f) => !exts || exts.some((e) => f.toLowerCase().endsWith(e)))
      .map((name) => {
        const full = path.join(dir, name);
        const st = fs.statSync(full);
        return { name, size: st.size, mtime: st.mtimeMs };
      })
      .sort((a, b) => b.mtime - a.mtime);
  } catch {
    return [];
  }
}

function readScripts() {
  return JSON.parse(fs.readFileSync(path.join(DATA_DIR, "scripts.json"), "utf8"));
}

function writeScripts(scripts) {
  fs.writeFileSync(path.join(DATA_DIR, "scripts.json"), JSON.stringify(scripts, null, 2), "utf8");
}

function getState() {
  const scripts = readScripts();
  const stylesInfo = {};
  const allClips = [];
  for (const id of Object.keys(scripts.styles || {})) {
    const clipDir = path.join(DATA_DIR, "clips", id);
    const clips = {};
    for (const slot of VALID_SLOTS) {
      const info = fileInfo(path.join(clipDir, slot));
      clips[slot] = info;
      if (info.exists) {
        allClips.push({ styleId: id, name: slot, relPath: `clips/${id}/${slot}`, size: info.size, mtime: info.mtime });
      }
    }
    stylesInfo[id] = {
      ...scripts.styles[id],
      clips,
      hasDemo: fileInfo(path.join(DATA_DIR, "work", id, "demo.mp4")).exists,
      output: fileInfo(path.join(DATA_DIR, "output", `${id}_9x16.mp4`)),
    };
  }
  return {
    projectRoot: __dirname,
    url: scripts.url || DEFAULT_TARGET_URL,
    styles: stylesInfo,
    ai: {
      providers: AI_PROVIDERS,
    },
    files: {
      clips: allClips.sort((a, b) => b.mtime - a.mtime),
      bgms: listFiles(path.join(DATA_DIR, "bgm"), [".mp3", ".ogg", ".wav", ".m4a"]),
      outputs: listFiles(path.join(DATA_DIR, "output"), [".mp4"]),
      archives: listFiles(path.join(DATA_DIR, "archive"), [".mp4"]),
    },
    bgms: listFiles(path.join(DATA_DIR, "bgm"), [".mp3", ".ogg", ".wav", ".m4a"]),
    archives: listFiles(path.join(DATA_DIR, "archive"), [".mp4"]),
    briefs: readBriefs(),
    flowPrompts: fs.existsSync(path.join(DATA_DIR, "flow_prompts.txt"))
      ? fs.readFileSync(path.join(DATA_DIR, "flow_prompts.txt"), "utf8")
      : "",
    xiaohongshuCopy: fs.existsSync(path.join(DATA_DIR, "xiaohongshu_copy.md"))
      ? fs.readFileSync(path.join(DATA_DIR, "xiaohongshu_copy.md"), "utf8")
      : "",
    job: {
      running: currentJob.running,
      style: currentJob.style,
      fast: currentJob.fast,
      startedAt: currentJob.startedAt,
      finishedAt: currentJob.finishedAt,
      exitCode: currentJob.exitCode,
      logs: currentJob.logs.slice(-12000),
    },
  };
}

function serveFileWithRange(req, res, filePath, downloadName = null) {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    res.writeHead(404);
    res.end("Not found");
    return;
  }
  const st = fs.statSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME[ext] || "application/octet-stream";
  const headers = {
    "Content-Type": contentType,
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-cache",
  };
  if (downloadName) {
    headers["Content-Disposition"] = `attachment; filename="${downloadName}"`;
  }
  const range = req.headers.range;
  if (range) {
    const match = /bytes=(\d*)-(\d*)/.exec(range);
    const start = match && match[1] ? parseInt(match[1], 10) : 0;
    const end = match && match[2] ? parseInt(match[2], 10) : st.size - 1;
    if (start >= st.size || end >= st.size || start > end) {
      res.writeHead(416, { "Content-Range": `bytes */${st.size}` });
      res.end();
      return;
    }
    res.writeHead(206, {
      ...headers,
      "Content-Range": `bytes ${start}-${end}/${st.size}`,
      "Content-Length": end - start + 1,
    });
    fs.createReadStream(filePath, { start, end }).pipe(res);
  } else {
    res.writeHead(200, { ...headers, "Content-Length": st.size });
    fs.createReadStream(filePath).pipe(res);
  }
}

function safeJoin(base, rel) {
  const full = path.resolve(base, rel);
  if (!full.startsWith(path.resolve(base) + path.sep) && full !== path.resolve(base)) {
    return null;
  }
  return full;
}

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    const pathname = decodeURIComponent(u.pathname);

    if (req.method === "GET" && pathname === "/health") {
      return sendJson(res, 200, { ok: true, service: "iot-video-studio" });
    }

    if (req.method === "GET" && pathname === "/api/state") {
      return sendJson(res, 200, getState());
    }

    // Create new style dynamically
    if (req.method === "POST" && pathname === "/api/styles") {
      const body = await readJsonBody(req);
      const scripts = readScripts();
      let id = (body.id || "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
      if (!id) {
        id = `proj_${Date.now().toString(36).slice(-5)}`;
      }
      if (!STYLE_ID_RE.test(id)) return sendJson(res, 400, { ok: false, error: "项目 ID 仅支持小写字母、数字、-_（2~25位）" });
      if (scripts.styles[id]) return sendJson(res, 409, { ok: false, error: `项目 ${id} 已存在` });

      scripts.styles[id] = {
        name: (body.name || `未命名项目 (${id})`).trim(),
        voice: body.voice ?? "zh-CN-YunxiNeural",
        rate: body.rate || "+4%",
        bgm: body.bgm || "none",
        narration: body.narration || "",
        actions: ["orbit", "scenes", "light-dimmer"],
      };
      writeScripts(scripts);
      fs.mkdirSync(path.join(DATA_DIR, "clips", id), { recursive: true });
      fs.mkdirSync(path.join(DATA_DIR, "work", id), { recursive: true });
      return sendJson(res, 200, { ok: true, id, state: getState() });
    }

    // Update or delete style
    const styleMatch = /^\/api\/style\/([a-z0-9][a-z0-9_-]{1,24})$/.exec(pathname);
    if (styleMatch) {
      const id = styleMatch[1];
      const scripts = readScripts();
      if (req.method === "POST") {
        const body = await readJsonBody(req);
        if (typeof body.url === "string" && body.url.trim()) scripts.url = body.url.trim();
        if (!scripts.styles[id]) scripts.styles[id] = {};
        for (const k of ["name", "voice", "rate", "bgm", "narration"]) {
          if (typeof body[k] === "string") scripts.styles[id][k] = body[k];
        }
        writeScripts(scripts);
        return sendJson(res, 200, { ok: true, state: getState() });
      }
      if (req.method === "DELETE") {
        if (!scripts.styles[id]) return sendJson(res, 404, { ok: false, error: "风格不存在" });
        if (Object.keys(scripts.styles).length <= 1) return sendJson(res, 400, { ok: false, error: "至少保留一个风格" });
        delete scripts.styles[id];
        writeScripts(scripts);
        fs.rmSync(path.join(DATA_DIR, "clips", id), { recursive: true, force: true });
        fs.rmSync(path.join(DATA_DIR, "work", id), { recursive: true, force: true });
        try { fs.unlinkSync(path.join(DATA_DIR, "output", `${id}_9x16.mp4`)); } catch {}
        return sendJson(res, 200, { ok: true, state: getState() });
      }
    }

    // Briefs / Conversation Notes CRUD
    if (req.method === "POST" && pathname === "/api/briefs") {
      const body = await readJsonBody(req);
      const list = readBriefs();
      const title = uniqueName(list.map((x) => x.title), body.title || "未命名创作需求");
      const item = {
        id: `brief_${Date.now()}`,
        title,
        styleId: typeof body.styleId === "string" ? body.styleId.trim() : "",
        status: body.status || "todo",
        summary: (body.summary || "").trim(),
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      list.unshift(item);
      writeBriefs(list);
      return sendJson(res, 200, { ok: true, item, state: getState() });
    }
    const briefMatch = /^\/api\/briefs\/([a-zA-Z0-9_-]+)$/.exec(pathname);
    if (briefMatch) {
      const bid = briefMatch[1];
      const list = readBriefs();
      const idx = list.findIndex((x) => x.id === bid);
      if (idx === -1) return sendJson(res, 404, { ok: false, error: "记录不存在" });
      if (req.method === "PUT") {
        const body = await readJsonBody(req);
        for (const k of ["title", "styleId", "status", "summary"]) {
          if (typeof body[k] === "string") list[idx][k] = body[k];
        }
        list[idx].updatedAt = Date.now();
        writeBriefs(list);
        return sendJson(res, 200, { ok: true, state: getState() });
      }
      if (req.method === "DELETE") {
        list.splice(idx, 1);
        writeBriefs(list);
        return sendJson(res, 200, { ok: true, state: getState() });
      }
    }

    // Live fetch models list from provider using caller-provided API key (never persisted on server)
    if (req.method === "POST" && pathname === "/api/ai/models") {
      const body = await readJsonBody(req);
      const provider = body.provider || "deepseek";
      const p = AI_PROVIDERS[provider];
      if (!p) return sendJson(res, 400, { ok: false, error: "不支持的厂商" });
      const apiKey = (body.apiKey || "").trim();
      if (!apiKey) return sendJson(res, 400, { ok: false, error: `请先输入 ${p.label} 的 API Key` });
      const baseUrl = (body.baseUrl || "").trim().replace(/\/+$/, "");
      const modelsUrl = provider === "custom" ? `${baseUrl}/models` : p.modelsEndpoint;
      if (!modelsUrl || modelsUrl.startsWith("/")) return sendJson(res, 400, { ok: false, error: "请先填写自定义 Base URL（例如 https://xxx/v1）" });

      const headers =
        provider === "claude"
          ? { "x-api-key": apiKey, "anthropic-version": "2023-06-01" }
          : { Authorization: `Bearer ${apiKey}` };
      const resp = await fetch(modelsUrl, { headers });
      const data = await resp.json();
      if (!resp.ok) return sendJson(res, resp.status, { ok: false, error: data?.error?.message || `HTTP ${resp.status}` });
      const ids = (data.data || [])
        .map((m) => (m.id || "").replace(/^models\//, ""))
        .filter(Boolean)
        .sort();
      return sendJson(res, 200, { ok: true, models: ids.length ? ids : p.models });
    }

    // Online AI streaming generation from brief (SSE text/event-stream, API key memory-only)
    if (req.method === "POST" && pathname === "/api/ai/generate") {
      const body = await readJsonBody(req);
      const provider = body.provider || "deepseek";
      const model = body.model || AI_PROVIDERS[provider]?.models?.[0] || "deepseek-chat";
      const title = (body.title || "").trim();
      const summary = (body.summary || "").trim();
      if (!title) return sendJson(res, 400, { ok: false, error: "请先填写需求标题" });

      const apiKey = (body.apiKey || "").trim();
      const baseUrl = (body.baseUrl || "").trim();
      if (!apiKey) return sendJson(res, 400, { ok: false, error: `请先输入 ${AI_PROVIDERS[provider]?.label || provider} 的 API Key` });

      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      });
      const emit = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);

      try {
        emit({ type: "status", text: `已连接 ${AI_PROVIDERS[provider]?.label || provider} (${model})，正在实时生成...` });
        const { parsed } = await streamOnlineAi({
          provider,
          model,
          apiKey,
          baseUrl,
          title,
          summary,
          onChunk: (text) => emit({ type: "chunk", text }),
        });

        // Create or update project in scripts.json (auto-deduplicate project name if creating new)
        const scripts = readScripts();
        let projId = (body.styleId || "").trim();
        const isNewProj = !projId || !scripts.styles[projId];
        if (isNewProj) {
          projId = `proj_${Date.now().toString(36).slice(-5)}`;
          fs.mkdirSync(path.join(DATA_DIR, "clips", projId), { recursive: true });
          fs.mkdirSync(path.join(DATA_DIR, "work", projId), { recursive: true });
        }
        const allowedVoices = new Set(["zh-CN-YunxiNeural", "zh-CN-YunyangNeural", "zh-CN-XiaoxiaoNeural", ""]);
        const voice = allowedVoices.has(parsed.voice) ? parsed.voice : "zh-CN-YunxiNeural";
        const rawProjName = (parsed.projectName || title).slice(0, 24);
        const existingProjNames = Object.entries(scripts.styles || {})
          .filter(([k]) => k !== projId)
          .map(([, v]) => v?.name || "");
        const finalProjName = isNewProj ? uniqueName(existingProjNames, rawProjName) : rawProjName;
        scripts.styles[projId] = {
          ...(scripts.styles[projId] || {}),
          name: finalProjName,
          voice,
          rate: voice ? "+4%" : "+0%",
          bgm: scripts.styles[projId]?.bgm || (voice ? "none" : "gymnopedie_no1.mp3"),
          narration: typeof parsed.narration === "string" ? parsed.narration : "",
          actions: scripts.styles[projId]?.actions || ["orbit", "scenes", "light-dimmer"],
        };
        writeScripts(scripts);

        if (parsed.xiaohongshuCopy) {
          const xhsPath = path.join(DATA_DIR, "xiaohongshu_copy.md");
          const prev = fs.existsSync(xhsPath) ? fs.readFileSync(xhsPath, "utf8") : "";
          const block = `\n\n---\n\n## ${scripts.styles[projId].name}（${projId} · 在线 AI 生成）\n\n${parsed.xiaohongshuCopy.trim()}\n`;
          fs.writeFileSync(xhsPath, prev.trimEnd() + block, "utf8");
        }
        if (parsed.flowPrompts) {
          const fpPath = path.join(DATA_DIR, "flow_prompts.txt");
          const prev = fs.existsSync(fpPath) ? fs.readFileSync(fpPath, "utf8") : "";
          const block = `\n\n============================================================\n${scripts.styles[projId].name}（${projId} · 在线 AI 生成）\n============================================================\n\n${parsed.flowPrompts.trim()}\n`;
          fs.writeFileSync(fpPath, prev.trimEnd() + block, "utf8");
        }

        const briefs = readBriefs();
        const finalBriefTitle = uniqueName(briefs.map((x) => x.title), title);
        briefs.unshift({
          id: `brief_${Date.now()}`,
          title: finalBriefTitle,
          styleId: projId,
          status: "doing",
          summary: summary || "",
          aiResult: {
            provider,
            model,
            projectName: scripts.styles[projId].name,
            voice,
            narration: scripts.styles[projId].narration,
            xiaohongshuCopy: typeof parsed.xiaohongshuCopy === "string" ? parsed.xiaohongshuCopy.trim() : "",
            flowPrompts: typeof parsed.flowPrompts === "string" ? parsed.flowPrompts.trim() : "",
          },
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
        writeBriefs(briefs);

        emit({ type: "done", projectId: projId, projectName: scripts.styles[projId].name, state: getState() });
      } catch (err) {
        emit({ type: "error", error: err.message || String(err) });
      }
      return res.end();
    }

    // Update flow_prompts.txt or xiaohongshu_copy.md
    if (req.method === "POST" && pathname === "/api/docs") {
      const body = await readJsonBody(req);
      if (typeof body.flowPrompts === "string") {
        fs.writeFileSync(path.join(DATA_DIR, "flow_prompts.txt"), body.flowPrompts, "utf8");
      }
      if (typeof body.xiaohongshuCopy === "string") {
        fs.writeFileSync(path.join(DATA_DIR, "xiaohongshu_copy.md"), body.xiaohongshuCopy, "utf8");
      }
      return sendJson(res, 200, { ok: true });
    }

    // Upload video clip (raw binary stream)
    const upClipMatch = /^\/api\/upload\/([a-z0-9][a-z0-9_-]{1,24})\/(01_hook\.mp4|02_transition\.mp4|04_outro\.mp4)$/.exec(pathname);
    if (req.method === "POST" && upClipMatch) {
      const [, styleId, slot] = upClipMatch;
      const dir = path.join(DATA_DIR, "clips", styleId);
      fs.mkdirSync(dir, { recursive: true });
      const dst = path.join(dir, slot);
      try { fs.unlinkSync(dst); } catch {}
      const ws = fs.createWriteStream(dst);
      let bytes = 0;
      const MAX = 160 * 1024 * 1024;
      req.on("data", (chunk) => {
        bytes += chunk.length;
        if (bytes > MAX) {
          ws.destroy();
          try { fs.unlinkSync(dst); } catch {}
          req.destroy();
        }
      });
      req.pipe(ws);
      ws.on("finish", () => sendJson(res, 200, { ok: true, bytes, state: getState() }));
      ws.on("error", (err) => sendJson(res, 500, { ok: false, error: err.message }));
      return;
    }

    // Upload custom BGM mp3
    if (req.method === "POST" && pathname === "/api/upload/bgm") {
      const rawName = (u.searchParams.get("name") || `bgm_${Date.now()}.mp3`).replace(/[^a-zA-Z0-9._-]/g, "_");
      const fileName = /\.(mp3|ogg|wav|m4a)$/i.test(rawName) ? rawName : `${rawName}.mp3`;
      const dir = path.join(DATA_DIR, "bgm");
      fs.mkdirSync(dir, { recursive: true });
      const dst = path.join(dir, fileName);
      const ws = fs.createWriteStream(dst);
      req.pipe(ws);
      ws.on("finish", () => sendJson(res, 200, { ok: true, name: fileName, state: getState() }));
      ws.on("error", (err) => sendJson(res, 500, { ok: false, error: err.message }));
      return;
    }

    // Unified file deletion (clips, bgm, output, archive)
    if (req.method === "DELETE" && pathname === "/api/file") {
      const category = u.searchParams.get("category") || "";
      const name = u.searchParams.get("name") || "";
      const styleId = u.searchParams.get("styleId") || "";
      let target = null;
      if (category === "clips" && STYLE_ID_RE.test(styleId) && VALID_SLOTS.has(name)) {
        target = safeJoin(path.join(DATA_DIR, "clips", styleId), name);
      } else if (["bgm", "output", "archive"].includes(category) && name && !name.includes("/") && !name.includes("..")) {
        target = safeJoin(path.join(DATA_DIR, category), name);
      }
      if (!target || !fs.existsSync(target)) {
        return sendJson(res, 404, { ok: false, error: "文件不存在或路径非法" });
      }
      fs.unlinkSync(target);
      return sendJson(res, 200, { ok: true, state: getState() });
    }

    // Legacy delete clip endpoint (keep compatibility)
    const delClipMatch = /^\/api\/clip\/([a-z0-9][a-z0-9_-]{1,24})\/(01_hook\.mp4|02_transition\.mp4|04_outro\.mp4)$/.exec(pathname);
    if (req.method === "DELETE" && delClipMatch) {
      const [, styleId, slot] = delClipMatch;
      try { fs.unlinkSync(path.join(DATA_DIR, "clips", styleId, slot)); } catch {}
      return sendJson(res, 200, { ok: true, state: getState() });
    }

    // Archive finished MP4
    const archMatch = /^\/api\/archive\/([a-z0-9][a-z0-9_-]{1,24})$/.exec(pathname);
    if (req.method === "POST" && archMatch) {
      const styleId = archMatch[1];
      const src = path.join(DATA_DIR, "output", `${styleId}_9x16.mp4`);
      if (!fs.existsSync(src)) return sendJson(res, 404, { ok: false, error: "成片尚未生成" });
      const ts = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
      const name = `${styleId}_9x16_${ts}.mp4`;
      fs.mkdirSync(path.join(DATA_DIR, "archive"), { recursive: true });
      fs.copyFileSync(src, path.join(DATA_DIR, "archive", name));
      return sendJson(res, 200, { ok: true, name, state: getState() });
    }

    // Start render job
    const renderMatch = /^\/api\/render\/([a-z0-9][a-z0-9_-]{1,24})$/.exec(pathname);
    if (req.method === "POST" && renderMatch) {
      if (currentJob.running) {
        return sendJson(res, 409, { ok: false, error: `正在渲染 ${currentJob.style}，请等待完成或先取消` });
      }
      const styleId = renderMatch[1];
      const body = await readJsonBody(req);
      const fast = Boolean(body.fast);
      const args = [path.join(ENGINE_DIR, "make-video.sh"), styleId];
      if (fast) args.push("--skip-record");

      currentJob = {
        running: true,
        style: styleId,
        fast,
        startedAt: Date.now(),
        finishedAt: null,
        exitCode: null,
        logs: `[studio] Starting ${fast ? "Fast Remux (~10s)" : "Full 60fps 3D Render"} for ${styleId}...\n`,
        proc: null,
      };

      const proc = spawn("bash", args, {
        cwd: __dirname,
        env: { ...process.env, DATA_DIR },
      });
      currentJob.proc = proc;
      proc.stdout.on("data", (d) => { currentJob.logs += d.toString(); });
      proc.stderr.on("data", (d) => { currentJob.logs += d.toString(); });
      proc.on("close", (code) => {
        currentJob.running = false;
        currentJob.exitCode = code;
        currentJob.finishedAt = Date.now();
        currentJob.proc = null;
        currentJob.logs += `\n[studio] Finished with exit code ${code}\n`;
      });
      return sendJson(res, 200, { ok: true, state: getState() });
    }

    // Cancel running job
    if (req.method === "POST" && pathname === "/api/render/cancel") {
      if (currentJob.proc) {
        currentJob.proc.kill("SIGTERM");
        currentJob.logs += "\n[studio] Cancelled by user.\n";
      }
      return sendJson(res, 200, { ok: true });
    }

    // Serve media files (output, archive, clips, bgm, bgy_3d_ref.jpg)
    if ((req.method === "GET" || req.method === "HEAD") && pathname.startsWith("/media/")) {
      const rel = pathname.slice("/media/".length);
      const full = safeJoin(DATA_DIR, rel);
      if (!full) {
        res.writeHead(403);
        res.end("Forbidden");
        return;
      }
      const dl = u.searchParams.get("download") === "1" ? path.basename(full) : null;
      return serveFileWithRange(req, res, full, dl);
    }

    // Static frontend
    if (req.method === "GET" || req.method === "HEAD") {
      const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
      const full = safeJoin(PUBLIC_DIR, rel);
      if (full && fs.existsSync(full) && fs.statSync(full).isFile()) {
        if (req.method === "HEAD") {
          const st = fs.statSync(full);
          const ext = path.extname(full).toLowerCase();
          res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream", "Content-Length": st.size });
          return res.end();
        }
        return serveFileWithRange(req, res, full);
      }
    }

    res.writeHead(404);
    res.end("Not found");
  } catch (err) {
    console.error("[server error]", err);
    sendJson(res, 500, { ok: false, error: err.message });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[iot-video-studio] Listening on http://${HOST}:${PORT}`);
});
