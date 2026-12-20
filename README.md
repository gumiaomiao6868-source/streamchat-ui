# StreamChat UI

> 一个使用 Vue 3 + TypeScript 构建的轻量级 AI 流式聊天界面,面向桌面与移动端,支持 Markdown、代码高亮、附件、会话持久化和异常恢复。

![Vue](https://img.shields.io/badge/Vue-3.5-42b883?logo=vue.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-6.0-3178c6?logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-8.4-646cff?logo=vite&logoColor=white)
![Vitest](https://img.shields.io/badge/Vitest-106%20tests-6da13f?logo=vitest&logoColor=white)

![StreamChat UI 桌面欢迎页](screenshots/ui-after-01-welcome-1440.png)

## 项目简介

StreamChat UI 是一个完整的 AI 聊天界面作品集项目。它使用本地 Mock 模拟流式回复,不依赖真实模型服务,因此可以直接克隆运行。

项目重点不在"接入模型",而在于把聊天产品的完整体验做扎实:

- 流式输出、停止生成、重新生成与会话隔离
- Markdown 渲染、代码高亮、代码复制、长内容滚动
- 附件选择、预览、校验与 Object URL 生命周期
- localStorage 持久化、刷新恢复、损坏数据保护
- 桌面/移动端响应式布局、深色模式
- 会话搜索、后台生成、可访问性细节

## 功能特性

### 对话与流式输出

- Mock 分片流式回复,支持用户中途停止。
- 切换会话时生成继续在后台进行,不会把原会话截断。
- 多个会话可同时独立生成;当前会话的输入、发送和停止按钮不受其他后台任务影响。
- 顶栏显示当前生成状态与后台任务数量,侧栏为正在生成的会话显示旋转标识。
- 每个会话以 `conversationId → { runId, controller }` 隔离,停止或删除只影响目标会话。

### Markdown 与代码

- markdown-it 渲染标题、列表、引用、表格等常用语法。
- highlight.js 按需注册 10 种常用语言,流式期间关闭高亮、结束后完整高亮。
- 流式文本首字立即展示,连续增量按 48ms 合并渲染,减少整段 Markdown 重解析。
- 代码块提供语言标签、复制按钮和成功/失败反馈。
- 表格与代码块在窄屏下使用容器内横向滚动,不撑破页面。
- 安全配置:`html: false`、URL 协议白名单、外链 `noopener noreferrer`、未知语言安全降级。

### 附件

- 支持图片与常见文档附件,单条消息最多 5 个。
- 图片限制 5 MB,普通文件限制 10 MB。
- 图片使用本地 Object URL 预览,消息发送后保留,删除消息/会话时释放。
- 附件元数据会随聊天记录持久化;刷新后图片显示「刷新后不可预览」占位。
- Object URL 不会写入 localStorage。

### 持久化与异常恢复

- 自动保存到 `localStorage`,使用脏标记与单定时器合并流式增量;结束/停止/切换时立即保存,无变化时跳过重复序列化。
- 刷新后恢复会话与消息,`pending / streaming` 状态恢复为 `stopped`。
- 未知数据版本、损坏 JSON、部分损坏数据均有保护策略:
  - 原始数据不会被空状态自动覆盖;
  - 损坏数据写入备份 Key;
  - 部分恢复会保留合法内容并提示;
  - 用户可通过顶栏「重置」显式解除保护。
- 存储异常时聊天仍可继续,错误状态不会反复闪烁。

### 搜索与导航

- 按会话标题搜索,大小写不敏感。
- 显示搜索结果数量,支持一键清除。
- 无结果时提供明确空状态。
- 最近对话按最后消息更新时间排序,重复新建会复用已有空会话。
- 每个会话独立保留未发送的文字和附件草稿,切换后自动恢复;删除会话时释放对应附件 URL。
- 新建对话会自动清除搜索词。
- 桌面侧栏可折叠,移动端抽屉提供焦点转移、焦点陷阱、背景 `inert` 与 Escape 关闭。

### 界面与可访问性

- Clean Minimal 视觉方向,复用 CSS Variables 与 Tailwind CSS。
- 桌面 1440 / 1280 / 1024、移动 390 / 375 均已回归。
- 浅色 / 深色主题持久化,首次访问跟随系统偏好,首帧前应用并同步 `theme-color`。
- 主题文字、辅助说明、危险提示和 Markdown 链接均按 WCAG AA 文本对比度校准。
- 流式回复结束、停止或失败时通过 `aria-live` 进行非打扰式播报。
- 按钮保留语义与 `aria-label`,消息滚动区可通过 Tab 聚焦并用键盘滚动。
- 尊重 `prefers-reduced-motion`。

## 技术栈

| 分类 | 技术 |
| --- | --- |
| 框架 | Vue 3.5(`<script setup>`) |
| 语言 | TypeScript 6(strict) |
| 状态 | Pinia 4 |
| 构建 | Vite 8 |
| 样式 | Tailwind CSS 4 + CSS Variables |
| Markdown | markdown-it 15 |
| 高亮 | highlight.js 11(按语言注册) |
| 图标 | lucide-vue-next |
| 测试 | Vitest 5 + jsdom + Playwright |

## 快速开始

要求 Node.js 20.19+ 或 22.12+。

```bash
npm install
npm run dev
```

Windows 用户也可以直接双击 `start.bat`。脚本会检查 Node/npm,缺少依赖时自动安装,并打开浏览器。

### 其他命令

```bash
npm run typecheck   # vue-tsc --noEmit
npm run test        # Vitest,106 项单元/组合测试
npm run test:e2e    # Playwright,5 项真实浏览器回归
npm run build       # 类型检查 + 生产构建
npm run preview     # 预览生产构建
```

`test:e2e` 默认使用本机 Chrome。若使用 Playwright 自带 Chromium,可先执行 `npx playwright install chromium`,再通过 `PLAYWRIGHT_CHANNEL=chromium` 指定通道。

## 项目结构

```text
.
├─ public/
│  └─ favicon.svg
├─ e2e/
│  └─ app.spec.ts        # 并发流、草稿、主题与移动端抽屉回归
├─ screenshots/          # 各阶段与视觉回归截图
├─ src/
│  ├─ components/
│  │  ├─ ChatInput.vue   # 输入、附件、发送/停止
│  │  ├─ ChatSidebar.vue # 会话列表、搜索、主题与用户信息
│  │  ├─ MessageItem.vue # 单条消息、Markdown、附件、状态
│  │  └─ MessageList.vue # 消息区、欢迎页、滚动与复制
│  ├─ composables/
│  │  ├─ useMarkdown.ts
│  │  ├─ useStreamingBuffer.ts
│  │  ├─ useTheme.ts
│  │  └─ useAutoScroll.ts
│  ├─ services/
│  │  ├─ chatService.ts  # ChatService 接口与 Mock 实现
│  │  └─ persistenceService.ts
│  ├─ stores/
│  │  └─ chat.ts         # 会话、流式、附件、持久化状态
│  ├─ types/chat.ts
│  ├─ App.vue
│  ├─ ChatPanel.vue      # 页面组合根
│  ├─ main.ts
│  └─ style.css
├─ index.html
├─ playwright.config.ts
├─ start.bat
├─ tsconfig.json
└─ vite.config.ts
```

## 架构说明

```text
ChatInput
   ↓
Pinia Store (sendMessage / startStream)
   ↓
ChatService.streamChat({ messages, signal, onDelta })
   ↓
流式分片 → onDelta → 目标会话消息 → 脏标记 → 单定时器合并保存
```

### ChatService

`ChatService` 是唯一的模型边界:

```ts
interface ChatService {
  streamChat(params: {
    messages: ReadonlyArray<ChatHistoryMessage>
    signal: AbortSignal
    onDelta: (delta: string) => void
  }): Promise<void>
}
```

当前使用本地 `mockChatService`。未来接入真实模型时,只需要提供同一接口的实现;由于 API Key 不能放在浏览器中,真实实现应通过服务端代理转发流式响应。`src/services/chatService.spec.ts` 与 `src/stores/chat.spec.ts` 已覆盖取消、错误和流式生命周期。

### 状态与并发保护

- `streamRuntimes` 按 `conversationId` 保存独立的 `runId` 与 `AbortController`。
- `onDelta`、`then`、`catch`、`finally` 都会检查对应会话的 runId。
- 活跃输入、停止按钮、重新生成规则和滚动状态只绑定当前会话。
- 停止或删除会话只中止该会话任务,其他后台流继续输出。
- 附件 Object URL 有明确所有权,重复释放受保护。

### 持久化

- 主 Key:`streamchat-ui:chat-state`
- 备份 Key:`streamchat-ui:chat-state:backup`
- 数据版本:`version: 1`
- 只持久化安全字段,不保存 Object URL、AbortController、runId 等运行时数据。

## 界面预览

| 桌面聊天 | 深色模式 |
| --- | --- |
| ![桌面聊天](screenshots/ui-after-02-chat-1440.png) | ![深色模式](screenshots/ui-after-05-dark-1440.png) |

| 附件状态 | 搜索 |
| --- | --- |
| ![附件状态](screenshots/ui-after-04-attachments.png) | ![搜索](screenshots/ui-after-15-search-1440.png) |

| 390px 欢迎页 | 390px 聊天 |
| --- | --- |
| ![390px 欢迎页](screenshots/ui-after-06-welcome-390.png) | ![390px 聊天](screenshots/ui-after-07-chat-390.png) |

| 375px 抽屉 | 持久化异常保护 |
| --- | --- |
| ![375px 抽屉](screenshots/ui-after-08-sidebar-375.png) | ![异常保护](screenshots/ui-after-12-protection.png) |

更多截图见 [`screenshots/`](screenshots/)。

## 测试与质量

```text
Test Files  7 passed (7)
Tests       106 passed (106)

Playwright: 5 passed (5)
```

覆盖范围包括:

- Mock 流式分片、取消、错误与回调异常
- 会话切换 / 新建 / 删除 / 重新生成
- 按会话草稿恢复、推荐问题与最近会话排序
- 多会话并发生成、按会话停止与跨会话隔离
- 附件校验、Object URL 释放与跨会话隔离
- localStorage 正常恢复、损坏数据保护、部分恢复、备份与重置
- 流式渲染缓冲、首字直出与结束收尾
- Markdown 渲染、XSS 防护、代码高亮
- 智能滚动与程序滚动识别
- 主题偏好读取、持久化与首帧应用
- 移动端抽屉焦点管理、背景隔离与键盘滚动

已通过:

- `npm run typecheck`
- `npm test`
- `npm run test:e2e`
- `npm run build`
- Playwright + Chrome 浏览器回归(并发流、草稿、主题与移动端抽屉)

## 已知限制

- 当前使用本地 Mock 回复,不调用真实模型,也不产生 API 费用。
- 搜索范围为会话标题,不搜索消息正文。
- 附件不会被上传或解析,刷新后图片只能显示占位。
- localStorage 为单浏览器存储,不做多标签同步或云同步。
- 长会话使用普通列表渲染,暂未引入虚拟列表。

## Roadmap

- 通过服务端代理接入真实模型流式 API
- 消息正文搜索与匹配片段
- 附件上传与视觉模型支持
- 更长会话的渲染优化

## 说明

本项目用于学习与前端作品集展示。Mock 回复内容仅用于演示交互,不代表真实模型输出。
