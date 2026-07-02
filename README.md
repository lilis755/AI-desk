# AI 案头 · AIDesk

放在案头的 AI 实践手册，常读常新。单作者教程发布站：作者在后台写图文/音视频教程并发布，读者无需注册即可选中正文任意一段文字发起讨论。

## 启动

```bash
cd /Users/lilisi/Documents/coding/tutorial-forge
npm install
npm run build
npm run dev
```

默认访问地址：

```text
http://127.0.0.1:3317
```

默认管理员账号：

```text
邮箱：admin@example.com
密码：admin123456
```

生产使用前必须通过环境变量改掉默认账号和密钥：

```bash
ADMIN_EMAIL="you@example.com" ADMIN_PASSWORD="strong-password" SESSION_SECRET="change-me" npm run dev
```

## 功能

### 读者（前台）

- 首页：定位语、搜索、标签筛选、杂志式教程列表
- 详情页：正文阅读（顶部阅读进度条），图片、音频、视频页面内直接预览/播放
- 选中正文任意一段文字，就地弹出输入卡发表锚点评论
- 被讨论过的段落带淡黄底纹和角标（含评论数），点击角标从右侧抽屉查看该处讨论串
- 文末讨论区：全文评论 + 全部讨论串，任何人可回复参与讨论
- 原文被修改导致锚点失效时，评论降级显示"原文已修改"，不丢数据
- 评论表单带蜜罐字段，机器人填了会被静默丢弃

### 作者（后台，入口 `/admin/login`）

- 登录、退出；未登录访问后台自动跳登录页，登录后回到原页面
- 教程管理：新建、编辑、草稿/发布、标签；保存后停留在编辑页
- Tiptap 所见即所得编辑器：正文、H1/H2、列表、编号、引用、代码块、加粗、斜体、撤销重做
- 工具栏上传并插入图片（png/jpg/gif/webp）、音频（mp3/wav/m4a/aac/ogg）、视频（mp4/webm/mov），编辑器内直接预览，单文件上限 80MB
- 评论管理：查看全部讨论串、以"作者"身份回复（前台带作者标识）、隐藏/恢复不当讨论

## 技术要点

- Node >= 22.5，零框架，`node:sqlite` 持久化：`data/tutorial-forge.sqlite`
- 上传文件存放在 `data/uploads/`（与数据库同目录，备份时整个 `data/` 一起备份即可）
- 媒体文件服务支持 HTTP Range 请求，音视频可拖动进度条
- 正文以 Tiptap JSON 持久化（`body_json`），保存时为每个块级节点分配稳定 `blockId`，评论锚定到 `blockId`，多次编辑不丢锚
- 评论为单表线程模型：根评论（可带锚点与引文）+ `parent_id` 回复，管理员回复是带 `is_admin` 标识的普通回复
- 旧版 `admin_reply` 字段数据启动时自动迁移为线程回复
