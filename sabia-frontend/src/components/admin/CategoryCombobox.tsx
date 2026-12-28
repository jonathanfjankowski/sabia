import { useMemo, useState } from 'react'
import { Check, ChevronsUpDown, Loader2, Plus, Search, X } from 'lucide-react'
import type { Category } from '@/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'

interface CategoryComboboxProps {
  id?: string
  categories: Category[]
  value: number | null
  onChange: (value: number | null) => void
  onCreateCategory?: (name: string) => Promise<Category | null>
  disabled?: boolean
  placeholder?: string
}

function normalizeText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
}

function buildCategoryPath(cat: Category, byId: Map<number, Category>): string {
  const parts: string[] = [cat.name]
  const seen = new Set<number>([cat.id])
  let parentId = cat.parent_id ?? null

  while (parentId !== null && !seen.has(parentId)) {
    seen.add(parentId)
    const parent = byId.get(parentId)
    if (!parent) break
    parts.unshift(parent.name)
    parentId = parent.parent_id ?? null
  }

  return parts.join(' › ')
}

export function CategoryCombobox({
  id,
  categories,
  value,
  onChange,
  onCreateCategory,
  disabled,
  placeholder = 'Sem categoria',
}: CategoryComboboxProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState(false)

  const options = useMemo(() => {
    const byId = new Map<number, Category>()
    for (const c of categories) byId.set(c.id, c)

    return categories
      .map((c) => ({
        category: c,
        path: buildCategoryPath(c, byId),
      }))
      .sort((a, b) => a.path.localeCompare(b.path, 'pt-BR'))
  }, [categories])

  const selected = useMemo(
    () => options.find((o) => o.category.id === value) ?? null,
    [options, value],
  )

  const filtered = useMemo(() => {
    const q = normalizeText(query.trim())
    if (!q) return options
    return options.filter((o) => normalizeText(o.path).includes(q))
  }, [options, query])

  const handleSelect = (nextValue: number | null) => {
    onChange(nextValue)
    setOpen(false)
    setQuery('')
  }

  const trimmedQuery = query.trim()
  const hasExactMatch = useMemo(() => {
    if (!trimmedQuery) return false
    const norm = normalizeText(trimmedQuery)
    return options.some((o) => normalizeText(o.category.name) === norm)
  }, [options, trimmedQuery])

  const canCreate = Boolean(onCreateCategory && trimmedQuery && !hasExactMatch)

  const handleCreate = async () => {
    if (!onCreateCategory || !trimmedQuery || creating) return
    setCreating(true)
    try {
      const created = await onCreateCategory(trimmedQuery)
      if (created) {
        onChange(created.id)
        setOpen(false)
        setQuery('')
      }
    } finally {
      setCreating(false)
    }
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setQuery('')
      }}
    >
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className="h-9 w-full justify-between px-3 text-sm font-normal"
        >
          {selected ? (
            <span className="flex min-w-0 items-center gap-2">
              <span
                className="inline-block h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: selected.category.color }}
              />
              <span className="truncate">{selected.path}</span>
            </span>
          ) : (
            <span className="truncate text-muted-foreground">{placeholder}</span>
          )}
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[--radix-popover-trigger-width] min-w-[260px] p-0">
        <div className="flex items-center border-b border-border px-2.5 py-2">
          <Search className="mr-2 h-4 w-4 shrink-0 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && canCreate && filtered.length === 0) {
                e.preventDefault()
                handleCreate()
              }
            }}
            placeholder="Buscar categoria..."
            className="h-7 border-0 bg-transparent px-0 text-sm shadow-none focus-visible:ring-0"
            autoFocus
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="ml-1 rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
              aria-label="Limpar busca"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="max-h-60 overflow-y-auto p-1">
          {!query.trim() && (
            <button
              type="button"
              onClick={() => handleSelect(null)}
              className={cn(
                'flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-sm transition-colors hover:bg-accent hover:text-accent-foreground',
                value === null && 'bg-accent/60 font-medium',
              )}
            >
              <span className="text-muted-foreground">{placeholder}</span>
              {value === null && <Check className="h-4 w-4 shrink-0 text-primary" />}
            </button>
          )}

          {filtered.length === 0 && !canCreate ? (
            <div className="px-2.5 py-4 text-center text-xs text-muted-foreground">
              Nenhuma categoria encontrada
            </div>
          ) : (
            filtered.map(({ category, path }) => {
              const isSelected = category.id === value
              return (
                <button
                  key={category.id}
                  type="button"
                  onClick={() => handleSelect(category.id)}
                  className={cn(
                    'flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-sm transition-colors hover:bg-accent hover:text-accent-foreground',
                    isSelected && 'bg-accent/60 font-medium',
                  )}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      className="inline-block h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: category.color }}
                    />
                    <span className="truncate">{path}</span>
                  </span>
                  {isSelected && <Check className="h-4 w-4 shrink-0 text-primary" />}
                </button>
              )
            })
          )}

          {canCreate && (
            <button
              type="button"
              disabled={creating}
              onClick={handleCreate}
              className="mt-1 flex w-full items-center gap-2 rounded-md border-t border-border px-2.5 py-2 text-left text-sm font-medium text-primary transition-colors hover:bg-accent"
            >
              {creating ? <Loader2 className="h-4 w-4 animate-spin shrink-0" /> : <Plus className="h-4 w-4 shrink-0" />}
              <span className="truncate">Criar &ldquo;{trimmedQuery}&rdquo;</span>
            </button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
