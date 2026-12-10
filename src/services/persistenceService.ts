import type {
  ChatAttachment,
  ChatMessage,
  Conversation,
  MessageRole,
  MessageStatus,
  PersistedChatAttachment,
  PersistedChatMessage,
  PersistedChatState,
  PersistedConversation,
  PersistenceLoadStatus,
} from '../types/chat'

export const CHAT_STORAGE_KEY = 'streamchat-ui:chat-state'
export const CHAT_BACKUP_KEY = 'streamchat-ui:chat-state:backup'
export const CHAT_STATE_VERSION = 1

export type PersistenceSaveResult =
  | { ok: true }
  | { ok: false; error: string }

export type PersistenceBackupResult = 'created' | 'existing' | 'failed'

export interface PersistenceLoadResult {
  state: PersistedChatState | null
  status: PersistenceLoadStatus
  error: string | null
  warning: string | null
  protected: boolean
}

interface NormalizeContext {
  recovered: boolean
}

const VALID_ROLES = new Set<MessageRole>(['user', 'assistant'])
const VALID_STATUSES = new Set<MessageStatus>([
  'pending',
  'streaming',
  'done',
  'stopped',
  'error',
])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function isTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function getStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

function toPersistedAttachment(
  attachment: ChatAttachment,
): PersistedChatAttachment {
  return {
    id: attachment.id,
    name: attachment.name,
    type: attachment.type,
    mimeType: attachment.mimeType,
    size: attachment.size,
  }
}

function toPersistedMessage(message: ChatMessage): PersistedChatMessage {
  const persisted: PersistedChatMessage = {
    id: message.id,
    role: message.role,
    content: message.content,
    status: message.status,
    createdAt: message.createdAt,
    attachments: message.attachments.map(toPersistedAttachment),
  }

  if (message.errorMessage) {
    persisted.errorMessage = message.errorMessage
  }

  return persisted
}

function markRecovered(context: NormalizeContext, condition = true) {
  if (condition) context.recovered = true
}

/**
 * 运行时会话 → 纯持久化数据。
 * 只挑选允许持久化的字段，绝不复制 Object URL 或运行时对象。
 */
export function serializeChatState(
  conversations: ReadonlyArray<Conversation>,
  activeConversationId: string | null,
): PersistedChatState {
  return {
    version: CHAT_STATE_VERSION,
    conversations: conversations.map((conversation) => ({
      id: conversation.id,
      title: conversation.title,
      messages: conversation.messages.map(toPersistedMessage),
      createdAt: conversation.createdAt,
      updatedAt: conversation.updatedAt,
    })),
    activeConversationId,
    updatedAt: Date.now(),
  }
}

/**
 * 稳定备份 Key，保存最近一份无法安全解析或只能部分恢复的原始 JSON。
 * 内容相同则不重复写入；内容变化时更新备份，避免无限创建备份 Key。
 */
export function backupChatStateRaw(raw: string): PersistenceBackupResult {
  const storage = getStorage()
  if (!storage) return 'failed'

  try {
    if (storage.getItem(CHAT_BACKUP_KEY) === raw) return 'existing'
    storage.setItem(CHAT_BACKUP_KEY, raw)
    return 'created'
  } catch {
    return 'failed'
  }
}

function backupNote(result: PersistenceBackupResult): string {
  if (result === 'created') return '原始数据已备份。'
  if (result === 'existing') return '原始数据已有备份。'
  return '原始数据备份失败，已暂停自动覆盖。'
}

function normalizeAttachment(
  value: unknown,
  context: NormalizeContext,
): PersistedChatAttachment | null {
  if (!isRecord(value)) {
    markRecovered(context)
    return null
  }
  if (!isNonEmptyString(value.id) || !isNonEmptyString(value.name)) {
    markRecovered(context)
    return null
  }
  if (value.type !== 'image' && value.type !== 'file') {
    markRecovered(context)
    return null
  }
  if (typeof value.mimeType !== 'string') {
    markRecovered(context)
    return null
  }
  if (!isTimestamp(value.size)) {
    markRecovered(context)
    return null
  }

  return {
    id: value.id,
    name: value.name,
    type: value.type,
    mimeType: value.mimeType,
    size: value.size,
  }
}

function normalizeMessage(
  value: unknown,
  fallbackCreatedAt: number,
  context: NormalizeContext,
): PersistedChatMessage | null {
  if (!isRecord(value)) {
    markRecovered(context)
    return null
  }
  if (!isNonEmptyString(value.id)) {
    markRecovered(context)
    return null
  }
  if (
    typeof value.role !== 'string' ||
    !VALID_ROLES.has(value.role as MessageRole)
  ) {
    markRecovered(context)
    return null
  }
  if (typeof value.content !== 'string') {
    markRecovered(context)
    return null
  }
  if (
    typeof value.status !== 'string' ||
    !VALID_STATUSES.has(value.status as MessageStatus)
  ) {
    markRecovered(context)
    return null
  }
  if (!Array.isArray(value.attachments)) {
    markRecovered(context)
    return null
  }

  const createdAt = isTimestamp(value.createdAt)
    ? value.createdAt
    : (markRecovered(context), fallbackCreatedAt)

  const normalized: PersistedChatMessage = {
    id: value.id,
    role: value.role as MessageRole,
    content: value.content,
    status: value.status as MessageStatus,
    createdAt,
    attachments: value.attachments
      .map((attachment) => normalizeAttachment(attachment, context))
      .filter(
        (attachment): attachment is PersistedChatAttachment =>
          attachment !== null,
      ),
  }

  if (value.errorMessage !== undefined) {
    if (typeof value.errorMessage === 'string' && value.errorMessage.length > 0) {
      normalized.errorMessage = value.errorMessage
    } else {
      markRecovered(context)
    }
  }

  return normalized
}

function normalizeConversation(
  value: unknown,
  now: number,
  usedIds: Set<string>,
  context: NormalizeContext,
): PersistedConversation | null {
  if (!isRecord(value)) {
    markRecovered(context)
    return null
  }
  if (!isNonEmptyString(value.id)) {
    markRecovered(context)
    return null
  }
  if (usedIds.has(value.id)) {
    markRecovered(context)
    return null
  }
  if (!Array.isArray(value.messages)) {
    markRecovered(context)
    return null
  }

  const createdAt = isTimestamp(value.createdAt)
    ? value.createdAt
    : (markRecovered(context), now)
  const updatedAt = isTimestamp(value.updatedAt)
    ? value.updatedAt
    : (markRecovered(context), createdAt)
  const title =
    typeof value.title === 'string' && value.title.trim().length > 0
      ? value.title
      : (markRecovered(context), '新对话')

  const messageIds = new Set<string>()
  const messages: PersistedChatMessage[] = []

  for (const rawMessage of value.messages) {
    const message = normalizeMessage(rawMessage, createdAt, context)
    if (!message) continue
    if (messageIds.has(message.id)) {
      markRecovered(context)
      continue
    }

    messageIds.add(message.id)
    messages.push(message)
  }

  usedIds.add(value.id)

  return {
    id: value.id,
    title,
    messages,
    createdAt,
    updatedAt,
  }
}

function normalizePersistedChatState(
  value: Record<string, unknown>,
  now: number,
): { state: PersistedChatState; recovered: boolean } | null {
  if (value.version !== CHAT_STATE_VERSION) return null
  if (!Array.isArray(value.conversations)) return null

  const context: NormalizeContext = { recovered: false }
  const usedIds = new Set<string>()
  const conversations: PersistedConversation[] = []

  for (const rawConversation of value.conversations) {
    const conversation = normalizeConversation(
      rawConversation,
      now,
      usedIds,
      context,
    )
    if (conversation) conversations.push(conversation)
  }

  if (conversations.length === 0 && value.conversations.length > 0) {
    return null
  }

  let activeConversationId: string | null = null
  if (value.activeConversationId === null || value.activeConversationId === undefined) {
    activeConversationId = null
  } else if (typeof value.activeConversationId === 'string') {
    activeConversationId = value.activeConversationId
    if (
      activeConversationId.length > 0 &&
      !conversations.some(
        (conversation) => conversation.id === activeConversationId,
      )
    ) {
      markRecovered(context)
    }
  } else {
    markRecovered(context)
  }

  const updatedAt = isTimestamp(value.updatedAt)
    ? value.updatedAt
    : (markRecovered(context), now)

  return {
    state: {
      version: CHAT_STATE_VERSION,
      conversations,
      activeConversationId,
      updatedAt,
    },
    recovered: context.recovered,
  }
}

export function saveChatState(
  state: PersistedChatState,
): PersistenceSaveResult {
  let payload: string

  try {
    payload = JSON.stringify(state)
  } catch (error) {
    return {
      ok: false,
      error: `无法序列化聊天记录：${toErrorMessage(error)}`,
    }
  }

  const storage = getStorage()
  if (!storage) {
    return { ok: false, error: '浏览器本地存储不可用' }
  }

  try {
    storage.setItem(CHAT_STORAGE_KEY, payload)
    return { ok: true }
  } catch (error) {
    return {
      ok: false,
      error: `保存聊天记录失败：${toErrorMessage(error)}`,
    }
  }
}

function corruptedResult(
  raw: string,
  detail: string,
): PersistenceLoadResult {
  const backup = backupChatStateRaw(raw)
  return {
    state: null,
    status: 'corrupted',
    error: `${detail}${backupNote(backup)}`,
    warning: null,
    protected: true,
  }
}

export function loadChatState(): PersistenceLoadResult {
  const storage = getStorage()
  if (!storage) {
    return {
      state: null,
      status: 'unavailable',
      error: '浏览器本地存储不可用，当前聊天记录只能保存在内存中。',
      warning: null,
      protected: true,
    }
  }

  let raw: string | null

  try {
    raw = storage.getItem(CHAT_STORAGE_KEY)
  } catch (error) {
    return {
      state: null,
      status: 'unavailable',
      error: `读取聊天记录失败：${toErrorMessage(error)}`,
      warning: null,
      protected: true,
    }
  }

  if (!raw) {
    return {
      state: null,
      status: 'empty',
      error: null,
      warning: null,
      protected: false,
    }
  }

  let parsed: unknown

  try {
    parsed = JSON.parse(raw)
  } catch {
    return corruptedResult(raw, '聊天记录 JSON 已损坏，无法自动恢复。')
  }

  if (!isRecord(parsed)) {
    return corruptedResult(raw, '聊天记录结构无效，无法自动恢复。')
  }

  if (parsed.version !== CHAT_STATE_VERSION) {
    const backup = backupChatStateRaw(raw)
    return {
      state: null,
      status: 'unsupported-version',
      error: `当前聊天记录版本不受支持，未按 version 1 解析。${backupNote(backup)}`,
      warning: null,
      protected: true,
    }
  }

  if (!Array.isArray(parsed.conversations)) {
    return corruptedResult(raw, '聊天记录缺少有效的会话列表。')
  }

  const normalized = normalizePersistedChatState(parsed, Date.now())
  if (!normalized) {
    return corruptedResult(raw, '聊天记录结构无效，无法自动恢复。')
  }

  if (normalized.recovered) {
    const backup = backupChatStateRaw(raw)
    const note = backupNote(backup)
    const backupFailed = backup === 'failed'

    return {
      state: normalized.state,
      status: 'recovered',
      error: backupFailed
        ? `部分聊天记录格式异常，已恢复可用内容；${note}`
        : null,
      warning: `部分聊天记录格式异常，已恢复可用内容。${note}`,
      protected: backupFailed,
    }
  }

  return {
    state: normalized.state,
    status: 'loaded',
    error: null,
    warning: null,
    protected: false,
  }
}
