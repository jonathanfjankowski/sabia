import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  Eye,
  Folder,
  FolderOpen,
  Layers,
  Search,
  SlidersHorizontal,
  ThumbsUp,
  X,
} from 'lucide-react'
import { api } from '@/lib/api'
import type { Article, Category } from '@/types'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState } from '@/components/common/EmptyState'
import { cn, formatRelativeTime } from '@/lib/utils'
import { toast } from '@/stores/toast'

interface CategoryNode {
  category: Category
  children: CategoryNode[]
  directCount: number
  totalCount: number
  depth: number
}

type SortMode = 'title' | 'views' | 'recent'
const PAGE_SIZE = 30

interface PaginatedArticles {
  data: Article[]
  current_page: number
  last_page: number
  total: number
  per_page: number
}

export function KnowledgeBase() {
  const [searchParams, setSearchParams] = useSearchParams()
  const qParam = searchParams.get('q') ?? ''
  const catParam = searchParams.get('category')

  const [search, setSearch] = useState(qParam)
  const [articles, setArticles] = useState<Article[]>([])
  const [totalAll, setTotalAll] = useState(0)
  const [currentTotal, setCurrentTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [lastPage, setLastPage] = useState(1)
  const [loadingMore, setLoadingMore] = useState(false)
  const [searchResults, setSearchResults] = useState<Article[] | null>(null)
  const [categories, setCategories] = useState<Category[]>([])
  const [loading, setLoading] = useState(true)
  const [searching, setSearching] = useState(false)
  const [activeCategory, setActiveCategory] = useState<number | null>(
    catParam ? Number(catParam) || null : null
  )
  const [expanded, setExpanded] = useState<Set<number>>(new Set())
  const [sortMode, setSortMode] = useState<SortMode>('title')
  const [mobileTreeOpen, setMobileTreeOpen] = useState(false)

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)

  // Carrega árvore de categorias (com contagem de ativos)
  useEffect(() => {
    api
      .get<Category[]>('/categories?active_only=1')
      .then((c) => setCategories(Array.isArray(c) ? c : []))
      .catch(() => {})
  }, [])

  // Carrega página 1 de artigos sempre que categoria ou ordenação mudar
  useEffect(() => {
    let cancelled = false
    setLoading(true)
    const params = new URLSearchParams({
      page: '1',
      per_page: String(PAGE_SIZE),
      include_children: '1',
      sort: sortMode,
    })
    if (activeCategory !== null) {
      params.set('category_id', String(activeCategory))
    }

    api
      .get<PaginatedArticles>(`/articles?${params.toString()}`)
      .then((resp) => {
        if (cancelled) return
        const rows = Array.isArray(resp?.data) ? resp.data : []
        const total = resp?.total ?? rows.length
        setArticles(rows)
        setPage(resp?.current_page ?? 1)
        setLastPage(resp?.last_page ?? 1)
        setCurrentTotal(total)
        if (activeCategory === null) {
          setTotalAll(total)
        }
      })
      .catch(() => {
        if (!cancelled) toast.error('Erro ao carregar a base de conhecimento')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [activeCategory, sortMode])

  // Se iniciou filtrado em uma categoria, busca o total geral de artigos ativos uma vez
  useEffect(() => {
    if (activeCategory !== null && totalAll === 0) {
      api
        .get<PaginatedArticles>('/articles?page=1&per_page=1')
        .then((resp) => {
          if (typeof resp?.total === 'number') setTotalAll(resp.total)
        })
        .catch(() => {})
    }
  }, [activeCategory, totalAll])

  const loadMore = async () => {
    if (loadingMore || page >= lastPage) return
    setLoadingMore(true)
    try {
      const nextPage = page + 1
      const params = new URLSearchParams({
        page: String(nextPage),
        per_page: String(PAGE_SIZE),
        include_children: '1',
        sort: sortMode,
      })
      if (activeCategory !== null) {
        params.set('category_id', String(activeCategory))
      }
      const resp = await api.get<PaginatedArticles>(`/articles?${params.toString()}`)
      const rows = Array.isArray(resp?.data) ? resp.data : []
      setArticles((prev) => [...prev, ...rows])
      setPage(resp?.current_page ?? nextPage)
      setLastPage(resp?.last_page ?? lastPage)
    } catch {
      toast.error('Erro ao carregar mais artigos')
    } finally {
      setLoadingMore(false)
    }
  }

  // Sync URL query params
  useEffect(() => {
    setSearch(qParam)
  }, [qParam])

  useEffect(() => {
    const parsed = catParam ? Number(catParam) || null : null
    setActiveCategory(parsed)
  }, [catParam])

  // Keyboard shortcut "/" to focus search
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.key === '/' &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA'
      ) {
        e.preventDefault()
        searchInputRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Build category maps, 3-level tree, descendant sets & breadcrumbs
  const { tree, categoryById, pathById, descendantsById } = useMemo(() => {
    const byId = new Map<number, Category>()
    for (const c of categories) byId.set(c.id, c)

    const directCounts = new Map<number, number>()
    for (const c of categories) {
      directCounts.set(c.id, c.articles_count ?? 0)
    }

    const childrenMap = new Map<number | null, Category[]>()
    for (const c of categories) {
      const pid = c.parent_id && byId.has(c.parent_id) ? c.parent_id : null
      const list = childrenMap.get(pid) ?? []
      list.push(c)
      childrenMap.set(pid, list)
    }

    const buildNode = (cat: Category, depth: number): CategoryNode | null => {
      const rawChildren = childrenMap.get(cat.id) ?? []
      const childNodes =
        depth < 3
          ? rawChildren
              .map((ch) => buildNode(ch, depth + 1))
              .filter((n): n is CategoryNode => n !== null)
          : []
      const direct = directCounts.get(cat.id) ?? 0
      const total = direct + childNodes.reduce((sum, ch) => sum + ch.totalCount, 0)
      if (total === 0 && childNodes.length === 0) return null
      return { category: cat, children: childNodes, directCount: direct, totalCount: total, depth }
    }

    const roots = (childrenMap.get(null) ?? [])
      .map((c) => buildNode(c, 1))
      .filter((n): n is CategoryNode => n !== null)

    const paths = new Map<number, Category[]>()
    for (const c of categories) {
      const trail: Category[] = []
      let curr: Category | undefined = c
      let guard = 0
      while (curr && guard++ < 5) {
        trail.unshift(curr)
        curr = curr.parent_id ? byId.get(curr.parent_id) : undefined
      }
      paths.set(c.id, trail)
    }

    const descMap = new Map<number, Set<number>>()
    const collectDesc = (node: CategoryNode): Set<number> => {
      const set = new Set<number>([node.category.id])
      for (const ch of node.children) {
        for (const id of collectDesc(ch)) set.add(id)
      }
      descMap.set(node.category.id, set)
      return set
    }
    for (const r of roots) collectDesc(r)

    return { tree: roots, categoryById: byId, pathById: paths, descendantsById: descMap }
  }, [categories])

  // Auto-expand ancestors of active category
  useEffect(() => {
    if (!activeCategory) return
    const trail = pathById.get(activeCategory)
    if (trail && trail.length > 1) {
      setExpanded((prev) => {
        const next = new Set(prev)
        for (let i = 0; i < trail.length - 1; i++) next.add(trail[i].id)
        return next
      })
    }
  }, [activeCategory, pathById])

  // API search with debounce
  useEffect(() => {
    const trimmed = qParam.trim()
    if (!trimmed) {
      setSearchResults(null)
      setSearching(false)
      return
    }

    setSearching(true)
    if (timerRef.current) clearTimeout(timerRef.current)

    timerRef.current = setTimeout(async () => {
      try {
        const res = await api.get<Article[]>('/search?q=' + encodeURIComponent(trimmed))
        setSearchResults(Array.isArray(res) ? res : [])
      } catch {
        toast.error('Erro ao buscar artigos')
      } finally {
        setSearching(false)
      }
    }, 280)

    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [qParam])

  const selectCategory = (id: number | null) => {
    setActiveCategory(id)
    setMobileTreeOpen(false)
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      if (id === null) next.delete('category')
      else next.set('category', String(id))
      return next
    })
  }

  const toggleExpand = (id: number, e: React.MouseEvent) => {
    e.stopPropagation()
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const handleSearchChange = (val: string) => {
    setSearch(val)
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      if (val.trim()) next.set('q', val)
      else next.delete('q')
      return next
    })
  }

  // Active node & its direct children for quick-drilldown pills
  const activeNode = useMemo(() => {
    if (!activeCategory) return null
    const findNode = (nodes: CategoryNode[]): CategoryNode | null => {
      for (const n of nodes) {
        if (n.category.id === activeCategory) return n
        const found = findNode(n.children)
        if (found) return found
      }
      return null
    }
    return findNode(tree)
  }, [activeCategory, tree])

  const activeBreadcrumb = activeCategory ? (pathById.get(activeCategory) ?? []) : []

  // Filtered + sorted articles (busca usa /search; listagem normal já vem paginada e ordenada da API)
  const filteredArticles = useMemo(() => {
    if (!qParam.trim()) {
      return articles
    }

    const source = searchResults ?? []
    const allowedCats = activeCategory ? descendantsById.get(activeCategory) : null

    const list = allowedCats
      ? source.filter((a) => a.category_id != null && allowedCats.has(a.category_id))
      : [...source]

    if (sortMode === 'title') {
      list.sort((a, b) => a.title.localeCompare(b.title, 'pt-BR'))
    } else if (sortMode === 'views') {
      list.sort((a, b) => b.views_count - a.views_count)
    } else if (sortMode === 'recent') {
      list.sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())
    }
    return list
  }, [qParam, searchResults, articles, activeCategory, descendantsById, sortMode])

  const visibleArticles = filteredArticles
  const hasMore = !qParam.trim() && page < lastPage
  const remainingCount = Math.max(0, currentTotal - articles.length)

  const renderTreeNode = (node: CategoryNode) => {
    const { category, children, totalCount, depth } = node
    const isSelected = activeCategory === category.id
    const isOpen = expanded.has(category.id)
    const hasChildren = children.length > 0

    return (
      <div key={category.id} className="select-none">
        <div
          onClick={() => {
            selectCategory(category.id)
            if (hasChildren && !isOpen) {
              setExpanded((prev) => new Set(prev).add(category.id))
            }
          }}
          className={cn(
            'group flex cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm transition-colors',
            isSelected
              ? 'bg-primary/10 font-medium text-primary'
              : 'text-foreground/80 hover:bg-muted/70 hover:text-foreground'
          )}
          style={{ paddingLeft: `${(depth - 1) * 14 + 8}px` }}
        >
          {hasChildren ? (
            <button
              type="button"
              onClick={(e) => toggleExpand(category.id, e)}
              className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
              aria-label={isOpen ? 'Recolher' : 'Expandir'}
            >
              {isOpen ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
            </button>
          ) : (
            <span className="h-4 w-4 shrink-0" />
          )}

          {hasChildren && isOpen ? (
            <FolderOpen
              className="h-3.5 w-3.5 shrink-0"
              style={{ color: category.color || '#6366f1' }}
            />
          ) : (
            <Folder
              className="h-3.5 w-3.5 shrink-0"
              style={{ color: category.color || '#6366f1' }}
            />
          )}

          <span className="min-w-0 flex-1 truncate">{category.name}</span>

          <span
            className={cn(
              'shrink-0 rounded-full px-1.5 py-0.5 text-[11px] tabular-nums',
              isSelected
                ? 'bg-primary/15 text-primary'
                : 'bg-muted text-muted-foreground'
            )}
          >
            {totalCount}
          </span>
        </div>

        {hasChildren && isOpen && (
          <div className="mt-0.5 space-y-0.5 border-l border-border/50 ml-3.5">
            {children.map((child) => renderTreeNode(child))}
          </div>
        )}
      </div>
    )
  }

  const sidebarContent = (
    <div className="space-y-1">
      <button
        type="button"
        onClick={() => selectCategory(null)}
        className={cn(
          'flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors',
          activeCategory === null
            ? 'bg-primary/10 text-primary'
            : 'text-foreground/80 hover:bg-muted/70 hover:text-foreground'
        )}
      >
        <Layers className="h-4 w-4 shrink-0" />
        <span className="flex-1 text-left">Todos os artigos</span>
        <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] tabular-nums text-muted-foreground">
          {totalAll}
        </span>
      </button>

      <div className="pt-2 space-y-0.5">
        {tree.map((node) => renderTreeNode(node))}
      </div>
    </div>
  )

  return (
    <div className="w-full space-y-5">
      {/* Header + Search */}
      <div className="rounded-xl border border-border/60 bg-card/60 p-4 sm:p-5">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
              Base de Conhecimento
            </h1>
            <p className="mt-0.5 text-sm text-muted-foreground">
              Manuais, procedimentos e soluções organizadas por módulo ({totalAll} artigos)
            </p>
          </div>

          <div className="relative w-full md:w-96">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              ref={searchInputRef}
              value={search}
              onChange={(e) => handleSearchChange(e.target.value)}
              placeholder="Buscar artigos... (atalho /)"
              className="h-10 pl-9 pr-9"
            />
            {search && (
              <button
                type="button"
                onClick={() => handleSearchChange('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                aria-label="Limpar busca"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Mobile category toggle */}
      <div className="lg:hidden">
        <Button
          variant="outline"
          size="sm"
          onClick={() => setMobileTreeOpen((v) => !v)}
          className="w-full justify-between"
        >
          <span className="flex items-center gap-2 truncate">
            <SlidersHorizontal className="h-4 w-4 shrink-0" />
            {activeBreadcrumb.length > 0
              ? activeBreadcrumb.map((c) => c.name).join(' › ')
              : 'Todas as categorias'}
          </span>
          <ChevronDown
            className={cn('h-4 w-4 shrink-0 transition-transform', mobileTreeOpen && 'rotate-180')}
          />
        </Button>
        {mobileTreeOpen && (
          <div className="mt-2 max-h-80 overflow-y-auto rounded-xl border border-border bg-card p-3">
            {sidebarContent}
          </div>
        )}
      </div>

      {/* 2-column layout */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[290px_1fr]">
        {/* Sticky Desktop Tree Sidebar */}
        <aside className="hidden lg:block">
          <div className="sticky top-4 max-h-[calc(100vh-6rem)] overflow-y-auto rounded-xl border border-border/60 bg-card/50 p-3">
            <div className="mb-2 flex items-center justify-between px-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Categorias
              </span>
              {expanded.size > 0 && (
                <button
                  type="button"
                  onClick={() => setExpanded(new Set())}
                  className="text-[11px] text-muted-foreground hover:text-foreground"
                >
                  Recolher
                </button>
              )}
            </div>
            {loading ? (
              <div className="space-y-2 p-1">
                {Array.from({ length: 8 }).map((_, i) => (
                  <Skeleton key={i} className="h-7 w-full" />
                ))}
              </div>
            ) : (
              sidebarContent
            )}
          </div>
        </aside>

        {/* Main Content */}
        <main className="min-w-0 space-y-4">
          {/* Breadcrumb + Sort bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-3">
            <nav className="flex flex-wrap items-center gap-1 text-sm">
              <button
                type="button"
                onClick={() => selectCategory(null)}
                className={cn(
                  'rounded px-1.5 py-0.5 transition-colors hover:bg-muted',
                  activeCategory === null ? 'font-semibold text-foreground' : 'text-muted-foreground'
                )}
              >
                Início
              </button>
              {activeBreadcrumb.map((cat, idx) => {
                const isLast = idx === activeBreadcrumb.length - 1
                return (
                  <span key={cat.id} className="flex items-center gap-1">
                    <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
                    <button
                      type="button"
                      onClick={() => selectCategory(cat.id)}
                      className={cn(
                        'rounded px-1.5 py-0.5 transition-colors hover:bg-muted',
                        isLast ? 'font-semibold text-foreground' : 'text-muted-foreground'
                      )}
                    >
                      {cat.name}
                    </button>
                  </span>
                )
              })}
              <span className="ml-2 text-xs text-muted-foreground tabular-nums">
                ({filteredArticles.length}{' '}
                {filteredArticles.length === 1 ? 'artigo' : 'artigos'})
              </span>
            </nav>

            <div className="flex items-center gap-1 rounded-lg border border-border/60 bg-card/50 p-0.5 text-xs">
              {(
                [
                  ['title', 'A–Z'],
                  ['views', 'Mais vistos'],
                  ['recent', 'Recentes'],
                ] as [SortMode, string][]
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setSortMode(mode)}
                  className={cn(
                    'rounded-md px-2.5 py-1 transition-colors',
                    sortMode === mode
                      ? 'bg-primary text-primary-foreground font-medium'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Subcategory quick-drilldown cards */}
          {activeNode && activeNode.children.length > 0 && !qParam.trim() && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {activeNode.children.map((child) => (
                <button
                  key={child.category.id}
                  type="button"
                  onClick={() => selectCategory(child.category.id)}
                  className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-card/60 px-3 py-2.5 text-left transition-colors hover:border-primary/40 hover:bg-card"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <Folder
                      className="h-4 w-4 shrink-0"
                      style={{ color: child.category.color || '#6366f1' }}
                    />
                    <span className="truncate text-sm font-medium">{child.category.name}</span>
                  </span>
                  <Badge variant="secondary" className="shrink-0 tabular-nums">
                    {child.totalCount}
                  </Badge>
                </button>
              ))}
            </div>
          )}

          {/* Articles list */}
          {loading || searching ? (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-28 rounded-xl" />
              ))}
            </div>
          ) : visibleArticles.length === 0 ? (
            <EmptyState
              icon={<BookOpen className="h-10 w-10 text-muted-foreground" />}
              title={qParam ? 'Nenhum artigo encontrado' : 'Nenhum artigo nesta categoria'}
              description={
                qParam
                  ? 'Tente termos mais curtos ou limpe o filtro de categoria.'
                  : 'Selecione outra categoria na árvore ao lado.'
              }
            />
          ) : (
            <>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {visibleArticles.map((article) => {
                  const trail = article.category_id
                    ? pathById.get(article.category_id) ?? []
                    : []
                  const catColor =
                    (article.category_id && categoryById.get(article.category_id)?.color) ||
                    '#6366f1'

                  return (
                    <Link
                      key={article.id}
                      to={`/kb/${article.slug}`}
                      className="group flex flex-col justify-between rounded-xl border border-border/60 bg-card/60 p-4 transition-all hover:border-primary/40 hover:bg-card hover:shadow-sm"
                    >
                      <div className="space-y-1.5">
                        {trail.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1 text-[11px] font-medium text-muted-foreground">
                            <span
                              className="inline-block h-2 w-2 rounded-full"
                              style={{ backgroundColor: catColor }}
                            />
                            {trail.map((t, i) => (
                              <span key={t.id} className="flex items-center gap-1">
                                {i > 0 && <span>›</span>}
                                <span className="truncate max-w-[140px]">{t.name}</span>
                              </span>
                            ))}
                          </div>
                        )}
                        <h3 className="font-medium leading-snug text-foreground group-hover:text-primary line-clamp-2">
                          {article.title}
                        </h3>
                        {article.summary && (
                          <p className="text-xs leading-relaxed text-muted-foreground line-clamp-2">
                            {article.summary}
                          </p>
                        )}
                      </div>

                      <div className="mt-3 flex items-center justify-between border-t border-border/40 pt-2.5 text-[11px] text-muted-foreground">
                        <div className="flex items-center gap-3 tabular-nums">
                          <span className="flex items-center gap-1">
                            <Eye className="h-3 w-3" />
                            {article.views_count}
                          </span>
                          <span className="flex items-center gap-1">
                            <ThumbsUp className="h-3 w-3" />
                            {article.helpful_yes}
                          </span>
                        </div>
                        <span>{formatRelativeTime(article.updated_at)}</span>
                      </div>
                    </Link>
                  )
                })}
              </div>

              {hasMore && (
                <div className="flex justify-center pt-2">
                  <Button
                    variant="outline"
                    onClick={loadMore}
                    disabled={loadingMore}
                  >
                    {loadingMore
                      ? 'Carregando...'
                      : `Carregar mais (${remainingCount} restantes)`}
                  </Button>
                </div>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  )
}
