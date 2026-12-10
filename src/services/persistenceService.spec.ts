import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CHAT_BACKUP_KEY,
  CHAT_STATE_VERSION,
  CHAT_STORAGE_KEY,
  loadChatState,
  saveChatState,
  serializeChatState,
} from './persistenceService'
import type { Conversation } from '../types/chat'

function sampleConversation(): Conversation {
  return {
    id: 'conv-1',
    title: '持久化测试',
    createdAt: 1_000,
    updatedAt: 2_000,
    messages: [
      {
        id: 'msg-1',
        role: 'user',
        content: '你好',
        status: 'done',
        createdAt: 1_000,
        attachments: [],
      },
      {
        id: 'msg-2',
        role: 'assistant',
        content: '你好，这是回复。',
        status: 'done',
        createdAt: 1_001,
        attachments: [
          {
            id: 'att-1',
            name: 'cat.png',
            type: 'image',
            mimeType: 'image/png',
            size: 1_024,
            url: 'blob:http://localhost/temporary-preview',
            status: 'ready',
          },
        ],
      },
    ],
  }
}

beforeEach(() => {
  window.localStorage.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
  window.localStorage.clear()
})

describe('persistenceService', () => {
  it('正常保存并读取聊天状态', () => {
    const state = serializeChatState([sampleConversation()], 'conv-1')

    expect(state.version).toBe(CHAT_STATE_VERSION)
    expect(saveChatState(state)).toEqual({ ok: true })

    const loaded = loadChatState()
    expect(loaded.status).toBe('loaded')
    expect(loaded.protected).toBe(false)
    expect(loaded.error).toBeNull()
    expect(loaded.warning).toBeNull()
    expect(window.localStorage.getItem(CHAT_BACKUP_KEY)).toBeNull()
    expect(loaded.state?.activeConversationId).toBe('conv-1')
    expect(loaded.state?.conversations).toHaveLength(1)
    expect(loaded.state?.conversations[0]?.title).toBe('持久化测试')
    expect(loaded.state?.conversations[0]?.messages).toHaveLength(2)
    expect(
      loaded.state?.conversations[0]?.messages[1]?.attachments[0],
    ).toMatchObject({
      id: 'att-1',
      name: 'cat.png',
      type: 'image',
      mimeType: 'image/png',
      size: 1_024,
    })
  })

  it('没有存储数据时返回空状态且不报错', () => {
    expect(loadChatState()).toEqual({
      state: null,
      status: 'empty',
      error: null,
      warning: null,
      protected: false,
    })
  })

  it('JSON 损坏时安全回退并保留原始数据', () => {
    const raw = '{"version":'
    window.localStorage.setItem(CHAT_STORAGE_KEY, raw)

    const loaded = loadChatState()

    expect(loaded.state).toBeNull()
    expect(loaded.status).toBe('corrupted')
    expect(loaded.protected).toBe(true)
    expect(loaded.error).toContain('JSON')
    expect(window.localStorage.getItem(CHAT_STORAGE_KEY)).toBe(raw)
    expect(window.localStorage.getItem(CHAT_BACKUP_KEY)).toBe(raw)
  })

  it('拒绝未知的数据版本', () => {
    window.localStorage.setItem(
      CHAT_STORAGE_KEY,
      JSON.stringify({
        version: 99,
        conversations: [],
        activeConversationId: null,
        updatedAt: Date.now(),
      }),
    )

    const loaded = loadChatState()

    expect(loaded.state).toBeNull()
    expect(loaded.status).toBe('unsupported-version')
    expect(loaded.protected).toBe(true)
    expect(loaded.error).toContain('版本')
    expect(window.localStorage.getItem(CHAT_STORAGE_KEY)).toContain('"version":99')
    expect(window.localStorage.getItem(CHAT_BACKUP_KEY)).toContain('"version":99')
  })

  it('忽略不合法的会话结构', () => {
    window.localStorage.setItem(
      CHAT_STORAGE_KEY,
      JSON.stringify({
        version: CHAT_STATE_VERSION,
        conversations: [{ id: 'broken-conversation' }],
        activeConversationId: 'broken-conversation',
        updatedAt: Date.now(),
      }),
    )

    const loaded = loadChatState()

    expect(loaded.state).toBeNull()
    expect(loaded.status).toBe('corrupted')
    expect(loaded.protected).toBe(true)
    expect(loaded.error).toContain('结构')
    expect(window.localStorage.getItem(CHAT_BACKUP_KEY)).not.toBeNull()
  })

  it('忽略不合法的消息结构并保留合法消息', () => {
    window.localStorage.setItem(
      CHAT_STORAGE_KEY,
      JSON.stringify({
        version: CHAT_STATE_VERSION,
        conversations: [
          {
            id: 'conv-valid',
            title: '混合消息',
            createdAt: 1_000,
            updatedAt: 2_000,
            messages: [
              { id: 'bad-message', role: 'unknown', content: 1, status: 'done' },
              {
                id: 'good-message',
                role: 'user',
                content: '保留我',
                status: 'done',
                createdAt: 1_000,
                attachments: [],
              },
            ],
          },
        ],
        activeConversationId: 'conv-valid',
        updatedAt: 2_000,
      }),
    )

    const loaded = loadChatState()
    const raw = window.localStorage.getItem(CHAT_STORAGE_KEY)

    expect(loaded.error).toBeNull()
    expect(loaded.status).toBe('recovered')
    expect(loaded.protected).toBe(false)
    expect(loaded.warning).toContain('部分聊天记录格式异常')
    expect(loaded.state?.conversations[0]?.messages).toHaveLength(1)
    expect(loaded.state?.conversations[0]?.messages[0]?.content).toBe('保留我')
    expect(window.localStorage.getItem(CHAT_BACKUP_KEY)).toBe(raw)
  })

  it('写入失败时返回错误且不抛出异常', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota exceeded', 'QuotaExceededError')
    })

    const result = saveChatState(
      serializeChatState([sampleConversation()], 'conv-1'),
    )

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error).toContain('保存聊天记录失败')
    }
  })

  it('读取失败时返回错误且不抛出异常', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError')
    })

    const loaded = loadChatState()

    expect(loaded.state).toBeNull()
    expect(loaded.status).toBe('unavailable')
    expect(loaded.protected).toBe(true)
    expect(loaded.error).toContain('读取聊天记录失败')
  })

  it('Object URL 不会写入持久化数据', () => {
    const state = serializeChatState([sampleConversation()], 'conv-1')
    saveChatState(state)

    const raw = window.localStorage.getItem(CHAT_STORAGE_KEY) ?? ''

    expect(raw).not.toContain('blob:')
    expect(raw).not.toContain('"url"')
    expect(loadChatState().state?.conversations[0]?.messages[1]?.attachments[0]).not.toHaveProperty(
      'url',
    )
  })

  it('不可序列化的运行时字段不会进入持久化数据', () => {
    const conversation = sampleConversation() as Conversation & {
      streaming?: unknown
      runId?: number
      controller?: unknown
    }
    conversation.streaming = { runId: 1 }
    conversation.runId = 1
    conversation.controller = new AbortController()

    const state = serializeChatState([conversation], 'conv-1')
    const raw = JSON.stringify(state)

    expect(raw).not.toContain('streaming')
    expect(raw).not.toContain('runId')
    expect(raw).not.toContain('controller')
    expect(raw).not.toContain('blob:')
  })

  it('无效的 activeConversationId 类型会被归一化为 null', () => {
    window.localStorage.setItem(
      CHAT_STORAGE_KEY,
      JSON.stringify({
        version: CHAT_STATE_VERSION,
        conversations: [],
        activeConversationId: 42,
        updatedAt: Date.now(),
      }),
    )

    const loaded = loadChatState()

    expect(loaded.error).toBeNull()
    expect(loaded.status).toBe('recovered')
    expect(loaded.warning).not.toBeNull()
    expect(loaded.state?.activeConversationId).toBeNull()
  })

  it('部分恢复会备份原始 JSON，且不会修改主 Key', () => {
    const raw = JSON.stringify({
      version: CHAT_STATE_VERSION,
      conversations: [
        {
          id: 'conv-partial',
          title: '',
          createdAt: 'bad-time',
          updatedAt: 2_000,
          messages: [
            {
              id: 'good',
              role: 'user',
              content: '保留',
              status: 'done',
              createdAt: 1_000,
              attachments: [
                { id: 'bad-attachment', name: '', type: 'image' },
                {
                  id: 'att-good',
                  name: 'note.txt',
                  type: 'file',
                  mimeType: 'text/plain',
                  size: 12,
                },
              ],
            },
            {
              id: 'good',
              role: 'user',
              content: '重复 ID',
              status: 'done',
              createdAt: 1_000,
              attachments: [],
            },
          ],
        },
      ],
      activeConversationId: 'conv-partial',
      updatedAt: 2_000,
    })
    window.localStorage.setItem(CHAT_STORAGE_KEY, raw)

    const loaded = loadChatState()

    expect(loaded.status).toBe('recovered')
    expect(loaded.error).toBeNull()
    expect(loaded.protected).toBe(false)
    expect(loaded.state?.conversations[0]?.messages).toHaveLength(1)
    expect(loaded.state?.conversations[0]?.messages[0]?.attachments).toHaveLength(1)
    expect(loaded.state?.conversations[0]?.title).toBe('新对话')
    expect(window.localStorage.getItem(CHAT_STORAGE_KEY)).toBe(raw)
    expect(window.localStorage.getItem(CHAT_BACKUP_KEY)).toBe(raw)
  })

  it('相同备份内容不会重复写入', () => {
    const raw = '{"version":'
    window.localStorage.setItem(CHAT_STORAGE_KEY, raw)
    window.localStorage.setItem(CHAT_BACKUP_KEY, raw)
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem')

    const loaded = loadChatState()

    expect(loaded.status).toBe('corrupted')
    expect(loaded.protected).toBe(true)
    expect(window.localStorage.getItem(CHAT_BACKUP_KEY)).toBe(raw)
    expect(setItemSpy).not.toHaveBeenCalled()

    setItemSpy.mockRestore()
  })

  it('备份失败时进入保护状态且主 Key 保持不变', () => {
    const raw = JSON.stringify({
      version: CHAT_STATE_VERSION,
      conversations: [
        {
          id: 'conv-partial',
          title: '部分恢复',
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
              content: '保留',
              status: 'done',
              createdAt: 1_000,
              attachments: [],
            },
          ],
        },
      ],
      activeConversationId: 'conv-partial',
      updatedAt: 1_000,
    })
    window.localStorage.setItem(CHAT_STORAGE_KEY, raw)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota exceeded', 'QuotaExceededError')
    })

    const loaded = loadChatState()

    expect(loaded.status).toBe('recovered')
    expect(loaded.protected).toBe(true)
    expect(loaded.error).toContain('备份失败')
    expect(loaded.warning).toContain('备份失败')
    expect(window.localStorage.getItem(CHAT_STORAGE_KEY)).toBe(raw)
  })

  it('空字符串视为没有历史数据', () => {
    window.localStorage.setItem(CHAT_STORAGE_KEY, '')

    const loaded = loadChatState()

    expect(loaded.status).toBe('empty')
    expect(loaded.state).toBeNull()
    expect(loaded.error).toBeNull()
  })

  it('不合法的根结构进入保护状态', () => {
    const raw = JSON.stringify([])
    window.localStorage.setItem(CHAT_STORAGE_KEY, raw)

    const loaded = loadChatState()

    expect(loaded.status).toBe('corrupted')
    expect(loaded.protected).toBe(true)
    expect(window.localStorage.getItem(CHAT_BACKUP_KEY)).toBe(raw)
  })
})
