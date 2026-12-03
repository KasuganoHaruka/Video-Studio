# Video Studio — Agent 接手与协作手册

> 本文档供**任何新会话的 AI Agent** 快速接手本项目。即使没有历史聊天记录，阅读本文档即可直接执行全部视频剪辑、文案生成与服务维护工作。

## 1. 项目概览与配置方式
- **项目根目录**：当前仓库根目录（可通过环境变量 `HOST` / `PORT` / `DATA_DIR` / `DEFAULT_TARGET_URL` / `CHROMIUM_PATH` 配置，严禁在代码中硬编码主机 IP 或用户绝对路径）
- **启动方式**：`npm start`（或 `node server.mjs`，默认监听 `127.0.0.1:8108`）

## 2. 目录与数据文件说明
- `server.mjs` — 零依赖 Node.js Web 后端（支持动态项目 CRUD、文件上传/下载/删除、Range 视频播放、SSE 流式 AI 生成、后台渲染）
- `public/index.html` — 单页前端工作台（暖白纸感极简风，按需加载视频/音频，API Key 严格仅存浏览器 `localStorage`）
- `engine/record-demo.mjs` — Playwright 无头逐帧 60fps 录屏脚本（逐帧抓取 + 触控光圈引导 + ffmpeg 插帧 60fps & Lanczos 超分至 1080×1920）
- `engine/make-video.sh` — 一键合成流水线：`./engine/make-video.sh <projectId> [--skip-record]`
  - `--skip-record` 极速模式（~10s）：复用 `data/work/<projectId>/demo.mp4`，仅重新生成 Edge-TTS 配音/字幕 + 替换片段/BGM + 合并导出。
- `data/scripts.json` — 项目配置总表（首次启动自动从 `data/scripts.example.json` 初始化）
- `data/briefs.json` — 创作需求单列表（含 `aiResult` 折叠展示）
- `data/xiaohongshu_copy.md` — 社媒发布文案库
- `data/flow_prompts.txt` — AI 视频提示词总表
- `data/clips/<projectId>/` — 上传的视频片段素材（`01_hook.mp4`、`02_transition.mp4`、`04_outro.mp4`）
- `data/bgm/` — 背景音乐库
- `data/output/<projectId>_9x16.mp4` — 最新 1080×1920 60fps 成片
- `data/archive/` — 历史存档成片

## 3. 接到用户「复制给 Agent」需求单时的标准流程
1. 查看 `data/scripts.json` 和 `data/briefs.json`。
2. 若需求单未关联已有项目，则在 `data/scripts.json` 的 `styles` 中新建一个项目 ID（如 `proj_xxx`），并创建 `data/clips/<id>/` 与 `data/work/<id>/`。
3. 写入：
   - `data/scripts.json`：中文口播文案（`narration`）、合适音色（`zh-CN-YunxiNeural` / `zh-CN-YunyangNeural` / `zh-CN-XiaoxiaoNeural` / `""`）与语速（`+4%`）及 BGM；
   - `data/xiaohongshu_copy.md`：追加该项目的 3 个备选标题 + 正文 + 评论区钩子 + 话题标签；
   - `data/flow_prompts.txt`：追加该项目的 9:16 英文视频提示词（片头 / 转场 / 片尾）；
   - `data/briefs.json`：将对应需求单关联到该项目 ID 并写入 `aiResult`，状态更新为 `doing`（文案已生成）或 `done`。
4. 若修改了 `server.mjs` 或 `engine/`，重启对应后台服务；仅改 `data/*` 或 `public/index.html` 无需重启，刷新网页即生效。

## 4. 关键避坑规则（已验证）
- 无头无 GPU 服务器上，3D 录屏必须走 `record-demo.mjs` 逐帧截图 + `minterpolate=fps=60:mi_mode=blend`，不能用实时 `recordVideo`。
- 字幕必须在标点处拆分为 ≤14 字单行（`FontSize=12, MarginV=20`），避免遮挡下半屏界面。
- API Key 严禁落盘到服务端磁盘，仅通过浏览器 `localStorage` 保管并在单次请求内存中转发。
