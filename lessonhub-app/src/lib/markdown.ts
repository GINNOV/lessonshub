import { marked, type MarkedOptions } from 'marked'
import sanitizeHtml from 'sanitize-html'

const htmlPolicy: sanitizeHtml.IOptions = {
  allowedTags: [...sanitizeHtml.defaults.allowedTags, 'img', 'del', 'details', 'summary'],
  allowedAttributes: {
    a: ['href', 'title'],
    img: ['src', 'alt', 'title', 'loading'],
    code: ['class'],
    ol: ['start'],
    th: ['align'],
    td: ['align'],
  },
  allowedSchemes: ['http', 'https', 'mailto'],
  allowedSchemesByTag: { img: ['http', 'https'] },
  allowProtocolRelative: false,
}

function markdownOptions(options?: MarkedOptions<string, string>) {
  return { gfm: true, breaks: true, ...options, async: false as const }
}

export function renderMarkdown(markdown: string, options?: MarkedOptions<string, string>) {
  return sanitizeHtml(marked.parse(markdown, markdownOptions(options)), htmlPolicy)
}

export function renderInlineMarkdown(markdown: string, options?: MarkedOptions<string, string>) {
  return sanitizeHtml(marked.parseInline(markdown, markdownOptions(options)), htmlPolicy)
}
