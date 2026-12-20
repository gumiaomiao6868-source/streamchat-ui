import { computed, onScopeDispose, ref } from 'vue'
import { defineStore } from 'pinia'
import { chatService } from '../services/chatService'
import {
  loadChatState,
  saveChatState,
  serializeChatState,
} from '../services/persistenceService'
import type {
  AttachmentRejection,
  AttachmentType,
  ChatAttachment,
  ChatHistoryMessage,
  ChatMessage,
  Conversation,
  MessageStatus,
  PersistenceLoadStatus,
  PersistenceStatus,
} from '../types/chat'

interface StreamingState {
  conversationId: string
  messageId: string
  runId: number
}

interface StreamRuntime {
  runId: number
  controller: AbortController
}

interface ConversationDraft {
  text: string
  attachments: ChatAttachment[]
  rejections: AttachmentRejection[]
}

export interface SendMessageOptions {
  /** 默认消费当前输入草稿；推荐问题等显式消息可设为 false，避免附带未发送内容。 */
  consumeDraft?: boolean
}

type AttachmentValidation =
  | { ok: true; type: AttachmentType }
  | { ok: false; reason: string }

const MAX_ATTACHMENTS = 5
const MAX_IMAGE_SIZE = 5 * 1024 * 1024
const MAX_FILE_SIZE = 10 * 1024 * 1024
const TITLE_MAX_LENGTH = 24
const PERSIST_THROTTLE_MS = 700
const PENDING_CONVERSATION_DRAFT_KEY = '__pending-conversation__'

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif'])
const IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/pjpeg',
  'image/x-png',
  'image/webp',
  'image/gif',
])

const FILE_EXTENSIONS = new Set([
  'pdf',
  'txt',
  'md',
  'json',
  'csv',
  'doc',
  'docx',
  'xls',
  'xlsx',
  'ppt',
  'pptx',
  'zip',
])

const FILE_MIME_TYPES: Record<string, string[]> = {
  pdf: ['application/pdf', 'application/x-pdf'],
  txt: ['text/plain'],
  md: ['text/markdown', 'text/x-markdown', 'text/plain'],
  json: [
    'application/json',
    'application/x-json',
    'text/json',
    'text/x-json',
    'text/plain',
  ],
  csv: [
    'text/csv',
    'application/csv',
    'text/x-csv',
    'text/comma-separated-values',
    'text/plain',
    'application/vnd.ms-excel',
  ],
  doc: ['application/msword', 'application/x-msword', 'application/vnd.ms-word'],
  docx: [
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ],
  xls: [
    'application/vnd.ms-excel',
    'application/x-excel',
    'application/x-msexcel',
    'application/msexcel',
  ],
  xlsx: [
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ],
  ppt: [
    'application/vnd.ms-powerpoint',
    'application/x-mspowerpoint',
    'application/mspowerpoint',
    'application/powerpoint',
  ],
  pptx: [
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ],
  zip: [
    'application/zip',
    'application/x-zip-compressed',
    'application/x-zip',
    'application/x-compressed',
  ],
}

function createId(prefix: string): string {
  const cryptoApi = globalThis.crypto
  const unique =
    cryptoApi && typeof cryptoApi.randomUUID === 'function'
      ? cryptoApi.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  return `${prefix}-${unique}`
}

function getExtension(name: string): string {
  const index = name.lastIndexOf('.')
  return index === -1 ? '' : name.slice(index + 1).toLowerCase()
}

function normalizeMimeType(type: string): string {
  const [base] = type.toLowerCase().split(';')
  return (base ?? '').trim()
}

function isGenericMimeType(mimeType: string): boolean {
  return mimeType === '' || mimeType === 'application/octet-stream'
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { name?: unknown }).name === 'AbortError'
  )
}

function validateAttachment(file: File): AttachmentValidation {
  if (!file.name.trim()) return { ok: false, reason: '文件名不能为空' }
  if (file.size <= 0) return { ok: false, reason: '空文件不能添加' }

  const extension = getExtension(file.name)
  const mimeType = normalizeMimeType(file.type)
  const imageByExtension = IMAGE_EXTENSIONS.has(extension)
  const imageByMime = mimeType.startsWith('image/')

  if (imageByExtension) {
    if (!isGenericMimeType(mimeType) && !IMAGE_MIME_TYPES.has(mimeType)) {
      return { ok: false, reason: '图片 MIME 类型不受支持' }
    }
    if (file.size > MAX_IMAGE_SIZE) {
      return { ok: false, reason: '图片大小不能超过 5 MB' }
    }
    return { ok: true, type: 'image' }
  }

  if (imageByMime) {
    return { ok: false, reason: '不支持的图片格式（仅支持 PNG/JPEG/WEBP/GIF）' }
  }

  if (!FILE_EXTENSIONS.has(extension)) {
    return { ok: false, reason: '不支持的文件类型' }
  }

  if (
    !isGenericMimeType(mimeType) &&
    !(FILE_MIME_TYPES[extension]?.includes(mimeType) ?? false)
  ) {
    return { ok: false, reason: '文件类型与扩展名不匹配' }
  }

  if (file.size > MAX_FILE_SIZE) {
    return { ok: false, reason: '文件大小不能超过 10 MB' }
  }

  return { ok: true, type: 'file' }
}

function buildConversationTitle(
  content: string,
  attachments: ChatAttachment[],
): string {
  const base = content.trim() || attachments[0]?.name || '新对话'
  const normalized = base.replace(/\s+/g, ' ').trim()
  const characters = Array.from(normalized)

  if (characters.length <= TITLE_MAX_LENGTH) return normalized
  return `${characters.slice(0, TITLE_MAX_LENGTH).join('')}…`
}

/**
 * 最后一条消息可重新生成的条件：
 * 1. 最后一条是 assistant；
 * 2. 它前面至少存在一条 user。
 * canRegenerate 与 regenerateLast 共用同一判定，避免规则分叉。
 */
function findRegeneratableIndex(conversation: Conversation): number {
  const lastIndex = conversation.messages.length - 1
  const lastMessage = conversation.messages[lastIndex]
  if (!lastMessage || lastMessage.role !== 'assistant') return -1

  const hasUserBefore = conversation.messages
    .slice(0, lastIndex)
    .some((message) => message.role === 'user')
  return hasUserBefore ? lastIndex : -1
}

function buildHistory(
  conversation: Conversation,
  excludedMessageId: string,
): ChatHistoryMessage[] {
  return conversation.messages
    .filter((message) => message.id !== excludedMessageId)
    .filter((message) => !(message.role === 'assistant' && message.content.trim() === ''))
    .map((message) => ({
      role: message.role,
      content: message.content,
      attachments: message.attachments.map((attachment) => ({ ...attachment })),
    }))
}

export const useChatStore = defineStore('chat', () => {
  const conversations = ref<Conversation[]>([])
  const activeConversationId = ref<string | null>(null)
  const streamingByConversation = ref<Record<string, StreamingState>>({})
  const draftsByConversation = ref<Record<string, ConversationDraft>>({})
  const persistenceStatus = ref<PersistenceStatus>('idle')
  const persistenceError = ref<string | null>(null)
  const persistenceLoadStatus = ref<PersistenceLoadStatus>('empty')
  const persistenceWarning = ref<string | null>(null)
  const persistenceProtected = ref(false)

  let runCounter = 0
  const streamRuntimes = new Map<string, StreamRuntime>()
  const revokedUrls = new Set<string>()
  let lastPersistAt = 0
  let persistenceDirty = false
  let persistTimer: number | null = null

  const activeDraftKey = computed(
    () => activeConversationId.value ?? PENDING_CONVERSATION_DRAFT_KEY,
  )

  function ensureDraft(key = activeDraftKey.value): ConversationDraft {
    if (!draftsByConversation.value[key]) {
      draftsByConversation.value = {
        ...draftsByConversation.value,
        [key]: {
          text: '',
          attachments: [],
          rejections: [],
        },
      }
    }
    return draftsByConversation.value[key]!
  }

  const draftText = computed<string>({
    get: () =>
      draftsByConversation.value[activeDraftKey.value]?.text ?? '',
    set: (value) => {
      ensureDraft().text = value
    },
  })

  const draftAttachments = computed(
    () =>
      draftsByConversation.value[activeDraftKey.value]?.attachments ?? [],
  )

  const attachmentRejections = computed(
    () =>
      draftsByConversation.value[activeDraftKey.value]?.rejections ?? [],
  )

  const activeConversation = computed(
    () =>
      conversations.value.find(
        (conversation) => conversation.id === activeConversationId.value,
      ) ?? null,
  )

  const activeMessages = computed(() => activeConversation.value?.messages ?? [])

  const activeStreaming = computed(() => {
    const conversationId = activeConversationId.value
    return conversationId
      ? streamingByConversation.value[conversationId] ?? null
      : null
  })

  const isStreaming = computed(() => activeStreaming.value !== null)

  const streamingConversationIds = computed(() =>
    Object.keys(streamingByConversation.value),
  )

  const backgroundStreamCount = computed(
    () =>
      streamingConversationIds.value.filter(
        (conversationId) => conversationId !== activeConversationId.value,
      ).length,
  )

  const sortedConversations = computed(() =>
    conversations.value
      .map((conversation, index) => ({ conversation, index }))
      .sort(
        (left, right) =>
          right.conversation.updatedAt - left.conversation.updatedAt ||
          left.index - right.index,
      )
      .map(({ conversation }) => conversation),
  )

  const canRegenerate = computed(() => {
    if (activeStreaming.value) return false
    const conversation = activeConversation.value
    return conversation
      ? findRegeneratableIndex(conversation) !== -1
      : false
  })

  function clearScheduledPersistence() {
    if (persistTimer === null) return
    window.clearTimeout(persistTimer)
    persistTimer = null
  }

  function markPersistenceDirty() {
    persistenceDirty = true
    if (persistenceStatus.value !== 'error') {
      persistenceStatus.value = 'saving'
    }
  }

  function persistNow() {
    if (persistenceProtected.value || !persistenceDirty) return
    clearScheduledPersistence()

    try {
      const state = serializeChatState(
        conversations.value,
        activeConversationId.value,
      )
      const result = saveChatState(state)
      lastPersistAt = Date.now()

      if (result.ok) {
        persistenceDirty = false
        persistenceStatus.value = 'saved'
        persistenceError.value = null
        return
      }

      persistenceStatus.value = 'error'
      persistenceError.value = result.error
    } catch (error) {
      lastPersistAt = Date.now()
      persistenceStatus.value = 'error'
      persistenceError.value =
        error instanceof Error ? error.message : '保存聊天记录失败'
    }
  }

  function schedulePersistenceFlush() {
    if (
      persistenceProtected.value ||
      persistenceStatus.value === 'error' ||
      persistTimer !== null
    ) {
      return
    }

    const delay = Math.max(
      0,
      PERSIST_THROTTLE_MS - (Date.now() - lastPersistAt),
    )
    persistTimer = window.setTimeout(() => {
      persistTimer = null
      if (persistenceDirty) persistNow()
    }, delay)
  }

  function flushPersistence() {
    persistNow()
  }

  function resetPersistenceProtection() {
    if (!persistenceProtected.value) return

    persistenceProtected.value = false
    persistenceLoadStatus.value = 'loaded'
    persistenceWarning.value = null
    persistenceStatus.value = 'idle'
    persistenceError.value = null
    markPersistenceDirty()
    persistNow()
  }

  function hydrateFromPersistence() {
    const {
      state,
      status,
      error,
      warning,
      protected: isProtected,
    } = loadChatState()

    persistenceLoadStatus.value = status
    persistenceWarning.value = warning
    persistenceProtected.value = isProtected
    persistenceError.value = error
    persistenceStatus.value = error ? 'error' : 'idle'

    if (!state) return

    const restored: Conversation[] = state.conversations.map((conversation) => ({
      id: conversation.id,
      title: conversation.title,
      createdAt: conversation.createdAt,
      updatedAt: conversation.updatedAt,
      messages: conversation.messages.map((message): ChatMessage => {
        const status: MessageStatus =
          message.status === 'pending' || message.status === 'streaming'
            ? 'stopped'
            : message.status

        return {
          id: message.id,
          role: message.role,
          content: message.content,
          status,
          createdAt: message.createdAt,
          attachments: message.attachments.map(
            (attachment): ChatAttachment => ({
              id: attachment.id,
              name: attachment.name,
              type: attachment.type,
              mimeType: attachment.mimeType,
              size: attachment.size,
              status: 'ready',
            }),
          ),
          ...(message.errorMessage
            ? { errorMessage: message.errorMessage }
            : {}),
        }
      }),
    }))

    conversations.value = restored
    const storedActive = state.activeConversationId
    activeConversationId.value =
      storedActive &&
      restored.some((conversation) => conversation.id === storedActive)
        ? storedActive
        : restored[0]?.id ?? null
  }

  function findConversation(id: string): Conversation | undefined {
    return conversations.value.find((conversation) => conversation.id === id)
  }

  function findMessage(
    conversationId: string,
    messageId: string,
  ): ChatMessage | undefined {
    return findConversation(conversationId)?.messages.find(
      (message) => message.id === messageId,
    )
  }

  function revokeAttachment(attachment: ChatAttachment) {
    if (attachment.type !== 'image' || !attachment.url) return
    if (!attachment.url.startsWith('blob:')) return
    if (revokedUrls.has(attachment.url)) return

    URL.revokeObjectURL(attachment.url)
    revokedUrls.add(attachment.url)
  }

  function revokeAttachments(attachments: ChatAttachment[]) {
    for (const attachment of attachments) {
      revokeAttachment(attachment)
    }
  }

  function clearAttachmentRejections() {
    const draft = draftsByConversation.value[activeDraftKey.value]
    if (draft) draft.rejections = []
  }

  function addDraftAttachments(files: File[]): AttachmentRejection[] {
    const draft = ensureDraft()
    draft.rejections = []
    const rejections: AttachmentRejection[] = []
    const remainingSlots = Math.max(
      0,
      MAX_ATTACHMENTS - draft.attachments.length,
    )
    let accepted = 0

    for (const file of files) {
      if (accepted >= remainingSlots) {
        rejections.push({
          fileName: file.name,
          reason: `单条消息最多 ${MAX_ATTACHMENTS} 个附件`,
        })
        continue
      }

      const validation = validateAttachment(file)
      if (!validation.ok) {
        rejections.push({ fileName: file.name, reason: validation.reason })
        continue
      }

      let url: string | undefined
      if (validation.type === 'image') {
        try {
          url = URL.createObjectURL(file)
        } catch {
          rejections.push({ fileName: file.name, reason: '无法创建图片预览' })
          continue
        }
      }

      draft.attachments.push({
        id: createId('att'),
        name: file.name,
        type: validation.type,
        mimeType: file.type || 'application/octet-stream',
        size: file.size,
        url,
        status: 'ready',
      })
      accepted += 1
    }

    draft.rejections = rejections
    return rejections
  }

  function removeDraftAttachment(id: string) {
    const draft = draftsByConversation.value[activeDraftKey.value]
    if (!draft) return

    const index = draft.attachments.findIndex(
      (attachment) => attachment.id === id,
    )
    if (index === -1) return

    const [removed] = draft.attachments.splice(index, 1)
    if (removed) revokeAttachment(removed)
  }

  function clearDraftAttachments() {
    const draft = draftsByConversation.value[activeDraftKey.value]
    if (!draft) return

    revokeAttachments(draft.attachments)
    draft.attachments = []
    draft.rejections = []
  }

  function clearDraft() {
    const draft = draftsByConversation.value[activeDraftKey.value]
    if (!draft) return

    draft.text = ''
    revokeAttachments(draft.attachments)
    draft.attachments = []
    draft.rejections = []
  }

  function discardDraftForConversation(conversationId: string) {
    const draft = draftsByConversation.value[conversationId]
    if (!draft) return

    revokeAttachments(draft.attachments)
    const next = { ...draftsByConversation.value }
    delete next[conversationId]
    draftsByConversation.value = next
  }

  function clearAllDrafts() {
    for (const draft of Object.values(draftsByConversation.value)) {
      revokeAttachments(draft.attachments)
    }
    draftsByConversation.value = {}
  }

  function migratePendingDraft(conversationId: string) {
    const pendingDraft =
      draftsByConversation.value[PENDING_CONVERSATION_DRAFT_KEY]
    if (!pendingDraft) return

    const next = {
      ...draftsByConversation.value,
      [conversationId]: pendingDraft,
    }
    delete next[PENDING_CONVERSATION_DRAFT_KEY]
    draftsByConversation.value = next
  }

  function isCurrentRun(conversationId: string, runId: number): boolean {
    return streamRuntimes.get(conversationId)?.runId === runId
  }

  function setStreamingState(state: StreamingState) {
    streamingByConversation.value = {
      ...streamingByConversation.value,
      [state.conversationId]: state,
    }
  }

  function removeStreamingState(conversationId: string, runId?: number) {
    const current = streamingByConversation.value[conversationId]
    if (!current || (runId !== undefined && current.runId !== runId)) return

    const next = { ...streamingByConversation.value }
    delete next[conversationId]
    streamingByConversation.value = next
  }

  function stopConversationRun(conversationId: string): boolean {
    const snapshot = streamingByConversation.value[conversationId]
    const runtime = streamRuntimes.get(conversationId)
    if (!snapshot || !runtime) return false

    streamRuntimes.delete(conversationId)
    removeStreamingState(conversationId, snapshot.runId)

    const message = findMessage(conversationId, snapshot.messageId)
    if (
      message &&
      (message.status === 'pending' || message.status === 'streaming')
    ) {
      message.status = 'stopped'
    }

    runtime.controller.abort()
    return true
  }

  function stopGeneration(conversationId = activeConversationId.value) {
    if (!conversationId) return
    if (!stopConversationRun(conversationId)) return

    markPersistenceDirty()
    persistNow()
  }

  function stopAllGenerations() {
    let stoppedAny = false
    for (const conversationId of Object.keys(streamingByConversation.value)) {
      if (stopConversationRun(conversationId)) stoppedAny = true
    }

    if (stoppedAny) {
      markPersistenceDirty()
      persistNow()
    }
  }

  function startStream(
    conversationId: string,
    messageId: string,
    history: ChatHistoryMessage[],
  ) {
    const runId = ++runCounter
    const controller = new AbortController()

    streamRuntimes.set(conversationId, { runId, controller })
    setStreamingState({ conversationId, messageId, runId })

    const handleDelta = (delta: string) => {
      if (!isCurrentRun(conversationId, runId)) return

      const conversation = findConversation(conversationId)
      if (!conversation) return

      const message = conversation.messages.find((item) => item.id === messageId)
      if (!message) return

      if (message.status === 'pending') message.status = 'streaming'
      message.content += delta
      conversation.updatedAt = Date.now()
      markPersistenceDirty()
      schedulePersistenceFlush()
    }

    let task: Promise<void>
    try {
      task = chatService.streamChat({
        messages: history,
        signal: controller.signal,
        onDelta: handleDelta,
      })
    } catch (error) {
      task = Promise.reject(error)
    }

    void task
      .then(() => {
        if (!isCurrentRun(conversationId, runId)) return

        const message = findMessage(conversationId, messageId)
        if (!message) return
        message.status = 'done'

        const conversation = findConversation(conversationId)
        if (conversation) conversation.updatedAt = Date.now()
        markPersistenceDirty()
        persistNow()
      })
      .catch((error: unknown) => {
        if (!isCurrentRun(conversationId, runId)) return

        const message = findMessage(conversationId, messageId)
        if (!message) return

        if (controller.signal.aborted || isAbortError(error)) {
          message.status = 'stopped'
          markPersistenceDirty()
          persistNow()
          return
        }

        message.status = 'error'
        message.errorMessage =
          error instanceof Error ? error.message : '生成失败，请稍后重试。'
        markPersistenceDirty()
        persistNow()
      })
      .finally(() => {
        if (!isCurrentRun(conversationId, runId)) return

        streamRuntimes.delete(conversationId)
        removeStreamingState(conversationId, runId)
      })
  }

  function ensureActiveConversation(): Conversation {
    const current = activeConversation.value
    if (current) return current

    const now = Date.now()
    const conversation: Conversation = {
      id: createId('conv'),
      title: '新对话',
      messages: [],
      createdAt: now,
      updatedAt: now,
    }
    conversations.value.unshift(conversation)
    migratePendingDraft(conversation.id)
    activeConversationId.value = conversation.id
    return conversation
  }

  function createConversation(): string {
    const now = Date.now()
    const conversation: Conversation = {
      id: createId('conv'),
      title: '新对话',
      messages: [],
      createdAt: now,
      updatedAt: now,
    }

    conversations.value.unshift(conversation)
    if (activeConversationId.value === null) {
      migratePendingDraft(conversation.id)
    }
    activeConversationId.value = conversation.id
    markPersistenceDirty()
    persistNow()
    return conversation.id
  }

  function openNewConversation(): string {
    const emptyConversation = sortedConversations.value.find(
      (conversation) => conversation.messages.length === 0,
    )
    if (emptyConversation) {
      selectConversation(emptyConversation.id)
      return emptyConversation.id
    }

    return createConversation()
  }

  function selectConversation(id: string) {
    if (!findConversation(id)) return
    if (activeConversationId.value === id) return

    // 普通切换只改变当前会话，不中断后台生成。
    // 流式回调始终按 conversationId / messageId 写入原会话，不会污染当前会话。
    activeConversationId.value = id
    markPersistenceDirty()
    persistNow()
  }

  function deleteConversation(id: string) {
    const index = conversations.value.findIndex(
      (conversation) => conversation.id === id,
    )
    if (index === -1) return

    const conversation = conversations.value[index]
    if (!conversation) return

    const deletingActive = activeConversationId.value === id
    // 只停止被删除会话自己的任务，其他后台生成继续运行。
    stopConversationRun(id)

    revokeAttachments(
      conversation.messages.flatMap((message) => message.attachments),
    )
    discardDraftForConversation(id)
    conversations.value.splice(index, 1)

    if (deletingActive) {
      const next =
        conversations.value[Math.min(index, conversations.value.length - 1)] ??
        null
      activeConversationId.value = next?.id ?? null
    }

    markPersistenceDirty()
    persistNow()
  }

  function sendMessage(
    rawText: string,
    options: SendMessageOptions = {},
  ): boolean {
    if (activeStreaming.value) return false

    const content = rawText.trim()
    const consumeDraft = options.consumeDraft !== false
    const attachments = consumeDraft ? draftAttachments.value.slice() : []
    if (!content && attachments.length === 0) return false

    const conversation = ensureActiveConversation()
    const now = Date.now()
    const userMessage: ChatMessage = {
      id: createId('msg'),
      role: 'user',
      content,
      status: 'done',
      createdAt: now,
      attachments,
    }

    const isFirstMessage = conversation.messages.length === 0
    conversation.messages.push(userMessage)
    if (isFirstMessage) {
      conversation.title = buildConversationTitle(content, attachments)
    }
    conversation.updatedAt = now

    if (consumeDraft) {
      // 所有权转移：草稿清空但不 revoke，消息继续持有图片 URL
      const draft = draftsByConversation.value[conversation.id]
      if (draft) {
        draft.text = ''
        draft.attachments = []
        draft.rejections = []
      }
    }

    const assistantMessage: ChatMessage = {
      id: createId('msg'),
      role: 'assistant',
      content: '',
      status: 'pending',
      createdAt: now + 1,
      attachments: [],
    }
    conversation.messages.push(assistantMessage)
    conversation.updatedAt = now

    const history = buildHistory(conversation, assistantMessage.id)
    startStream(conversation.id, assistantMessage.id, history)
    markPersistenceDirty()
    persistNow()
    return true
  }

  function regenerateLast(): boolean {
    if (activeStreaming.value) return false

    const conversation = activeConversation.value
    if (!conversation) return false

    const lastIndex = findRegeneratableIndex(conversation)
    if (lastIndex === -1) return false

    const lastMessage = conversation.messages[lastIndex]
    if (!lastMessage) return false

    revokeAttachments(lastMessage.attachments)
    conversation.messages.splice(lastIndex, 1)

    const now = Date.now()
    const assistantMessage: ChatMessage = {
      id: createId('msg'),
      role: 'assistant',
      content: '',
      status: 'pending',
      createdAt: now,
      attachments: [],
    }
    conversation.messages.push(assistantMessage)
    conversation.updatedAt = now

    const history = buildHistory(conversation, assistantMessage.id)
    startStream(conversation.id, assistantMessage.id, history)
    markPersistenceDirty()
    persistNow()
    return true
  }

  function disposeStoreResources() {
    for (const runtime of streamRuntimes.values()) {
      runtime.controller.abort()
    }
    streamRuntimes.clear()
    streamingByConversation.value = {}
    clearAllDrafts()
    clearScheduledPersistence()
  }

  hydrateFromPersistence()
  onScopeDispose(disposeStoreResources)

  return {
    conversations,
    activeConversationId,
    streaming: activeStreaming,
    streamingByConversation,
    streamingConversationIds,
    backgroundStreamCount,
    isStreaming,
    activeConversation,
    activeMessages,
    sortedConversations,
    canRegenerate,
    draftText,
    draftAttachments,
    attachmentRejections,
    persistenceStatus,
    persistenceError,
    persistenceLoadStatus,
    persistenceWarning,
    persistenceProtected,
    flushPersistence,
    resetPersistenceProtection,
    createConversation,
    openNewConversation,
    selectConversation,
    deleteConversation,
    sendMessage,
    stopGeneration,
    stopAllGenerations,
    regenerateLast,
    addDraftAttachments,
    removeDraftAttachment,
    clearDraft,
    clearAllDrafts,
    clearDraftAttachments,
    clearAttachmentRejections,
  }
})
