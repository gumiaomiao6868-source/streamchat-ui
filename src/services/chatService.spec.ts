import { describe, expect, it, vi } from 'vitest'
import { mockChatService } from './chatService'
import type { ChatHistoryMessage } from '../types/chat'

describe('chatService onDelta 异常', () => {
  it('onDelta 抛错时 reject 原始错误并停止继续分片', async () => {
    const error = new Error('onDelta failed')
    const messages: ChatHistoryMessage[] = [
      {
        role: 'user',
        content: '你好',
        attachments: [],
      },
    ]
    const onDelta = vi.fn((delta: string) => {
      void delta
      throw error
    })

    await expect(
      mockChatService.streamChat({
        messages,
        signal: new AbortController().signal,
        onDelta,
      }),
    ).rejects.toBe(error)

    expect(onDelta).toHaveBeenCalledTimes(1)
  })
})
