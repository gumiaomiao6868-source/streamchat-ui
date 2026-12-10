import { formatFileSize } from '../types/chat'
import type {
  ChatHistoryMessage,
  ChatService,
  ChatStreamParams,
} from '../types/chat'

const FENCE = '```'
const THINKING_DELAY = 350
const ATTACHMENT_THINKING_DELAY = 550
const MIN_CHUNK_DELAY = 18
const MAX_CHUNK_DELAY = 38
const MIN_CHUNK_SIZE = 2
const MAX_CHUNK_SIZE = 4

function codeBlock(language: string, code: string): string {
  return [FENCE + language, code, FENCE].join('\n')
}

function findLastUserMessage(
  messages: ReadonlyArray<ChatHistoryMessage>,
): ChatHistoryMessage | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.role === 'user') return message
  }
  return undefined
}

const GREETING_REPLY =
  '你好，我是 StreamChat 的本地 Mock 助手。你可以问我 Vue、JavaScript、CSS，也可以上传图片或普通文件，我会根据附件元数据返回一段明确标记为模拟的识别结果。'

const VUE_REPLY = [
  '## Vue 3 响应式原理',
  '',
  'Vue 3 使用 Proxy 拦截对象的读写操作，核心过程可以概括为三步：',
  '',
  '1. 读取属性时，track 记录当前正在运行的副作用；',
  '2. 修改属性时，trigger 找出依赖并重新执行；',
  '3. 渲染函数、computed 和 watch 都建立在同一套依赖系统上。',
  '',
  '相比 Object.defineProperty，Proxy 可以监听新增属性、删除属性和数组索引变化。',
  '',
  codeBlock(
    'js',
    [
      "import { reactive, effect } from 'vue'",
      '',
      'const state = reactive({ count: 0 })',
      '',
      "effect(() => {",
      "  console.log('count is', state.count)",
      '})',
      '',
      'state.count += 1 // 触发 effect 重新执行',
    ].join('\n'),
  ),
  '',
  '补充：ref 适合基础类型或需要整体替换的对象，reactive 更适合结构稳定的对象。',
].join('\n')

const JS_REPLY = [
  '## JavaScript 防抖',
  '',
  '防抖的核心是：每次触发都重置计时器，只有在停止触发一段时间后才真正执行。',
  '',
  codeBlock(
    'js',
    [
      'function debounce(fn, delay = 300) {',
      '  let timer = null',
      '',
      '  return (...args) => {',
      '    if (timer) clearTimeout(timer)',
      '    timer = setTimeout(() => fn(...args), delay)',
      '  }',
      '}',
    ].join('\n'),
  ),
  '',
  '常见使用场景：',
  '',
  '- 搜索框输入联想；',
  '- 窗口 resize 后重新计算布局；',
  '- 频繁点击的提交按钮。',
  '',
  '如果需要在首次触发时立即执行，可以再增加一个 leading 选项。',
].join('\n')

const CSS_REPLY = [
  '## CSS Grid 响应式卡片',
  '',
  '使用 auto-fit 与 minmax 可以在不写媒体查询的情况下完成自适应列数。',
  '',
  codeBlock(
    'html',
    [
      '<div class="card-grid">',
      '  <article class="card">卡片一</article>',
      '  <article class="card">卡片二</article>',
      '  <article class="card">卡片三</article>',
      '</div>',
    ].join('\n'),
  ),
  '',
  codeBlock(
    'css',
    [
      '.card-grid {',
      '  display: grid;',
      '  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));',
      '  gap: 16px;',
      '}',
      '',
      '.card {',
      '  border: 1px solid #e5e7eb;',
      '  border-radius: 12px;',
      '  padding: 16px;',
      '}',
    ].join('\n'),
  ),
  '',
  '当容器宽度不足 220px 时，列数会自动减少；空间充足时则会自动增加。',
].join('\n')

const TABLE_REPLY = [
  '| 方案 | 适合场景 | 注意事项 |',
  '| --- | --- | --- |',
  '| 纯 composable | 单页面、状态只在局部共享 | 缺少统一调试工具与约定 |',
  '| Pinia | 中大型应用、跨页面共享 | 需要明确 Store 边界，避免变成全局变量 |',
  '| Vuex | 存量 Vue 2 项目、需要严格 mutation 流程 | 新项目通常优先 Pinia |',
  '',
  '选择建议：',
  '',
  '- 状态只在一个页面内使用：优先 composable；',
  '- 需要跨路由共享、调试和时间旅行：Pinia；',
  '- 维护 Vue 2 老项目：沿用 Vuex。',
].join('\n')

const STEPS_REPLY = [
  '排查首屏性能可以按下面的顺序进行：',
  '',
  '1. 先量化：用 Lighthouse 记录 LCP、CLS、TBT，保存改动前的基线；',
  '2. 看网络：确认首屏关键资源是否过大，是否存在串行请求；',
  '3. 看渲染：检查是否有大量同步布局、长任务或阻塞渲染的脚本；',
  '4. 看 JavaScript：拆分非关键代码，避免首屏加载整个应用；',
  '5. 看图片和字体：使用合适尺寸与格式，设置字体加载策略；',
  '6. 回归验证：每次只改一个变量，对比基线数据。',
  '',
  '不要在没有指标的情况下直接优化，否则很难判断收益。',
].join('\n')

const GENERAL_REPLY = [
  '这是一个值得展开的问题。可以从三个角度来回答：',
  '',
  '- 先明确目标和约束，避免只讨论技术细节；',
  '- 再列出可选方案，比较复杂度、维护成本和收益；',
  '- 最后给出一个可以落地的最小方案。',
  '',
  '如果你愿意补充具体场景，我可以继续给出更针对性的建议。',
].join('\n')

function buildAttachmentReply(lastUser: ChatHistoryMessage): string {
  const images = lastUser.attachments.filter((attachment) => attachment.type === 'image')
  const files = lastUser.attachments.filter((attachment) => attachment.type === 'file')
  const lines: string[] = [
    images.length > 0 ? '【模拟识别结果】' : '【模拟文件处理结果】',
    '当前版本没有接入真实视觉模型或 OCR，下面只是基于附件元数据生成的模拟反馈。',
  ]

  if (images.length > 0) {
    lines.push('', `我收到了 ${images.length} 张图片：`)
    for (const image of images) {
      lines.push(`- ${image.name}（${image.mimeType}，${formatFileSize(image.size)}）`)
    }
    lines.push('', '如果接入真实视觉模型，这里会描述图片中的主体、文字或界面结构。')
  }

  if (files.length > 0) {
    if (images.length > 0) {
      lines.push('', '【模拟文件处理结果】')
    }
    lines.push('', `我收到了 ${files.length} 个文件：`)
    for (const file of files) {
      lines.push(`- ${file.name}（${file.mimeType}，${formatFileSize(file.size)}）`)
    }
    lines.push('', '当前版本不会读取或解析文件内容，仅展示附件交互流程。')
  }

  const text = lastUser.content.trim()
  if (text) {
    lines.push('', `你同时提到：“${text}”。等接入真实模型后，我会结合附件一起回答。`)
  }

  return lines.join('\n')
}

function pickReply(messages: ReadonlyArray<ChatHistoryMessage>): string {
  const lastUser = findLastUserMessage(messages)
  if (!lastUser) return GREETING_REPLY

  if (lastUser.attachments.length > 0) {
    return buildAttachmentReply(lastUser)
  }

  const text = lastUser.content.toLowerCase()

  if (/vue|响应式|composition api/.test(text)) return VUE_REPLY
  if (/javascript|防抖|debounce|闭包|事件循环|event loop|\bjs\b/.test(text)) {
    return JS_REPLY
  }
  if (/css|grid|flex|布局|样式/.test(text)) return CSS_REPLY
  if (/表格|对比|选型|pinia|vuex|状态管理/.test(text)) return TABLE_REPLY
  if (/步骤|排查|优化|如何|怎么|流程/.test(text)) return STEPS_REPLY
  if (/你好|hello|hi|在吗/.test(text)) return GREETING_REPLY

  return GENERAL_REPLY
}

function splitIntoChunks(text: string): string[] {
  const characters = Array.from(text)
  const chunks: string[] = []
  let index = 0

  while (index < characters.length) {
    const size =
      MIN_CHUNK_SIZE +
      Math.floor(Math.random() * (MAX_CHUNK_SIZE - MIN_CHUNK_SIZE + 1))
    chunks.push(characters.slice(index, index + size).join(''))
    index += size
  }

  return chunks
}

function nextChunkDelay(): number {
  return (
    MIN_CHUNK_DELAY +
    Math.floor(Math.random() * (MAX_CHUNK_DELAY - MIN_CHUNK_DELAY + 1))
  )
}

function toAbortError(reason: unknown): unknown {
  if (
    typeof reason === 'object' &&
    reason !== null &&
    (reason as { name?: unknown }).name === 'AbortError'
  ) {
    return reason
  }
  return new DOMException('The chat stream was aborted.', 'AbortError')
}

export const mockChatService: ChatService = {
  streamChat({ messages, signal, onDelta }: ChatStreamParams): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      if (signal.aborted) {
        reject(toAbortError(signal.reason))
        return
      }

      const lastUser = findLastUserMessage(messages)
      const hasAttachments = (lastUser?.attachments.length ?? 0) > 0
      const chunks = splitIntoChunks(pickReply(messages))

      let chunkIndex = 0
      let timer: number | undefined
      let settled = false

      const cleanup = () => {
        if (timer !== undefined) {
          window.clearTimeout(timer)
          timer = undefined
        }
        signal.removeEventListener('abort', handleAbort)
      }

      const settle = (action: () => void) => {
        if (settled) return
        settled = true
        cleanup()
        action()
      }

      const handleAbort = () => {
        settle(() => reject(toAbortError(signal.reason)))
      }

      const scheduleNext = (delay: number) => {
        if (settled) return

        timer = window.setTimeout(() => {
          timer = undefined

          if (settled) return
          if (signal.aborted) {
            settle(() => reject(toAbortError(signal.reason)))
            return
          }

          const chunk = chunks[chunkIndex]
          chunkIndex += 1

          if (chunk === undefined) {
            settle(resolve)
            return
          }

          try {
            onDelta(chunk)
          } catch (error) {
            settle(() => reject(error))
            return
          }

          if (settled) return

          if (chunkIndex >= chunks.length) {
            settle(resolve)
            return
          }

          scheduleNext(nextChunkDelay())
        }, delay)
      }

      signal.addEventListener('abort', handleAbort, { once: true })
      scheduleNext(hasAttachments ? ATTACHMENT_THINKING_DELAY : THINKING_DELAY)
    })
  },
}

/** 未来接入真实 API 时，只需提供同一接口的实现并在模块入口切换。 */
export const chatService: ChatService = mockChatService
