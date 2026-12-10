import MarkdownIt from 'markdown-it'
import hljs from 'highlight.js/lib/core'
import bash from 'highlight.js/lib/languages/bash'
import css from 'highlight.js/lib/languages/css'
import java from 'highlight.js/lib/languages/java'
import javascript from 'highlight.js/lib/languages/javascript'
import json from 'highlight.js/lib/languages/json'
import markdown from 'highlight.js/lib/languages/markdown'
import python from 'highlight.js/lib/languages/python'
import sql from 'highlight.js/lib/languages/sql'
import typescript from 'highlight.js/lib/languages/typescript'
import xml from 'highlight.js/lib/languages/xml'

export interface RenderMarkdownOptions {
  /** 流式期间关闭高亮，生成结束后再执行完整高亮。 */
  highlight?: boolean
}

interface RenderEnvironment {
  highlightCode: boolean
}

const LANGUAGE_ALIASES: Record<string, string> = {
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  htm: 'html',
  xhtml: 'html',
  svg: 'xml',
  sh: 'shell',
  zsh: 'shell',
  py: 'python',
  md: 'markdown',
}

const LANGUAGE_LABELS: Record<string, string> = {
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  html: 'HTML',
  xml: 'XML',
  css: 'CSS',
  json: 'JSON',
  bash: 'Bash',
  shell: 'Shell',
  python: 'Python',
  java: 'Java',
  sql: 'SQL',
  markdown: 'Markdown',
}

const ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

hljs.registerLanguage('javascript', javascript)
hljs.registerLanguage('typescript', typescript)
hljs.registerLanguage('html', xml)
hljs.registerLanguage('xml', xml)
hljs.registerLanguage('css', css)
hljs.registerLanguage('json', json)
hljs.registerLanguage('bash', bash)
hljs.registerLanguage('shell', bash)
hljs.registerLanguage('python', python)
hljs.registerLanguage('java', java)
hljs.registerLanguage('sql', sql)
hljs.registerLanguage('markdown', markdown)

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ESCAPE_MAP[character] ?? character)
}

function isSafeUrl(url: string): boolean {
  if (!url) return false

  try {
    const parsed = new URL(url)
    return (
      parsed.protocol === 'http:' ||
      parsed.protocol === 'https:' ||
      parsed.protocol === 'mailto:'
    )
  } catch {
    return false
  }
}

function resolveLanguage(info: string): { name: string | null; label: string } {
  const token = (info.trim().split(/\s+/)[0] ?? '').toLowerCase()
  if (!token) return { name: null, label: '纯文本' }

  const name = LANGUAGE_ALIASES[token] ?? token
  if (!hljs.getLanguage(name)) {
    return { name: null, label: token.slice(0, 32) }
  }

  return {
    name,
    label: LANGUAGE_LABELS[token] ?? LANGUAGE_LABELS[name] ?? token,
  }
}

function createMarkdown() {
  const md = new MarkdownIt({
    html: false,
    linkify: false,
    typographer: false,
  })

  // 只允许明确的三种协议；markdown-it 在生成 link token 前调用此函数。
  md.validateLink = isSafeUrl

  // validateLink 失败时 markdown-it 仍会生成 href="" 的链接。
  // 在渲染前把这些 token 降级为 span，避免出现空链接或任何残留属性。
  md.core.ruler.push('sanitize_links', (state) => {
    for (const token of state.tokens) {
      if (token.type !== 'inline' || !token.children) continue

      const unsafeLinkStack: boolean[] = []
      for (const child of token.children) {
        if (child.type === 'link_open') {
          const href = child.attrGet('href')
          const unsafe = !isSafeUrl(typeof href === 'string' ? href : '')
          unsafeLinkStack.push(unsafe)
          if (unsafe) {
            child.tag = 'span'
            child.attrs = []
          }
        } else if (child.type === 'link_close') {
          if (unsafeLinkStack.pop()) {
            child.tag = 'span'
            child.attrs = []
          }
        }
      }
    }
  })

  md.renderer.rules.fence = (tokens, idx, _options, env) => {
    const token = tokens[idx]
    if (!token) return ''

    const { name, label } = resolveLanguage(token.info)
    const highlightCode = (env as RenderEnvironment | undefined)?.highlightCode !== false
    let codeHtml: string

    if (highlightCode && name) {
      try {
        codeHtml = hljs.highlight(token.content, {
          language: name,
          ignoreIllegals: true,
        }).value
      } catch {
        codeHtml = escapeHtml(token.content)
      }
    } else {
      codeHtml = escapeHtml(token.content)
    }

    const codeClass = name ? `hljs language-${name}` : 'hljs'

    return [
      '<div class="code-block">',
      '<div class="code-block-header">',
      `<span class="code-block-lang">${escapeHtml(label)}</span>`,
      '<button type="button" class="code-copy-btn" data-code-copy aria-label="复制代码" title="复制代码"><span class="code-copy-label">复制</span></button>',
      '</div>',
      `<pre><code class="${codeClass}">${codeHtml}</code></pre>`,
      '</div>',
    ].join('')
  }

  md.renderer.rules.table_open = () => '<div class="table-wrap"><table>\n'
  md.renderer.rules.table_close = () => '</table></div>\n'

  const defaultLinkOpen = md.renderer.rules.link_open

  md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
    const token = tokens[idx]

    if (token?.tag === 'a') {
      const href = token.attrGet('href')
      token.attrSet('rel', 'noopener noreferrer')

      try {
        const protocol = new URL(typeof href === 'string' ? href : '').protocol
        if (protocol === 'http:' || protocol === 'https:') {
          token.attrSet('target', '_blank')
        }
      } catch {
        // 无效地址不会进入这里；保留防御性兜底。
      }
    }

    return defaultLinkOpen
      ? defaultLinkOpen(tokens, idx, options, env, self)
      : self.renderToken(tokens, idx, options)
  }

  return md
}

const md = createMarkdown()

/**
 * 纯渲染职责：不依赖 Pinia，不修改消息数据，不处理滚动。
 */
export function useMarkdown() {
  function renderMarkdown(
    content: string,
    options: RenderMarkdownOptions = {},
  ): string {
    return md.render(content, {
      highlightCode: options.highlight !== false,
    })
  }

  return { renderMarkdown }
}
