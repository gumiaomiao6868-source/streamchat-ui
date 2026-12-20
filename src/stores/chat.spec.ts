import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import type { Pinia } from 'pinia'
import { useChatStore } from './chat'
import { chatService } from '../services/chatService'
import {
  CHAT_BACKUP_KEY,
  CHAT_STORAGE_KEY,
  saveChatState,
  serializeChatState,
} from '../services/persistenceService'
import { formatFileSize } from '../types/chat'
import type {
  ChatStreamParams,
  Conversation,
  PersistedChatState,
} from '../types/chat'

vi.mock('../services/chatService', () => ({
  chatService: {
    streamChat: vi.fn(),
  },
}))

type ChatStore = ReturnType<typeof useChatStore>

interface ControlledRun {
  params: ChatStreamParams
  resolve: () => void
  reject: (error: unknown) => void
}

const runs: ControlledRun[] = []
const streamChatMock = vi.mocked(chatService.streamChat)

function createControlledStream(params: ChatStreamParams): Promise<void> {
  let resolve!: () => void
  let reject!: (error: unknown) => void
  const promise = new Promise<void>((res, rej) => {
    resolve = res
    reject = rej
  })
  runs.push({ params, resolve, reject })
  return promise
}

function lastRun(): ControlledRun {
  const run = runs[runs.length - 1]
  if (!run) throw new Error('expected the service to be called')
  return run
}

function readStoredState(): PersistedChatState | null {
  const raw = window.localStorage.getItem(CHAT_STORAGE_KEY)
  return raw ? (JSON.parse(raw) as PersistedChatState) : null
}

function seedChatState(
  conversations: Conversation[],
  activeConversationId: string | null,
) {
  expect(
    saveChatState(serializeChatState(conversations, activeConversationId)),
  ).toEqual({ ok: true })
}

function startSend(store: ChatStore, text: string): ControlledRun {
  expect(store.sendMessage(text)).toBe(true)
  return lastRun()
}

async function flushAsync() {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0)
  })
}

function makeFile(name: string, type: string, size: number): File {
  return { name, type, size, lastModified: Date.now() } as File
}

let createObjectURLSpy: MockInstance
let revokeObjectURLSpy: MockInstance
let urlSequence = 0
let activePinia: Pinia | null = null

beforeAll(() => {
  if (typeof URL.createObjectURL !== 'function') {
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: () => 'blob:stub',
    })
  }
  if (typeof URL.revokeObjectURL !== 'function') {
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: () => {},
    })
  }
})

beforeEach(() => {
  if (activePinia) disposePinia(activePinia)
  window.localStorage.clear()
  activePinia = createPinia()
  setActivePinia(activePinia)
  runs.length = 0
  urlSequence = 0
  streamChatMock.mockReset()
  streamChatMock.mockImplementation(createControlledStream)

  createObjectURLSpy = vi
    .spyOn(URL, 'createObjectURL')
    .mockImplementation(() => `blob:mock-${++urlSequence}`)
  revokeObjectURLSpy = vi
    .spyOn(URL, 'revokeObjectURL')
    .mockImplementation(() => {})
})

afterEach(() => {
  if (activePinia) disposePinia(activePinia)
  activePinia = null
  createObjectURLSpy.mockRestore()
  revokeObjectURLSpy.mockRestore()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('Store 核心状态流转', () => {
  it('发送消息后创建 user 消息与 assistant 占位，并完成分片拼接', async () => {
    const store = useChatStore()
    store.createConversation()
    expect(store.sendMessage('你好')).toBe(true)

    const conversation = store.activeConversation
    expect(conversation).not.toBeNull()
    expect(conversation!.messages).toHaveLength(2)

    const userMessage = conversation!.messages[0]!
    const assistantMessage = conversation!.messages[1]!
    expect(userMessage).toMatchObject({
      role: 'user',
      content: '你好',
      status: 'done',
    })
    expect(assistantMessage).toMatchObject({
      role: 'assistant',
      content: '',
      status: 'pending',
      attachments: [],
    })
    expect(store.isStreaming).toBe(true)

    const run = lastRun()
    run.params.onDelta('模拟')
    run.params.onDelta('回复')
    expect(assistantMessage.content).toBe('模拟回复')
    expect(assistantMessage.status).toBe('streaming')

    run.resolve()
    await flushAsync()

    expect(assistantMessage.status).toBe('done')
    expect(store.isStreaming).toBe(false)
    expect(store.streaming).toBeNull()
  })

  it('普通发送会消费 Store 中的草稿文字', () => {
    const store = useChatStore()
    store.draftText = '  由 Store 托管的草稿  '

    expect(store.sendMessage(store.draftText)).toBe(true)

    expect(store.draftText).toBe('')
    expect(store.activeConversation?.messages[0]?.content).toBe(
      '由 Store 托管的草稿',
    )
  })

  it('推荐问题不附带草稿附件，并保留用户未发送的草稿', () => {
    const store = useChatStore()
    store.draftText = '稍后继续输入的内容'
    store.addDraftAttachments([
      makeFile('draft.txt', 'text/plain', 64),
    ])

    expect(
      store.sendMessage('推荐问题', { consumeDraft: false }),
    ).toBe(true)

    const userMessage = store.activeConversation?.messages[0]
    expect(userMessage?.content).toBe('推荐问题')
    expect(userMessage?.attachments).toEqual([])
    expect(store.draftText).toBe('稍后继续输入的内容')
    expect(store.draftAttachments.map((attachment) => attachment.name)).toEqual([
      'draft.txt',
    ])

    store.stopGeneration()
  })

  it('最近对话按 updatedAt 倒序排列，不依赖持久化数组顺序', () => {
    seedChatState(
      [
        {
          id: 'conv-older',
          title: '较早会话',
          createdAt: 1_000,
          updatedAt: 1_000,
          messages: [],
        },
        {
          id: 'conv-newer',
          title: '较新会话',
          createdAt: 2_000,
          updatedAt: 2_000,
          messages: [],
        },
      ],
      'conv-older',
    )

    const store = useChatStore()

    expect(store.conversations.map((conversation) => conversation.id)).toEqual([
      'conv-older',
      'conv-newer',
    ])
    expect(
      store.sortedConversations.map((conversation) => conversation.id),
    ).toEqual(['conv-newer', 'conv-older'])
  })

  it('新建入口复用已有空会话，避免产生多个空白项', () => {
    const store = useChatStore()

    const firstId = store.openNewConversation()
    const secondId = store.openNewConversation()

    expect(secondId).toBe(firstId)
    expect(store.conversations).toHaveLength(1)
  })

  it('请求历史包含当前 user、排除占位消息，并保持快照结构', async () => {
    const store = useChatStore()
    store.createConversation()

    startSend(store, '第一个问题')
    const firstRun = lastRun()
    expect(firstRun.params.messages).toHaveLength(1)
    expect(firstRun.params.messages[0]).toMatchObject({
      role: 'user',
      content: '第一个问题',
    })
    expect(firstRun.params.messages.some((message) => message.role === 'assistant')).toBe(
      false,
    )

    firstRun.params.onDelta('回答')
    firstRun.resolve()
    await flushAsync()

    startSend(store, '第二个问题')
    const secondRun = lastRun()
    expect(secondRun.params.messages.map((message) => message.role)).toEqual([
      'user',
      'assistant',
      'user',
    ])
    expect(secondRun.params.messages.at(-1)).toMatchObject({
      role: 'user',
      content: '第二个问题',
    })
    expect(
      secondRun.params.messages.some(
        (message) => message.role === 'assistant' && message.content.trim() === '',
      ),
    ).toBe(false)
    expect(Object.keys(secondRun.params.messages[0]!).sort()).toEqual([
      'attachments',
      'content',
      'role',
    ])
  })

  it('停止生成会同步标记 stopped、保留内容并 abort，迟到分片被忽略', async () => {
    const store = useChatStore()
    store.createConversation()
    const run = startSend(store, '测试停止')
    run.params.onDelta('部分内容')

    store.stopGeneration()

    const assistant = store.activeConversation!.messages[1]!
    expect(store.isStreaming).toBe(false)
    expect(store.streaming).toBeNull()
    expect(assistant.status).toBe('stopped')
    expect(assistant.content).toBe('部分内容')
    expect(run.params.signal.aborted).toBe(true)

    run.params.onDelta('迟到内容')
    expect(assistant.content).toBe('部分内容')

    run.reject(new DOMException('Aborted', 'AbortError'))
    await flushAsync()
    expect(assistant.status).toBe('stopped')
    expect(assistant.content).toBe('部分内容')
  })

  it('生成中切换会话不会停止后台生成，输出继续写入原会话', async () => {
    const store = useChatStore()
    const firstId = store.createConversation()
    const secondId = store.createConversation()
    store.selectConversation(firstId)
    const run = startSend(store, '会话 A')
    run.params.onDelta('A 的部分内容')

    store.selectConversation(secondId)

    expect(store.activeConversationId).toBe(secondId)
    expect(store.isStreaming).toBe(false)
    expect(store.backgroundStreamCount).toBe(1)
    expect(store.streaming).toBeNull()
    expect(store.streamingByConversation[firstId]?.conversationId).toBe(firstId)

    const firstConversation = store.conversations.find(
      (conversation) => conversation.id === firstId,
    )!
    const assistant = firstConversation.messages[1]!
    expect(assistant.status).toBe('streaming')
    expect(assistant.content).toBe('A 的部分内容')
    expect(run.params.signal.aborted).toBe(false)

    // 切走期间新分片仍写入原会话，不污染当前会话
    run.params.onDelta('继续输出')
    expect(assistant.content).toBe('A 的部分内容继续输出')
    expect(store.activeConversation!.messages).toHaveLength(0)

    store.selectConversation(firstId)
    expect(store.activeConversationId).toBe(firstId)
    expect(store.isStreaming).toBe(true)
    expect(store.backgroundStreamCount).toBe(0)
    expect(store.activeConversation!.messages[1]!.content).toBe(
      'A 的部分内容继续输出',
    )

    run.resolve()
    await flushAsync()
    expect(assistant.status).toBe('done')
    expect(store.isStreaming).toBe(false)
    expect(
      store.conversations.find((conversation) => conversation.id === secondId)
        ?.messages,
    ).toHaveLength(0)
  })

  it('首字前切换会话再切回，消息保持 pending 并继续生成', async () => {
    const store = useChatStore()
    const firstId = store.createConversation()
    const secondId = store.createConversation()
    store.selectConversation(firstId)
    const run = startSend(store, '首字之前切换')
    const firstConversation = store.conversations.find(
      (conversation) => conversation.id === firstId,
    )!
    const assistant = firstConversation.messages[1]!

    expect(assistant.status).toBe('pending')
    store.selectConversation(secondId)
    expect(store.isStreaming).toBe(false)
    expect(store.backgroundStreamCount).toBe(1)
    expect(assistant.status).toBe('pending')
    expect(run.params.signal.aborted).toBe(false)

    store.selectConversation(firstId)
    expect(store.activeConversationId).toBe(firstId)
    expect(store.isStreaming).toBe(true)
    expect(store.activeConversation!.messages[1]!.status).toBe('pending')

    run.params.onDelta('首字')
    expect(assistant.status).toBe('streaming')
    expect(assistant.content).toBe('首字')

    run.resolve()
    await flushAsync()
    expect(assistant.status).toBe('done')
    expect(store.isStreaming).toBe(false)
  })

  it('生成中新建会话不中断旧任务，且新会话可立即独立发送', async () => {
    const store = useChatStore()
    const firstId = store.createConversation()
    const firstRun = startSend(store, '旧会话')
    firstRun.params.onDelta('旧内容')

    const newId = store.createConversation()

    expect(store.activeConversationId).toBe(newId)
    expect(store.isStreaming).toBe(false)
    expect(store.backgroundStreamCount).toBe(1)
    expect(firstRun.params.signal.aborted).toBe(false)
    const firstConversation = store.conversations.find(
      (conversation) => conversation.id === firstId,
    )!
    expect(firstConversation.messages[1]!.status).toBe('streaming')

    expect(store.sendMessage('新会话问题')).toBe(true)
    const secondRun = lastRun()
    secondRun.params.onDelta('新会话回答')

    expect(store.isStreaming).toBe(true)
    expect(store.backgroundStreamCount).toBe(1)
    expect(store.streamingConversationIds).toHaveLength(2)
    expect(store.streamingConversationIds).toEqual(
      expect.arrayContaining([firstId, newId]),
    )
    expect(firstConversation.messages[1]!.content).toBe('旧内容')
    expect(store.activeConversation!.messages[1]!.content).toBe('新会话回答')

    firstRun.resolve()
    await flushAsync()
    expect(firstConversation.messages[1]!.status).toBe('done')
    expect(store.backgroundStreamCount).toBe(0)
    expect(store.isStreaming).toBe(true)

    secondRun.resolve()
    await flushAsync()
    expect(store.isStreaming).toBe(false)
  })

  it('停止当前会话只中止当前任务，其他后台流继续输出', async () => {
    const store = useChatStore()
    const firstId = store.createConversation()
    const secondId = store.createConversation()
    store.selectConversation(firstId)
    const firstRun = startSend(store, '会话一')
    firstRun.params.onDelta('一')

    store.selectConversation(secondId)
    const secondRun = startSend(store, '会话二')
    secondRun.params.onDelta('二')

    store.stopGeneration()

    expect(store.isStreaming).toBe(false)
    expect(store.backgroundStreamCount).toBe(1)
    expect(secondRun.params.signal.aborted).toBe(true)
    expect(firstRun.params.signal.aborted).toBe(false)
    expect(store.streamingConversationIds).toEqual([firstId])
    expect(store.activeConversation!.messages[1]!.status).toBe('stopped')

    firstRun.params.onDelta('继续')
    expect(
      store.conversations.find((conversation) => conversation.id === firstId)!
        .messages[1]!.content,
    ).toBe('一继续')

    firstRun.resolve()
    await flushAsync()
    expect(
      store.conversations.find((conversation) => conversation.id === firstId)!
        .messages[1]!.status,
    ).toBe('done')
    expect(store.streamingConversationIds).toEqual([])
  })

  it('后台生成期间仍可在已完成的另一会话重新生成', async () => {
    const store = useChatStore()
    const firstId = store.createConversation()
    const firstRun = startSend(store, '需要完成的回答')
    firstRun.params.onDelta('第一轮回答')
    firstRun.resolve()
    await flushAsync()

    const secondId = store.createConversation()
    const secondRun = startSend(store, '后台问题')
    secondRun.params.onDelta('后台回答')

    store.selectConversation(firstId)

    expect(store.isStreaming).toBe(false)
    expect(store.backgroundStreamCount).toBe(1)
    expect(store.canRegenerate).toBe(true)
    expect(store.regenerateLast()).toBe(true)

    const regenerateRun = lastRun()
    expect(regenerateRun.params.signal.aborted).toBe(false)
    expect(store.isStreaming).toBe(true)
    expect(store.backgroundStreamCount).toBe(1)
    expect(store.streamingConversationIds).toEqual(
      expect.arrayContaining([firstId, secondId]),
    )

    store.stopAllGenerations()
    expect(regenerateRun.params.signal.aborted).toBe(true)
    expect(secondRun.params.signal.aborted).toBe(true)
    expect(store.streamingConversationIds).toEqual([])
    expect(store.streamingByConversation).toEqual({})
  })

  it('删除当前会话会停止生成并切换到剩余会话', async () => {
    const store = useChatStore()
    const firstId = store.createConversation()
    const secondId = store.createConversation()
    store.selectConversation(firstId)
    const run = startSend(store, '删除当前')
    run.params.onDelta('部分')

    store.deleteConversation(firstId)

    expect(store.conversations.map((conversation) => conversation.id)).toEqual([
      secondId,
    ])
    expect(store.activeConversationId).toBe(secondId)
    expect(store.isStreaming).toBe(false)
    expect(run.params.signal.aborted).toBe(true)

    run.reject(new DOMException('Aborted', 'AbortError'))
    await flushAsync()
    expect(store.isStreaming).toBe(false)
  })

  it('删除非活动会话不会中止当前流', () => {
    const store = useChatStore()
    const firstId = store.createConversation()
    const secondId = store.createConversation()
    store.selectConversation(firstId)
    const run = startSend(store, '保持流式')

    store.deleteConversation(secondId)

    expect(store.isStreaming).toBe(true)
    expect(run.params.signal.aborted).toBe(false)
    expect(store.conversations.map((conversation) => conversation.id)).toEqual([
      firstId,
    ])
  })

  it('删除当前会话但生成发生在其他会话时，不会中断后台生成', async () => {
    const store = useChatStore()
    const firstId = store.createConversation()
    const secondId = store.createConversation()
    store.selectConversation(firstId)
    const run = startSend(store, '后台生成')
    run.params.onDelta('后台内容')

    // 切到 B，A 继续在后台生成；此时删除当前会话 B
    store.selectConversation(secondId)
    store.deleteConversation(secondId)

    expect(store.activeConversationId).toBe(firstId)
    expect(store.isStreaming).toBe(true)
    expect(run.params.signal.aborted).toBe(false)
    const assistant = store.activeConversation!.messages[1]!
    expect(assistant.status).toBe('streaming')
    expect(assistant.content).toBe('后台内容')

    run.resolve()
    await flushAsync()
    expect(assistant.status).toBe('done')
    expect(store.isStreaming).toBe(false)
  })

  it('两个并发任务只写入各自会话，不会跨会话污染', () => {
    const store = useChatStore()
    const firstId = store.createConversation()
    const firstRun = startSend(store, '会话一')
    firstRun.params.onDelta('旧')

    const secondId = store.createConversation()
    const secondRun = startSend(store, '会话二')
    secondRun.params.onDelta('新')

    firstRun.params.onDelta('继续')

    const firstConversation = store.conversations.find(
      (conversation) => conversation.id === firstId,
    )!
    const secondConversation = store.conversations.find(
      (conversation) => conversation.id === secondId,
    )!
    expect(firstConversation.messages[1]!.content).toBe('旧继续')
    expect(secondConversation.messages[1]!.content).toBe('新')
  })

  it('生成期间再次发送会被拒绝', () => {
    const store = useChatStore()
    store.createConversation()
    startSend(store, '第一')
    const callsBefore = runs.length

    expect(store.sendMessage('第二')).toBe(false)
    expect(runs.length).toBe(callsBefore)
    expect(store.activeConversation!.messages).toHaveLength(2)
  })

  it('重新生成只删除最后一条 assistant 并复用原 user 消息', async () => {
    const store = useChatStore()
    store.createConversation()
    const firstRun = startSend(store, '需要重写的问题')
    firstRun.params.onDelta('旧回复')
    firstRun.resolve()
    await flushAsync()

    const conversation = store.activeConversation!
    const title = conversation.title
    expect(store.regenerateLast()).toBe(true)

    expect(conversation.messages).toHaveLength(2)
    expect(
      conversation.messages.filter((message) => message.role === 'user'),
    ).toHaveLength(1)
    expect(conversation.messages[0]!.content).toBe('需要重写的问题')
    expect(conversation.messages[1]!.status).toBe('pending')
    expect(conversation.title).toBe(title)

    const regenerateRun = lastRun()
    expect(regenerateRun.params.messages.map((message) => message.role)).toEqual([
      'user',
    ])
    expect(regenerateRun.params.messages[0]!.content).toBe('需要重写的问题')
    expect(
      regenerateRun.params.messages.some(
        (message) => message.role === 'assistant' && message.content.trim() === '',
      ),
    ).toBe(false)
  })

  it('生成中不允许重新生成，且不会删除旧回复', () => {
    const store = useChatStore()
    store.createConversation()
    startSend(store, '先回答')
    const conversation = store.activeConversation!
    const before = conversation.messages.length

    expect(store.regenerateLast()).toBe(false)
    expect(conversation.messages).toHaveLength(before)
  })

  it('canRegenerate 仅在完成回复后为 true，流式期间为 false', async () => {
    const store = useChatStore()
    store.createConversation()
    expect(store.canRegenerate).toBe(false)

    const run = startSend(store, '可重新生成')
    expect(store.canRegenerate).toBe(false)

    run.params.onDelta('回答')
    run.resolve()
    await flushAsync()

    expect(store.canRegenerate).toBe(true)
    expect(store.regenerateLast()).toBe(true)
  })

  it('canRegenerate 对空会话、user 结尾和缺少 user 的会话为 false', () => {
    seedChatState(
      [
        {
          id: 'conv-user-last',
          title: '最后是 user',
          createdAt: 1_000,
          updatedAt: 1_000,
          messages: [
            {
              id: 'user-only',
              role: 'user',
              content: '只有提问',
              status: 'done',
              createdAt: 1_000,
              attachments: [],
            },
          ],
        },
        {
          id: 'conv-assistant-only',
          title: '缺少 user',
          createdAt: 2_000,
          updatedAt: 2_000,
          messages: [
            {
              id: 'assistant-only',
              role: 'assistant',
              content: '没有前置提问',
              status: 'done',
              createdAt: 2_000,
              attachments: [],
            },
          ],
        },
      ],
      'conv-user-last',
    )

    const store = useChatStore()
    expect(store.canRegenerate).toBe(false)

    store.selectConversation('conv-assistant-only')
    expect(store.canRegenerate).toBe(false)

    store.createConversation()
    expect(store.canRegenerate).toBe(false)
  })

  it('旧任务的 finally 不会清理新任务的状态与 controller', async () => {
    const store = useChatStore()
    store.createConversation()
    startSend(store, '旧任务')
    const oldRun = lastRun()
    oldRun.params.onDelta('旧')

    const newConversationId = store.createConversation()
    startSend(store, '新任务')
    const newRun = lastRun()
    newRun.params.onDelta('新')

    oldRun.resolve()
    await flushAsync()

    expect(store.isStreaming).toBe(true)
    expect(store.streaming).not.toBeNull()
    expect(store.streamingConversationIds).toEqual([newConversationId])
    expect(newRun.params.signal.aborted).toBe(false)

    const newConversation = store.conversations.find(
      (conversation) => conversation.id === newConversationId,
    )!
    expect(newConversation.messages[1]!.content).toBe('新')

    store.stopGeneration()
    expect(newRun.params.signal.aborted).toBe(true)
    expect(newConversation.messages[1]!.status).toBe('stopped')
  })

  it('非取消错误会标记 error 并保留已输出内容', async () => {
    const store = useChatStore()
    store.createConversation()
    const run = startSend(store, '触发错误')
    run.params.onDelta('部分')
    run.reject(new Error('mock failure'))
    await flushAsync()

    const assistant = store.activeConversation!.messages[1]!
    expect(assistant.status).toBe('error')
    expect(assistant.errorMessage).toBe('mock failure')
    expect(assistant.content).toBe('部分')
    expect(store.isStreaming).toBe(false)
  })

  it('runId 有效时收到 AbortError 会作为兜底标记 stopped', async () => {
    const store = useChatStore()
    store.createConversation()
    const run = startSend(store, '取消兜底')
    run.params.onDelta('部分')
    run.reject(new DOMException('Aborted', 'AbortError'))
    await flushAsync()

    const assistant = store.activeConversation!.messages[1]!
    expect(assistant.status).toBe('stopped')
    expect(assistant.content).toBe('部分')
    expect(store.isStreaming).toBe(false)
  })
})

describe('附件状态与生命周期', () => {
  it('添加合法图片会创建 ready 状态与 Object URL', () => {
    const store = useChatStore()
    const rejections = store.addDraftAttachments([
      makeFile('cat.png', 'image/png', 2048),
    ])

    expect(rejections).toEqual([])
    expect(store.draftAttachments).toHaveLength(1)
    const attachment = store.draftAttachments[0]!
    expect(attachment).toMatchObject({
      name: 'cat.png',
      type: 'image',
      mimeType: 'image/png',
      size: 2048,
      status: 'ready',
    })
    expect(attachment.url).toBe('blob:mock-1')
    expect(createObjectURLSpy).toHaveBeenCalledTimes(1)
  })

  it('添加合法普通文件不会创建 Object URL', () => {
    const store = useChatStore()
    const rejections = store.addDraftAttachments([
      makeFile('report.pdf', 'application/pdf', 4096),
    ])

    expect(rejections).toEqual([])
    const attachment = store.draftAttachments[0]!
    expect(attachment).toMatchObject({
      name: 'report.pdf',
      type: 'file',
      status: 'ready',
    })
    expect(attachment.url).toBeUndefined()
    expect(createObjectURLSpy).not.toHaveBeenCalled()
  })

  it('拒绝不支持的文件类型', () => {
    const store = useChatStore()
    const rejections = store.addDraftAttachments([
      makeFile('setup.exe', 'application/x-msdownload', 1024),
    ])

    expect(store.draftAttachments).toHaveLength(0)
    expect(rejections).toHaveLength(1)
    expect(rejections[0]).toMatchObject({ fileName: 'setup.exe' })
    expect(rejections[0]!.reason).toContain('不支持')
  })

  it('拒绝 SVG 图片', () => {
    const store = useChatStore()
    const rejections = store.addDraftAttachments([
      makeFile('icon.svg', 'image/svg+xml', 1024),
    ])

    expect(store.draftAttachments).toHaveLength(0)
    expect(rejections[0]!.reason).toContain('图片格式')
    expect(createObjectURLSpy).not.toHaveBeenCalled()
  })

  it('拒绝超过 5 MB 的图片', () => {
    const store = useChatStore()
    const rejections = store.addDraftAttachments([
      makeFile('huge.png', 'image/png', 5 * 1024 * 1024 + 1),
    ])

    expect(store.draftAttachments).toHaveLength(0)
    expect(rejections[0]!.reason).toContain('5 MB')
  })

  it('拒绝超过 10 MB 的普通文件', () => {
    const store = useChatStore()
    const rejections = store.addDraftAttachments([
      makeFile('huge.pdf', 'application/pdf', 10 * 1024 * 1024 + 1),
    ])

    expect(store.draftAttachments).toHaveLength(0)
    expect(rejections[0]!.reason).toContain('10 MB')
  })

  it('拒绝空文件', () => {
    const store = useChatStore()
    const rejections = store.addDraftAttachments([
      makeFile('empty.txt', 'text/plain', 0),
    ])

    expect(store.draftAttachments).toHaveLength(0)
    expect(rejections[0]!.reason).toContain('空文件')
  })

  it('拒绝扩展名与 MIME 不匹配的图片', () => {
    const store = useChatStore()
    const rejections = store.addDraftAttachments([
      makeFile('fake.png', 'application/pdf', 1024),
    ])

    expect(store.draftAttachments).toHaveLength(0)
    expect(rejections[0]!.reason).toContain('MIME')
  })

  it('接受 MIME 为空、带参数或 application/octet-stream 的合法附件', () => {
    const store = useChatStore()
    const rejections = store.addDraftAttachments([
      makeFile('notes.md', '', 128),
      makeFile('readme.txt', 'text/plain; charset=utf-8', 64),
      makeFile('photo.png', 'application/octet-stream', 2048),
    ])

    expect(rejections).toEqual([])
    expect(store.draftAttachments.map((attachment) => attachment.name)).toEqual([
      'notes.md',
      'readme.txt',
      'photo.png',
    ])
    expect(store.draftAttachments[2]!.url).toBe('blob:mock-1')
    expect(createObjectURLSpy).toHaveBeenCalledTimes(1)
  })

  it('接受常见合法 MIME 别名', () => {
    const store = useChatStore()
    const rejections = store.addDraftAttachments([
      makeFile('data.csv', 'application/csv', 256),
      makeFile('photo.jpg', 'image/jpg', 4096),
      makeFile('report.pdf', 'application/x-pdf', 512),
    ])

    expect(rejections).toEqual([])
    expect(store.draftAttachments).toHaveLength(3)
    expect(store.draftAttachments[1]!.type).toBe('image')
    expect(store.draftAttachments[1]!.url).toBe('blob:mock-1')
  })

  it('拒绝 MIME 明显不匹配的普通文件', () => {
    const store = useChatStore()
    const rejections = store.addDraftAttachments([
      makeFile('report.pdf', 'text/html', 512),
    ])

    expect(store.draftAttachments).toHaveLength(0)
    expect(rejections).toHaveLength(1)
    expect(rejections[0]!.reason).toContain('不匹配')
  })

  it('限制单条消息最多 5 个附件', () => {
    const store = useChatStore()
    const files = Array.from({ length: 5 }, (_, index) =>
      makeFile(`file-${index}.txt`, 'text/plain', 10),
    )
    store.addDraftAttachments(files)
    expect(store.draftAttachments).toHaveLength(5)

    const rejections = store.addDraftAttachments([
      makeFile('sixth.txt', 'text/plain', 10),
    ])
    expect(rejections[0]!.reason).toContain('最多 5 个')
    expect(store.draftAttachments).toHaveLength(5)
  })

  it('移除草稿图片时 revoke URL', () => {
    const store = useChatStore()
    store.addDraftAttachments([makeFile('cat.png', 'image/png', 1024)])
    const attachment = store.draftAttachments[0]!

    store.removeDraftAttachment(attachment.id)

    expect(store.draftAttachments).toHaveLength(0)
    expect(revokeObjectURLSpy).toHaveBeenCalledWith(attachment.url)
  })

  it('移除普通文件时不调用 revoke', () => {
    const store = useChatStore()
    store.addDraftAttachments([makeFile('note.txt', 'text/plain', 1024)])
    const attachment = store.draftAttachments[0]!

    store.removeDraftAttachment(attachment.id)

    expect(store.draftAttachments).toHaveLength(0)
    expect(revokeObjectURLSpy).not.toHaveBeenCalled()
  })

  it('发送附件后不会立即 revoke，消息继续持有 URL', () => {
    const store = useChatStore()
    store.addDraftAttachments([makeFile('cat.png', 'image/png', 1024)])
    const attachment = store.draftAttachments[0]!

    expect(store.sendMessage('带图片')).toBe(true)

    expect(store.draftAttachments).toHaveLength(0)
    expect(revokeObjectURLSpy).not.toHaveBeenCalled()
    const userMessage = store.activeConversation!.messages[0]!
    expect(userMessage.attachments).toHaveLength(1)
    expect(userMessage.attachments[0]!.url).toBe(attachment.url)
  })

  it('切换会话会恢复各自草稿与附件预览，删除会话时只释放对应草稿', () => {
    const store = useChatStore()
    const firstId = store.createConversation()
    store.draftText = '第一会话草稿'
    store.addDraftAttachments([makeFile('a.png', 'image/png', 1024)])
    const firstUrl = store.draftAttachments[0]!.url

    const secondId = store.createConversation()
    expect(store.activeConversationId).toBe(secondId)
    expect(store.draftText).toBe('')
    expect(store.draftAttachments).toHaveLength(0)
    expect(revokeObjectURLSpy).not.toHaveBeenCalled()

    store.draftText = '第二会话草稿'
    store.addDraftAttachments([makeFile('b.png', 'image/png', 1024)])
    const secondUrl = store.draftAttachments[0]!.url
    store.selectConversation(firstId)

    expect(store.draftText).toBe('第一会话草稿')
    expect(store.draftAttachments[0]?.url).toBe(firstUrl)
    expect(revokeObjectURLSpy).not.toHaveBeenCalled()

    store.selectConversation(secondId)
    expect(store.draftText).toBe('第二会话草稿')
    expect(store.draftAttachments[0]?.url).toBe(secondUrl)

    store.deleteConversation(firstId)
    expect(revokeObjectURLSpy).toHaveBeenCalledWith(firstUrl)
    expect(revokeObjectURLSpy).not.toHaveBeenCalledWith(secondUrl)
    expect(store.draftText).toBe('第二会话草稿')
    expect(secondId).not.toBe(firstId)
  })

  it('新建会话保持新草稿为空，不覆盖旧会话草稿', () => {
    const store = useChatStore()
    const firstId = store.createConversation()
    store.draftText = '旧会话尚未发送的内容'

    const secondId = store.createConversation()

    expect(store.draftText).toBe('')
    expect(store.draftAttachments).toHaveLength(0)
    store.selectConversation(firstId)
    expect(store.draftText).toBe('旧会话尚未发送的内容')
    expect(secondId).not.toBe(firstId)
  })

  it('删除会话时释放该会话消息中的图片 URL', async () => {
    const store = useChatStore()
    store.addDraftAttachments([makeFile('cat.png', 'image/png', 1024)])
    const url = store.draftAttachments[0]!.url
    store.sendMessage('图片消息')

    lastRun().resolve()
    await flushAsync()
    expect(revokeObjectURLSpy).not.toHaveBeenCalled()

    store.deleteConversation(store.activeConversationId!)

    expect(revokeObjectURLSpy).toHaveBeenCalledWith(url)
    expect(store.conversations).toHaveLength(0)
    expect(store.activeConversationId).toBeNull()
  })

  it('清空草稿会 revoke 图片 URL，且不会重复 revoke', () => {
    const store = useChatStore()
    store.addDraftAttachments([makeFile('cat.png', 'image/png', 1024)])
    const url = store.draftAttachments[0]!.url

    store.clearDraftAttachments()
    store.clearDraftAttachments()

    expect(revokeObjectURLSpy).toHaveBeenCalledTimes(1)
    expect(revokeObjectURLSpy).toHaveBeenCalledWith(url)
  })

  it('清空全部会话草稿会释放所有尚未发送的图片 URL', () => {
    const store = useChatStore()
    store.createConversation()
    store.addDraftAttachments([makeFile('first.png', 'image/png', 1024)])
    const firstUrl = store.draftAttachments[0]!.url

    store.createConversation()
    store.addDraftAttachments([makeFile('second.png', 'image/png', 1024)])
    const secondUrl = store.draftAttachments[0]!.url

    store.clearAllDrafts()

    expect(revokeObjectURLSpy).toHaveBeenCalledWith(firstUrl)
    expect(revokeObjectURLSpy).toHaveBeenCalledWith(secondUrl)
    expect(store.draftAttachments).toHaveLength(0)
  })

  it('切换会话不会释放已发送消息仍在使用的图片 URL', async () => {
    const store = useChatStore()
    const firstId = store.createConversation()
    store.addDraftAttachments([makeFile('cat.png', 'image/png', 1024)])
    const url = store.draftAttachments[0]!.url
    store.sendMessage('图片消息')

    lastRun().resolve()
    await flushAsync()

    const secondId = store.createConversation()
    store.selectConversation(firstId)
    store.selectConversation(secondId)

    expect(revokeObjectURLSpy).not.toHaveBeenCalled()
    expect(url).toBeDefined()
  })

  it('仅附件发送会保留空 content 的 user 消息并构建请求历史', () => {
    const store = useChatStore()
    store.addDraftAttachments([makeFile('cat.png', 'image/png', 1024)])

    expect(store.sendMessage('')).toBe(true)

    const conversation = store.activeConversation!
    const userMessage = conversation.messages[0]!
    expect(userMessage.content).toBe('')
    expect(userMessage.attachments).toHaveLength(1)
    expect(conversation.title).toBe('cat.png')
    expect(store.draftAttachments).toHaveLength(0)

    const history = lastRun().params.messages
    const lastUser = history[history.length - 1]!
    expect(lastUser.role).toBe('user')
    expect(lastUser.content).toBe('')
    expect(lastUser.attachments).toHaveLength(1)
  })

  it('formatFileSize 处理边界与无效值', () => {
    expect(formatFileSize(0)).toBe('0 B')
    expect(formatFileSize(512)).toBe('512 B')
    expect(formatFileSize(1024)).toBe('1 KB')
    expect(formatFileSize(1536)).toBe('1.5 KB')
    expect(formatFileSize(1024 * 1024)).toBe('1 MB')
    expect(formatFileSize(-1)).toBe('—')
    expect(formatFileSize(Number.NaN)).toBe('—')
    expect(formatFileSize(Number.POSITIVE_INFINITY)).toBe('—')
  })
})

describe('聊天记录持久化与恢复', () => {
  it('初始化时恢复会话、当前会话和附件元数据', () => {
    const conversation: Conversation = {
      id: 'conv-restored',
      title: '恢复的会话',
      createdAt: 1_000,
      updatedAt: 2_000,
      messages: [
        {
          id: 'msg-restored',
          role: 'user',
          content: '刷新前的内容',
          status: 'done',
          createdAt: 1_000,
          attachments: [
            {
              id: 'att-restored',
              name: 'photo.png',
              type: 'image',
              mimeType: 'image/png',
              size: 2_048,
              url: 'blob:temporary',
              status: 'ready',
            },
          ],
        },
      ],
    }
    const other: Conversation = {
      id: 'conv-other',
      title: '另一个会话',
      createdAt: 2_000,
      updatedAt: 3_000,
      messages: [],
    }

    seedChatState([conversation, other], 'conv-other')

    const store = useChatStore()

    expect(store.conversations.map((item) => item.id)).toEqual([
      'conv-restored',
      'conv-other',
    ])
    expect(store.activeConversationId).toBe('conv-other')
    expect(store.activeConversation?.title).toBe('另一个会话')

    const restoredAttachment = store.conversations[0]?.messages[0]?.attachments[0]
    expect(restoredAttachment).toMatchObject({
      id: 'att-restored',
      name: 'photo.png',
      type: 'image',
      mimeType: 'image/png',
      size: 2_048,
      status: 'ready',
    })
    expect(restoredAttachment?.url).toBeUndefined()
  })

  it('无效 activeConversationId 会回退到有效会话', () => {
    const conversation: Conversation = {
      id: 'conv-valid',
      title: '有效会话',
      createdAt: 1_000,
      updatedAt: 1_000,
      messages: [],
    }

    seedChatState([conversation], 'conv-missing')

    const store = useChatStore()

    expect(store.activeConversationId).toBe('conv-valid')
    expect(store.activeConversation?.title).toBe('有效会话')
  })

  it('pending / streaming 恢复为 stopped，并保留部分生成内容', () => {
    const conversation: Conversation = {
      id: 'conv-status',
      title: '状态恢复',
      createdAt: 1_000,
      updatedAt: 2_000,
      messages: [
        {
          id: 'msg-user',
          role: 'user',
          content: '问题',
          status: 'done',
          createdAt: 1_000,
          attachments: [],
        },
        {
          id: 'msg-pending',
          role: 'assistant',
          content: '等待首字时保存的内容',
          status: 'pending',
          createdAt: 1_001,
          attachments: [],
        },
        {
          id: 'msg-streaming',
          role: 'assistant',
          content: '流式输出中的部分内容',
          status: 'streaming',
          createdAt: 1_002,
          attachments: [],
        },
        {
          id: 'msg-done',
          role: 'assistant',
          content: '已经完成',
          status: 'done',
          createdAt: 1_003,
          attachments: [],
        },
        {
          id: 'msg-error',
          role: 'assistant',
          content: '失败前的内容',
          status: 'error',
          createdAt: 1_004,
          attachments: [],
          errorMessage: '模拟错误',
        },
      ],
    }

    seedChatState([conversation], 'conv-status')

    const store = useChatStore()
    const messages = store.activeConversation?.messages ?? []

    expect(store.isStreaming).toBe(false)
    expect(runs).toHaveLength(0)
    expect(messages.map((message) => message.status)).toEqual([
      'done',
      'stopped',
      'stopped',
      'done',
      'error',
    ])
    expect(messages[1]?.content).toBe('等待首字时保存的内容')
    expect(messages[2]?.content).toBe('流式输出中的部分内容')
    expect(messages[4]?.errorMessage).toBe('模拟错误')
  })

  it('新建会话后立即保存', () => {
    const store = useChatStore()

    const id = store.createConversation()
    const stored = readStoredState()

    expect(store.persistenceStatus).toBe('saved')
    expect(stored?.conversations).toHaveLength(1)
    expect(stored?.conversations[0]?.id).toBe(id)
    expect(stored?.activeConversationId).toBe(id)
  })

  it('删除会话后保存，刷新后不会重新出现', () => {
    const first: Conversation = {
      id: 'conv-delete-first',
      title: '待删除',
      createdAt: 1_000,
      updatedAt: 1_000,
      messages: [],
    }
    const second: Conversation = {
      id: 'conv-delete-second',
      title: '保留',
      createdAt: 2_000,
      updatedAt: 2_000,
      messages: [],
    }

    seedChatState([first, second], first.id)

    const store = useChatStore()
    store.deleteConversation(first.id)

    const stored = readStoredState()
    expect(stored?.conversations.map((conversation) => conversation.id)).toEqual([
      second.id,
    ])
    expect(stored?.activeConversationId).toBe(second.id)
    expect(store.persistenceStatus).toBe('saved')
  })

  it('发送消息后保存 user 消息与 pending assistant 占位', () => {
    const store = useChatStore()
    startSend(store, '持久化这条消息')

    const stored = readStoredState()
    const conversation = stored?.conversations[0]

    expect(store.persistenceStatus).toBe('saved')
    expect(conversation?.messages).toHaveLength(2)
    expect(conversation?.messages[0]).toMatchObject({
      role: 'user',
      content: '持久化这条消息',
      status: 'done',
    })
    expect(conversation?.messages[1]).toMatchObject({
      role: 'assistant',
      content: '',
      status: 'pending',
    })
  })

  it('流式结束后立即保存最终 done 内容', async () => {
    const store = useChatStore()
    const run = startSend(store, '等待最终保存')
    run.params.onDelta('最终回答')
    run.resolve()
    await flushAsync()

    const stored = readStoredState()
    const assistant = stored?.conversations[0]?.messages[1]

    expect(assistant).toMatchObject({
      role: 'assistant',
      content: '最终回答',
      status: 'done',
    })
    expect(store.persistenceStatus).toBe('saved')
  })

  it('流式增量只标记脏状态，单定时器合并保存且显式刷新幂等', async () => {
    vi.useFakeTimers()
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem')

    const store = useChatStore()
    const run = startSend(store, '节流测试')
    expect(setItemSpy).toHaveBeenCalledTimes(1)

    run.params.onDelta('a')
    run.params.onDelta('b')
    run.params.onDelta('c')
    expect(setItemSpy).toHaveBeenCalledTimes(1)
    expect(store.persistenceStatus).toBe('saving')
    expect(vi.getTimerCount()).toBe(1)

    await vi.advanceTimersByTimeAsync(700)
    expect(setItemSpy).toHaveBeenCalledTimes(2)
    expect(store.persistenceStatus).toBe('saved')
    expect(vi.getTimerCount()).toBe(0)

    run.params.onDelta('d')
    expect(setItemSpy).toHaveBeenCalledTimes(2)
    expect(store.persistenceStatus).toBe('saving')
    expect(vi.getTimerCount()).toBe(1)

    store.flushPersistence()
    expect(setItemSpy).toHaveBeenCalledTimes(3)
    expect(vi.getTimerCount()).toBe(0)
    store.flushPersistence()
    expect(setItemSpy).toHaveBeenCalledTimes(3)

    run.params.onDelta('e')
    run.resolve()
    await vi.advanceTimersByTimeAsync(0)
    expect(setItemSpy).toHaveBeenCalledTimes(4)
  })

  it('写入失败时聊天仍可用并反馈持久化错误', () => {
    const store = useChatStore()
    const setItemSpy = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new DOMException('quota exceeded', 'QuotaExceededError')
      })

    store.createConversation()

    expect(store.conversations).toHaveLength(1)
    expect(store.persistenceStatus).toBe('error')
    expect(store.persistenceError).toContain('保存聊天记录失败')

    setItemSpy.mockRestore()
  })

  it('损坏的 localStorage 不会导致 Store 崩溃或自动覆盖', () => {
    const raw = '{"version":'
    window.localStorage.setItem(CHAT_STORAGE_KEY, raw)

    const store = useChatStore()

    expect(store.conversations).toHaveLength(0)
    expect(store.activeConversationId).toBeNull()
    expect(store.persistenceStatus).toBe('error')
    expect(store.persistenceLoadStatus).toBe('corrupted')
    expect(store.persistenceProtected).toBe(true)
    expect(store.persistenceError).toContain('JSON')
    expect(window.localStorage.getItem(CHAT_STORAGE_KEY)).toBe(raw)
    expect(window.localStorage.getItem(CHAT_BACKUP_KEY)).toBe(raw)

    store.createConversation()
    expect(store.conversations).toHaveLength(1)
    expect(window.localStorage.getItem(CHAT_STORAGE_KEY)).toBe(raw)
  })
})

describe('4.2 异常恢复与边界', () => {
  it('未知版本进入保护状态，重置后才允许写入', () => {
    const raw = JSON.stringify({
      version: 99,
      conversations: [],
      activeConversationId: null,
      updatedAt: 1_000,
    })
    window.localStorage.setItem(CHAT_STORAGE_KEY, raw)

    const store = useChatStore()

    expect(store.persistenceLoadStatus).toBe('unsupported-version')
    expect(store.persistenceProtected).toBe(true)
    expect(store.persistenceStatus).toBe('error')
    expect(store.persistenceError).toContain('版本')
    expect(window.localStorage.getItem(CHAT_STORAGE_KEY)).toBe(raw)
    expect(window.localStorage.getItem(CHAT_BACKUP_KEY)).toBe(raw)

    store.createConversation()
    expect(store.conversations).toHaveLength(1)
    expect(window.localStorage.getItem(CHAT_STORAGE_KEY)).toBe(raw)

    store.resetPersistenceProtection()

    expect(store.persistenceProtected).toBe(false)
    expect(store.persistenceStatus).toBe('saved')
    expect(store.persistenceError).toBeNull()
    expect(store.persistenceWarning).toBeNull()
    expect(store.persistenceLoadStatus).toBe('loaded')

    const saved = readStoredState()
    expect(saved?.version).toBe(1)
    expect(saved?.conversations).toHaveLength(1)
    expect(window.localStorage.getItem(CHAT_BACKUP_KEY)).toBe(raw)
  })

  it('部分恢复保留合法消息、记录警告并保留原始备份', () => {
    const raw = JSON.stringify({
      version: 1,
      conversations: [
        {
          id: 'conv-partial-store',
          title: '部分恢复',
          createdAt: 1_000,
          updatedAt: 1_000,
          messages: [
            {
              id: 'bad-message',
              role: 'unknown',
              content: 123,
              status: 'done',
              createdAt: 1_000,
              attachments: [],
            },
            {
              id: 'good-message',
              role: 'user',
              content: '保留的内容',
              status: 'done',
              createdAt: 1_000,
              attachments: [],
            },
          ],
        },
      ],
      activeConversationId: 'conv-partial-store',
      updatedAt: 1_000,
    })
    window.localStorage.setItem(CHAT_STORAGE_KEY, raw)

    const store = useChatStore()

    expect(store.persistenceLoadStatus).toBe('recovered')
    expect(store.persistenceProtected).toBe(false)
    expect(store.persistenceWarning).toContain('部分聊天记录格式异常')
    expect(store.activeConversation?.messages).toHaveLength(1)
    expect(store.activeConversation?.messages[0]?.content).toBe('保留的内容')
    expect(window.localStorage.getItem(CHAT_BACKUP_KEY)).toBe(raw)

    store.createConversation()
    expect(window.localStorage.getItem(CHAT_STORAGE_KEY)).not.toBe(raw)
    expect(window.localStorage.getItem(CHAT_BACKUP_KEY)).toBe(raw)
  })

  it('停止生成会立即保存 stopped 状态和已有内容', () => {
    const store = useChatStore()
    const run = startSend(store, '停止并保存')
    run.params.onDelta('已生成的部分内容')

    store.stopGeneration()

    const assistant = readStoredState()?.conversations[0]?.messages[1]
    expect(assistant).toMatchObject({
      role: 'assistant',
      content: '已生成的部分内容',
      status: 'stopped',
    })
    expect(store.persistenceStatus).toBe('saved')
  })

  it('删除生成中的会话后，旧任务不能恢复会话或重新写入', async () => {
    const store = useChatStore()
    const run = startSend(store, '生成中删除')
    run.params.onDelta('部分内容')
    const conversationId = store.activeConversationId
    expect(conversationId).not.toBeNull()

    store.deleteConversation(conversationId!)

    expect(store.conversations).toHaveLength(0)
    expect(readStoredState()?.conversations).toHaveLength(0)

    run.resolve()
    await flushAsync()

    expect(store.conversations).toHaveLength(0)
    expect(readStoredState()?.conversations).toHaveLength(0)
    expect(store.isStreaming).toBe(false)
  })

  it('保存失败后流式 delta 不重复写入，结束后再尝试一次', async () => {
    const setItemSpy = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new DOMException('quota exceeded', 'QuotaExceededError')
      })

    const store = useChatStore()
    const run = startSend(store, '保存失败测试')
    expect(setItemSpy).toHaveBeenCalledTimes(1)
    expect(store.persistenceStatus).toBe('error')

    run.params.onDelta('a')
    run.params.onDelta('b')
    run.params.onDelta('c')
    expect(setItemSpy).toHaveBeenCalledTimes(1)

    run.resolve()
    await flushAsync()
    expect(setItemSpy).toHaveBeenCalledTimes(2)
    expect(store.persistenceStatus).toBe('error')

    setItemSpy.mockRestore()
  })

  it('删除一个会话只释放该会话的图片 URL', async () => {
    const store = useChatStore()

    const firstId = store.createConversation()
    store.addDraftAttachments([makeFile('first.png', 'image/png', 1_024)])
    const firstUrl = store.draftAttachments[0]?.url
    startSend(store, '第一个会话')
    lastRun().resolve()
    await flushAsync()

    const secondId = store.createConversation()
    store.addDraftAttachments([makeFile('second.png', 'image/png', 1_024)])
    const secondUrl = store.draftAttachments[0]?.url
    startSend(store, '第二个会话')
    lastRun().resolve()
    await flushAsync()

    expect(firstUrl).toBeDefined()
    expect(secondUrl).toBeDefined()
    expect(secondId).not.toBe(firstId)

    store.deleteConversation(firstId)

    expect(revokeObjectURLSpy).toHaveBeenCalledWith(firstUrl)
    expect(revokeObjectURLSpy).not.toHaveBeenCalledWith(secondUrl)
  })

  it('重新生成遇到普通错误时保留 user 并持久化 error 状态', async () => {
    const store = useChatStore()
    const firstRun = startSend(store, '原始问题')
    firstRun.resolve()
    await flushAsync()

    expect(store.regenerateLast()).toBe(true)
    const regenerateRun = lastRun()
    regenerateRun.reject(new Error('regenerate failed'))
    await flushAsync()

    const conversation = store.activeConversation!
    expect(conversation.messages).toHaveLength(2)
    expect(conversation.messages[0]).toMatchObject({
      role: 'user',
      content: '原始问题',
    })
    expect(conversation.messages[1]).toMatchObject({
      role: 'assistant',
      status: 'error',
      errorMessage: 'regenerate failed',
    })
    expect(readStoredState()?.conversations[0]?.messages[1]?.status).toBe('error')
  })

  it('部分恢复时备份失败会进入保护状态，但合法内容仍可阅读', () => {
    const raw = JSON.stringify({
      version: 1,
      conversations: [
        {
          id: 'conv-backup-failure',
          title: '备份失败',
          createdAt: 1_000,
          updatedAt: 1_000,
          messages: [
            {
              id: 'bad',
              role: 'unknown',
              content: '无效',
              status: 'done',
              createdAt: 1_000,
              attachments: [],
            },
            {
              id: 'good',
              role: 'user',
              content: '仍可阅读',
              status: 'done',
              createdAt: 1_000,
              attachments: [],
            },
          ],
        },
      ],
      activeConversationId: 'conv-backup-failure',
      updatedAt: 1_000,
    })
    window.localStorage.setItem(CHAT_STORAGE_KEY, raw)
    const setItemSpy = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new DOMException('quota exceeded', 'QuotaExceededError')
      })

    const store = useChatStore()

    expect(store.persistenceLoadStatus).toBe('recovered')
    expect(store.persistenceProtected).toBe(true)
    expect(store.persistenceStatus).toBe('error')
    expect(store.persistenceError).toContain('备份失败')
    expect(store.activeConversation?.messages).toHaveLength(1)
    expect(store.activeConversation?.messages[0]?.content).toBe('仍可阅读')

    store.createConversation()
    expect(store.conversations).toHaveLength(2)
    expect(window.localStorage.getItem(CHAT_STORAGE_KEY)).toBe(raw)

    setItemSpy.mockRestore()
  })
})
