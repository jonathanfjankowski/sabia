import { memo, useEffect, useMemo, useState } from 'react'
import { marked } from 'marked'
import DOMPurify from 'dompurify'
import hljs from 'highlight.js'
import { ExternalLink, X } from 'lucide-react'
import { cn } from '@/lib/utils'

marked.setOptions({
  breaks: true,
  gfm: true,
})

// Configura highlight no renderer do marked
const renderer = new marked.Renderer()
renderer.code = (params: { text: string; lang?: string; escaped?: boolean }) => {
  const { text: code, lang } = params
  const language = lang && hljs.getLanguage(lang) ? lang : 'plaintext'
  try {
    const highlighted = hljs.highlight(code, { language }).value
    return `<pre><code class="hljs language-${language}">${highlighted}</code></pre>`
  } catch {
    const escaped = code
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
    return `<pre><code class="hljs">${escaped}</code></pre>`
  }
}
marked.use({ renderer })

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A') {
    node.setAttribute('target', '_blank')
    node.setAttribute('rel', 'noopener noreferrer')
  }
})

interface MarkdownRendererProps {
  content: string
  className?: string
}

export const MarkdownRenderer = memo(function MarkdownRenderer({ content, className }: MarkdownRendererProps) {
  const [previewImage, setPreviewImage] = useState<{ src: string; alt?: string } | null>(null)

  const html = useMemo(() => {
    const raw = marked.parse(content ?? '', { async: false }) as string
    return DOMPurify.sanitize(raw, {
      ADD_ATTR: ['target', 'rel'],
    })
  }, [content])

  useEffect(() => {
    if (!previewImage) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPreviewImage(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [previewImage])

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null
    if (target?.tagName === 'IMG') {
      const img = target as HTMLImageElement
      if (img.src) {
        setPreviewImage({ src: img.src, alt: img.alt || undefined })
      }
    }
  }

  return (
    <>
      <div
        onClick={handleClick}
        className={cn('md-content', className)}
        dangerouslySetInnerHTML={{ __html: html }}
      />

      {previewImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          onClick={() => setPreviewImage(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="relative flex max-h-[92vh] max-w-[94vw] flex-col items-center gap-2"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex w-full items-center justify-end gap-2">
              <a
                href={previewImage.src}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-white/20"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Abrir original
              </a>
              <button
                type="button"
                onClick={() => setPreviewImage(null)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-white/10 text-white transition-colors hover:bg-white/20"
                aria-label="Fechar imagem"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <img
              src={previewImage.src}
              alt={previewImage.alt ?? 'Imagem'}
              className="max-h-[84vh] max-w-[92vw] rounded-lg border border-white/15 bg-background object-contain shadow-2xl"
            />
            {previewImage.alt && previewImage.alt !== 'Imagem' && (
              <p className="max-w-xl text-center text-xs text-white/80">{previewImage.alt}</p>
            )}
          </div>
        </div>
      )}
    </>
  )
})
