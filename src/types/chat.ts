export type MessageRole = 'user' | 'assistant'

/** pending=等待首字；streaming=输出中；done=完成；stopped=用户停止；error=失败 */
export type MessageStatus = 'pending' | 'streaming' | 'done' | 'stopped' | 'error'

export type AttachmentType = 'image' | 'file'

/** 第一版只会产生 ready；pending / uploading / error 为未来真实上传预留。 */
export type AttachmentStatus = 'pending' | 'uploading' | 'ready' | 'error'

export interface ChatAttachment {
  id: string
  name: string
  type: AttachmentType
  mimeType: string
  size: number
  /** 第一版为图片预览的 blob URL；未来可替换为远端地址；持久化后可能缺失。 */
  url?: string
  status: AttachmentStatus
  errorMessage?: string
}

export interface AttachmentRejection {
  fileName: string
  reason: string
}

export interface ChatMessage {
  id: string
  role: MessageRole
  content: string
  status: MessageStatus
  createdAt: number
  attachments: ChatAttachment[]
  errorMessage?: string
}

export interface Conversation {
  id: string
  title: string
  messages: ChatMessage[]
  createdAt: number
  updatedAt: number
}

export interface ChatHistoryMessage {
  role: MessageRole
  content: string
  attachments: ChatAttachment[]
}

export interface ChatStreamParams {
  messages: ReadonlyArray<ChatHistoryMessage>
  signal: AbortSignal
  onDelta: (delta: string) => void
}

export interface ChatService {
  streamChat(params: ChatStreamParams): Promise<void>
}

export type PersistenceStatus = 'idle' | 'saving' | 'saved' | 'error'

export type PersistenceLoadStatus =
  | 'empty'
  | 'loaded'
  | 'recovered'
  | 'corrupted'
  | 'unsupported-version'
  | 'unavailable'

/** 持久化附件不包含 Object URL、运行状态或错误详情。 */
export interface PersistedChatAttachment {
  id: string
  name: string
  type: AttachmentType
  mimeType: string
  size: number
}

export interface PersistedChatMessage {
  id: string
  role: MessageRole
  content: string
  status: MessageStatus
  createdAt: number
  attachments: PersistedChatAttachment[]
  errorMessage?: string
}

export interface PersistedConversation {
  id: string
  title: string
  messages: PersistedChatMessage[]
  createdAt: number
  updatedAt: number
}

export interface PersistedChatState {
  version: 1
  conversations: PersistedConversation[]
  activeConversationId: string | null
  updatedAt: number
}

/** 字节数格式化，供输入框、消息项与后续附件逻辑复用。 */
export function formatFileSize(size: number): string {
  if (!Number.isFinite(size) || size < 0) return '—'
  if (size < 1024) return `${Math.round(size)} B`

  const kb = size / 1024
  if (kb < 1024) return `${formatNumber(kb)} KB`

  const mb = kb / 1024
  if (mb < 1024) return `${formatNumber(mb)} MB`

  return `${formatNumber(mb / 1024)} GB`
}

function formatNumber(value: number): string {
  const rounded = value >= 100 ? Math.round(value).toString() : value.toFixed(1)
  return rounded.endsWith('.0') ? rounded.slice(0, -2) : rounded
}
