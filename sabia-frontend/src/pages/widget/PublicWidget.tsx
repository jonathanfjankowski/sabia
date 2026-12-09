import { useEffect, useRef, useState } from 'react'
import {
  MessageSquare,
  Send,
  Bot,
  PhoneCall,
  ExternalLink,
  RotateCcw,
  User,
} from 'lucide-react'
import { api } from '@/lib/api'
import type { WidgetSettings, BrandSettings, Message } from '@/types'
import { useBrandStore } from '@/stores/brand'
import { cn, formatTime } from '@/lib/utils'
import { MarkdownRenderer } from '@/components/common/MarkdownRenderer'
import { ConfidenceBadge } from '@/components/common/ConfidenceBadge'
import { Link } from 'react-router-dom'

function createSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `sess-${Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')}`
}

export function PublicWidget() {
  const brand = useBrandStore((s) => s.brand)

  const [settings, setSettings] = useState<WidgetSettings | null>(null)
  const [brandData, setBrandData] = useState<BrandSettings | null>(null)
  const [maintenance, setMaintenance] = useState(false)
  const [messages, setMessages] = useState<Message[]>([])
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [streamingText, setStreamingText] = useState('')
  const [conversationId, setConversationId] = useState<string>()
  const [sessionId, setSessionId] = useState<string>(createSessionId)
  const [transferring, setTransferring] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    api
      .get<WidgetSettings>('/widget/settings')
      .then((s) => {
        setSettings(s)
        if (s.maintenance_mode) setMaintenance(true)
      })
      .catch(() => {})
    api.get<BrandSettings>('/widget/brand').then(setBrandData).catch(() => {})
  }, [])

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }, [messages, streamingText, streaming])

  const resetConversation = () => {
    if (streaming) return
    setMessages([])
    setConversationId(undefined)
    setSessionId(createSessionId())
    setStreamingText('')
  }

  const send = async () => {
    if (!input.trim() || streaming) return
    const text = input.trim()
    setInput('')
    setMessages((prev) => [
      ...prev,
      {
        id: -Date.now(),
        conversation_id: conversationId ?? '',
        role: 'user',
        content: text,
        has_images: false,
        created_at: new Date().toISOString(),
      },
    ])
    setStreaming(true)
    setStreamingText('')

    const controller = new AbortController()
    const timeoutId = window.setTimeout(() => controller.abort(), 45_000)

    try {
      const res = await api.raw('/widget/chat', {
        method: 'POST',
        signal: controller.signal,
        body: JSON.stringify({
          message: text,
          conversation_id: conversationId,
          session_id: sessionId,
        }),
      })
      if (!res.ok) {
        let msg = 'Não foi possível enviar sua mensagem. Tente novamente.'
        try {
          const data = await res.json()
          if (data?.message) msg = data.message
        } catch {
          // corpo não-JSON
        }
        throw new Error(msg)
      }
      if (!res.body) throw new Error('Sem stream')

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let acc = ''
      let assistantMessage: Message | null = null
      let streamSources: Message['sources']
      let streamConfidence: number | undefined
      let streamConfidenceLevel: Message['confidence_level']

      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split(/\r?\n/)
        buffer = lines.pop() ?? ''

        for (const rawLine of lines) {
          const line = rawLine.trim()
          if (!line.startsWith('data:')) continue
          const payload = line.slice(5).trim()
          if (!payload || payload === '[DONE]') continue
          try {
            const parsed = JSON.parse(payload)
            if (typeof parsed === 'string') {
              acc += parsed
              setStreamingText(acc)
              continue
            }
            if (parsed.conversation_id && !conversationId) {
              setConversationId(parsed.conversation_id)
            }
            if (parsed.session_id && parsed.session_id !== sessionId) {
              setSessionId(parsed.session_id)
            }
            if (typeof parsed.text === 'string') {
              acc += parsed.text
              setStreamingText(acc)
            }
            if (parsed.sources) streamSources = parsed.sources
            if (typeof parsed.confidence === 'number') streamConfidence = parsed.confidence
            if (parsed.confidence_level) streamConfidenceLevel = parsed.confidence_level
            if (parsed.message) {
              assistantMessage = parsed.message as Message
            }
          } catch {
            // ignore parse errors
          }
        }
      }

      if (assistantMessage) {
        setMessages((prev) => [...prev, assistantMessage!])
      } else if (acc.trim()) {
        setMessages((prev) => [
          ...prev,
          {
            id: Date.now(),
            conversation_id: conversationId ?? '',
            role: 'assistant',
            content: acc,
            sources: streamSources,
            confidence: streamConfidence,
            confidence_level: streamConfidenceLevel,
            has_images: false,
            created_at: new Date().toISOString(),
          },
        ])
      } else {
        throw new Error('Nenhuma resposta recebida do assistente. Tente novamente.')
      }
    } catch (err) {
      const detail =
        err instanceof DOMException && err.name === 'AbortError'
          ? 'A resposta demorou mais que o esperado. Tente novamente.'
          : err instanceof Error && err.message
            ? err.message
            : 'Erro de conexão. Tente novamente.'
      setMessages((prev) => [
        ...prev,
        {
          id: Date.now(),
          conversation_id: conversationId ?? '',
          role: 'assistant',
          content: detail,
          has_images: false,
          created_at: new Date().toISOString(),
        },
      ])
    } finally {
      window.clearTimeout(timeoutId)
      setStreaming(false)
      setStreamingText('')
    }
  }

  const handleTransfer = async () => {
    if (!conversationId || transferring) return
    setTransferring(true)
    try {
      const result = await api.post<{ transferred: boolean; reason?: string; link?: string }>(
        `/widget/conversations/${conversationId}/transfer`,
        { session_id: sessionId }
      )
      if (result.transferred && result.link) {
        try {
          const parsed = new URL(result.link, window.location.origin)
          if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
            window.open(parsed.toString(), '_blank', 'noopener,noreferrer')
          }
        } catch {
          // ignore invalid URL
        }
      }
    } catch (err) {
      const detail =
        err instanceof Error && err.message
          ? err.message
          : 'Não foi possível falar com o suporte agora. Tente novamente.'
      setMessages((prev) => [
        ...prev,
        {
          id: Date.now(),
          conversation_id: conversationId ?? '',
          role: 'assistant',
          content: detail,
          has_images: false,
          created_at: new Date().toISOString(),
        },
      ])
    } finally {
      setTransferring(false)
    }
  }

  const appName = brandData?.app_name ?? brand.app_name
  const primaryColor = brandData?.primary_color ?? brand.primary_color
  const welcomeMessage =
    settings?.welcome_message ?? 'Olá! Como posso ajudar você hoje?'

  if (maintenance && settings) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6">
        <div className="max-w-md rounded-2xl border border-border bg-card p-8 text-center shadow-lg">
          <div
            className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full"
            style={{ background: `${primaryColor}20` }}
          >
            <MessageSquare className="h-6 w-6" style={{ color: primaryColor }} />
          </div>
          <h2 className="text-lg font-semibold">{appName}</h2>
          <p className="mt-3 text-sm text-muted-foreground">{settings.maintenance_message}</p>
        </div>
      </div>
    )
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background px-4 py-6 sm:px-6">
      <div className="w-full max-w-2xl overflow-hidden rounded-2xl border border-border bg-card shadow-lg">
        {/* Widget Header */}
        <div
          className="flex items-center justify-between px-5 py-4 text-white"
          style={{ background: primaryColor }}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/20 backdrop-blur-sm">
              <Bot className="h-5 w-5 text-white" />
            </div>
            <div className="min-w-0">
              <h1 className="truncate text-base font-semibold leading-tight">{appName}</h1>
              <div className="mt-0.5 flex items-center gap-1.5 text-xs text-white/90">
                <span className="h-2 w-2 rounded-full bg-emerald-300" />
                <span>Assistente Virtual · Online</span>
              </div>
            </div>
          </div>

          {messages.length > 0 && (
            <button
              type="button"
              onClick={resetConversation}
              disabled={streaming}
              title="Nova conversa"
              className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-2.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-white/25 disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Nova conversa</span>
            </button>
          )}
        </div>

        {/* Messages */}
        <div ref={scrollRef} className="h-[460px] space-y-4 overflow-y-auto p-5 bg-muted/20">
          {/* Welcome bubble */}
          <div className="flex items-start gap-2.5">
            <div
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white shadow-sm"
              style={{ background: primaryColor }}
            >
              <Bot className="h-4 w-4" />
            </div>
            <div className="max-w-[82%] rounded-2xl rounded-tl-sm border border-border bg-card px-4 py-3 text-sm shadow-sm">
              <MarkdownRenderer content={welcomeMessage} />
            </div>
          </div>

          {messages.map((m) => (
            <div
              key={m.id}
              className={cn('flex items-start gap-2.5', m.role === 'user' && 'flex-row-reverse')}
            >
              <div
                className={cn(
                  'flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-medium shadow-sm',
                  m.role === 'user' && 'bg-muted text-foreground border border-border',
                )}
                style={
                  m.role === 'assistant'
                    ? { background: primaryColor, color: 'white' }
                    : undefined
                }
              >
                {m.role === 'assistant' ? (
                  <Bot className="h-4 w-4" />
                ) : (
                  <User className="h-4 w-4" />
                )}
              </div>

              <div
                className={cn(
                  'max-w-[82%] rounded-2xl px-4 py-3 text-sm shadow-sm',
                  m.role === 'user'
                    ? 'rounded-tr-sm text-white'
                    : 'rounded-tl-sm border border-border bg-card',
                )}
                style={m.role === 'user' ? { background: primaryColor } : undefined}
              >
                {m.role === 'assistant' ? (
                  <MarkdownRenderer content={m.content} />
                ) : (
                  <p className="whitespace-pre-wrap leading-relaxed">{m.content}</p>
                )}

                {m.role === 'assistant' && m.sources && m.sources.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-border/60 pt-2">
                    {m.sources.slice(0, 3).map((s) => (
                      <span
                        key={s.article_id}
                        className="rounded-md bg-muted px-2 py-0.5 text-[11px] text-muted-foreground"
                      >
                        {s.title}
                      </span>
                    ))}
                  </div>
                )}

                {m.confidence_level && m.role === 'assistant' && (
                  <div className="mt-2 flex items-center justify-between gap-2 border-t border-border/60 pt-1.5">
                    <ConfidenceBadge level={m.confidence_level} score={m.confidence} />
                    <span className="text-[10px] text-muted-foreground">
                      {formatTime(m.created_at)}
                    </span>
                  </div>
                )}
              </div>
            </div>
          ))}

          {streaming && (
            <div className="flex items-start gap-2.5">
              <div
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white shadow-sm"
                style={{ background: primaryColor }}
              >
                <Bot className="h-4 w-4" />
              </div>
              <div className="max-w-[82%] rounded-2xl rounded-tl-sm border border-border bg-card px-4 py-3 text-sm shadow-sm">
                {streamingText ? <MarkdownRenderer content={streamingText} /> : <TypingDots />}
              </div>
            </div>
          )}
        </div>

        {/* Input / Footer */}
        <div className="border-t border-border bg-card p-3.5">
          {settings?.support_link && (
            <div className="mb-2.5 flex items-center justify-between px-1">
              <button
                onClick={handleTransfer}
                disabled={!conversationId || streaming || transferring}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline disabled:opacity-50"
              >
                <PhoneCall className="h-3.5 w-3.5" />
                {transferring ? 'Transferindo...' : 'Falar com humano'}
              </button>
              {settings.support_phone && (
                <a
                  href={`tel:${settings.support_phone}`}
                  className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                >
                  <ExternalLink className="h-3 w-3" />
                  {settings.support_phone}
                </a>
              )}
            </div>
          )}

          <div className="flex items-center gap-2">
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  send()
                }
              }}
              placeholder="Digite sua dúvida..."
              className="h-11 flex-1 rounded-xl border border-input bg-background px-4 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
              disabled={streaming}
            />
            <button
              onClick={send}
              disabled={!input.trim() || streaming}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-white shadow-sm transition-opacity hover:opacity-90 disabled:opacity-50"
              style={{ background: primaryColor }}
              aria-label="Enviar mensagem"
            >
              <Send className="h-4 w-4" />
            </button>
          </div>
          <div className="mt-2 px-1 text-center text-[11px] text-muted-foreground">
            Powered by {appName} · IA · RAG
          </div>
        </div>
      </div>

      <div className="mt-4 text-center">
        <Link to="/login" className="text-xs text-muted-foreground hover:text-foreground hover:underline">
          Acesso interno (gestor/operador)
        </Link>
      </div>
    </div>
  )
}

function TypingDots() {
  return (
    <span className="inline-flex items-center gap-1.5 py-1">
      <span className="h-2 w-2 animate-bounce rounded-full bg-primary/70 [animation-delay:-0.3s]" />
      <span className="h-2 w-2 animate-bounce rounded-full bg-primary/70 [animation-delay:-0.15s]" />
      <span className="h-2 w-2 animate-bounce rounded-full bg-primary/70" />
    </span>
  )
}
