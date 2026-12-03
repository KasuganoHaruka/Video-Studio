# Video Studio

一款轻量、零外部 Web 框架依赖的 **9:16 竖屏短视频自动化剪辑、配音与 AI 文案工作台**。

适用于将 Web / 3D 交互演示页面一键转化为 **1080×1920 · 60fps** 高清短视频，并整合了 **Edge-TTS 中文自然配音、自动单行字幕、Google Flow/AI 片段混剪、多厂商流式 AI 文案生成与统一文件管理**。

## 核心功能

- **🎬 视频合成器**
  - 动态新建 / 删除视频项目（自动编号去重）。
  - 支持 **⚡ 极速重新合成（~10 秒）**（复用已有 60fps 录屏，仅重配音/换 BGM/换片头片尾）与 **🎬 全流程 60fps 重新渲染**。
  - 无头服务器 CPU 环境下通过逐帧确定性渲染 + `ffmpeg` 60fps 插帧与 Lanczos 超分，彻底告别掉帧卡顿。
- **💬 创作需求单 & 在线流式 AI（SSE）**
  - 内置 11 家主流大模型厂商预设（DeepSeek / Google Gemini / OpenAI / Claude / 通义千问 / 智谱 GLM / Kimi / 豆包 / 硅基流动 / OpenRouter / 自定义 OpenAI 兼容中转）。
  - 实时流式输出（SSE），自动创建项目并写入口播稿、社媒发布文案与 AI 视频提示词。
  - **隐私安全**：API Key **仅保存在用户本地浏览器 `localStorage`**，绝不落盘到服务端。
- **📁 统一文件管理中心**
  - 集中管理上传的片段素材、背景音乐（BGM）、60fps 输出成片与历史存档，支持按需加载预览、下载与删除。
- **📝 社媒文案库 & ✨ AI 视频提示词库**
  - 统一编辑、保存与一键复制小红书 / 抖音 / 视频号文案及 9:16 视频提示词。

## 环境依赖

- **Node.js** `>= 20`（使用内置 `fetch` 与 `http`，后端零第三方框架依赖）
- **ffmpeg**（视频插帧、缩放、字幕烧录与音视频封装）
- **edge-tts**（`pip install edge-tts`，用于免费中文自然语音与 SRT 字幕生成）
- **Playwright + Chromium**（仅在执行全流程网页录屏时需要，`npm install` 安装 `playwright-core`）
- 中文字体（Linux 推荐安装 `fonts-noto-cjk` 用于字幕渲染）

## 快速启动

```bash
# 1. 克隆项目
git clone https://github.com/KasuganoHaruka/Video-Studio.git
cd Video-Studio

# 2. 安装录屏引擎依赖（如仅用剪辑/配音/文案可跳过）
npm install

# 3. 可选：参考 .env.example 设置环境变量
export HOST=127.0.0.1
export PORT=8108
export DEFAULT_TARGET_URL=http://localhost:3000/

# 4. 启动服务
npm start
```

打开浏览器访问 `http://127.0.0.1:8108/` 即可使用（生产环境建议通过 Caddy / Nginx 反向代理提供 HTTPS）。

## 环境变量

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | 服务监听地址 |
| `PORT` | `8108` | 服务监听端口 |
| `DATA_DIR` | `./data` | 运行期数据目录（项目配置、素材、成片、存档） |
| `DEFAULT_TARGET_URL` | `http://localhost:3000/` | 首次初始化时的默认录屏目标网页地址 |
| `CHROMIUM_PATH` | 自动检测 | 可选，指定系统 Chromium 可执行文件路径 |

## 目录结构

```text
.
├── server.mjs               # 零依赖 Node.js Web 后端（REST API + SSE + Range 媒体流）
├── public/
│   └── index.html           # 暖白纸感极简单页前端工作台
├── engine/
│   ├── record-demo.mjs      # Playwright 60fps 逐帧录屏脚本
│   └── make-video.sh        # Edge-TTS + ffmpeg 一键合成流水线
├── data/
│   └── scripts.example.json # 示例项目配置模板（首次运行自动初始化 data/）
├── AGENT_README.md          # AI Agent 协作接手手册
├── .env.example             # 环境变量示例
└── package.json
```

## License

MIT
