import { describe, expect, it } from 'vitest'
import { useMarkdown } from './useMarkdown'

const { renderMarkdown } = useMarkdown()

describe('useMarkdown', () => {
  it('渲染标题、段落、列表、强调与删除线', () => {
    const html = renderMarkdown(
      [
        '# 标题',
        '',
        '普通段落，包含 **粗体**、*斜体* 和 ~~删除线~~。',
        '',
        '- 第一项',
        '- 第二项',
      ].join('\n'),
    )

    expect(html).toContain('<h1>标题</h1>')
    expect(html).toContain('<strong>粗体</strong>')
    expect(html).toContain('<em>斜体</em>')
    expect(html).toContain('<s>删除线</s>')
    expect(html).toContain('<ul>')
    expect(html).toContain('<li>第一项</li>')
  })

  it('渲染表格并包裹横向滚动容器', () => {
    const html = renderMarkdown(
      ['| API | 作用 |', '| --- | --- |', '| ref | 基础响应式 |'].join('\n'),
    )

    expect(html).toContain('<div class="table-wrap"><table>')
    expect(html).toContain('<th>API</th>')
    expect(html).toContain('<td>ref</td>')
    expect(html).toContain('</table></div>')
  })

  it('渲染代码块、语言标签、复制按钮与语法高亮', () => {
    const html = renderMarkdown('```js\nconst count = 1\n```')

    expect(html).toContain('class="code-block"')
    expect(html).toContain('data-code-copy')
    expect(html).toContain('>JavaScript<')
    expect(html).toContain('hljs-keyword')
    expect(html).toContain('count =')
    expect(html).toContain('hljs-number')
  })

  it('未知语言与无语言代码安全降级并保留原文', () => {
    const unknown = renderMarkdown('```unknown\n<tag>alert(1)</tag>\n```')
    expect(unknown).toContain('&lt;tag&gt;alert(1)&lt;/tag&gt;')
    expect(unknown).toContain('>unknown<')
    expect(unknown).not.toContain('hljs-keyword')

    const plain = renderMarkdown('```\nplain <text>\n```')
    expect(plain).toContain('>纯文本<')
    expect(plain).toContain('plain &lt;text&gt;')

    const maliciousInfo = renderMarkdown(
      '```<img src=x onerror=alert(1)>\nconst safe = 1\n```',
    )
    expect(maliciousInfo).not.toContain('<img')
    expect(maliciousInfo).toContain('&lt;img')
    expect(maliciousInfo).toContain('const safe = 1')
  })

  it('流式期间跳过高亮，但保留代码原文', () => {
    const html = renderMarkdown('```js\nconst count = 1\n```', {
      highlight: false,
    })

    expect(html).toContain('const count = 1')
    expect(html).not.toContain('hljs-keyword')
  })

  it('原始 HTML 不会作为可执行 DOM 插入', () => {
    const script = renderMarkdown('<script>alert(1)</script>')
    expect(script).not.toContain('<script>')
    expect(script).toContain('&lt;script&gt;')

    const image = renderMarkdown('<img src=x onerror=alert(1)>')
    expect(image).not.toContain('<img')
    expect(image).toContain('&lt;img')
  })

  it('拒绝 javascript 与 data 等危险协议链接', () => {
    const javascriptLink = renderMarkdown('[危险链接](javascript:alert(1))')
    expect(javascriptLink).not.toContain('<a')
    expect(javascriptLink).not.toContain('href=')
    expect(javascriptLink).toContain('危险链接')

    const dataLink = renderMarkdown(
      '[data 链接](data:text/html,<script>alert(1)</script>)',
    )
    expect(dataLink).not.toContain('<a')

    const vbscriptLink = renderMarkdown('[vb 链接](vbscript:alert(1))')
    expect(vbscriptLink).not.toContain('<a')
  })

  it('保留 HTTPS 链接并添加安全外链属性', () => {
    const html = renderMarkdown('[Vue](https://vuejs.org)')

    expect(html).toContain('href="https://vuejs.org"')
    expect(html).toContain('target="_blank"')
    expect(html).toContain('rel="noopener noreferrer"')
  })
})
