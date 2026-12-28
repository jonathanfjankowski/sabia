import { useEffect, useMemo, useState } from 'react'
import { Plus, FolderPlus, Edit, Trash2, Save, X, Search } from 'lucide-react'
import { api } from '@/lib/api'
import type { Category } from '@/types'
import { PageHeader } from '@/components/common/PageHeader'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { CategoryIcon } from '@/components/common/CategoryIcon'
import { Skeleton } from '@/components/ui/skeleton'
import { toast } from '@/stores/toast'
import { useApiError } from '@/hooks/useApiError'
import { cn } from '@/lib/utils'

const ICONS = ['folder', 'receipt', 'truck', 'users', 'plug', 'file', 'settings', 'book', 'help']

const COLOR_PRESETS = [
  '#FF6B35',
  '#2563EB',
  '#16A34A',
  '#9333EA',
  '#DC2626',
  '#D97706',
  '#0891B2',
  '#4F46E5',
  '#DB2777',
  '#475569',
]

interface CategoryNode {
  category: Category
  depth: number
  path: string
}

function buildHierarchy(categories: Category[]): CategoryNode[] {
  const byParent = new Map<number | null, Category[]>()
  for (const c of categories) {
    const pid = c.parent_id ?? null
    const list = byParent.get(pid) ?? []
    list.push(c)
    byParent.set(pid, list)
  }

  for (const list of byParent.values()) {
    list.sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'pt-BR'))
  }

  const result: CategoryNode[] = []
  const visited = new Set<number>()

  const visit = (parentId: number | null, depth: number, prefix: string) => {
    const children = byParent.get(parentId) ?? []
    for (const c of children) {
      if (visited.has(c.id)) continue
      visited.add(c.id)
      const path = prefix ? `${prefix} › ${c.name}` : c.name
      result.push({ category: c, depth, path })
      visit(c.id, depth + 1, path)
    }
  }

  visit(null, 1, '')

  for (const c of categories) {
    if (!visited.has(c.id)) {
      result.push({ category: c, depth: 1, path: c.name })
    }
  }

  return result
}

export function Categories() {
  const [categories, setCategories] = useState<Category[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<Category | null>(null)
  const [creating, setCreating] = useState(false)
  const [presetParent, setPresetParent] = useState<Category | null>(null)
  const { handleError } = useApiError()

  const load = () => {
    setLoading(true)
    api
      .get<Category[]>('/admin/categories')
      .then(setCategories)
      .catch((err) => handleError(err, 'Erro ao carregar categorias'))
      .finally(() => setLoading(false))
  }

  useEffect(load, [])

  const nodes = useMemo(() => buildHierarchy(categories), [categories])

  const filteredNodes = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return nodes
    return nodes.filter(
      (n) =>
        n.path.toLowerCase().includes(q) ||
        (n.category.description ?? '').toLowerCase().includes(q),
    )
  }, [nodes, search])

  const openCreateRoot = () => {
    setPresetParent(null)
    setCreating(true)
  }

  const openCreateSub = (parent: Category) => {
    setPresetParent(parent)
    setCreating(true)
  }

  const handleDelete = async (id: number) => {
    if (!confirm('Excluir esta categoria? Subcategorias subirão um nível e artigos ficarão sem categoria.')) return
    try {
      await api.del(`/admin/categories/${id}`)
      toast.success('Categoria excluída')
      load()
    } catch (err) {
      handleError(err, 'Erro ao excluir')
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Categorias"
        description="Organize os artigos em até 3 níveis de hierarquia."
        actions={
          <Button onClick={openCreateRoot}>
            <Plus className="h-4 w-4" />
            Nova categoria
          </Button>
        }
      />

      <div className="relative max-w-sm">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filtrar categorias..."
          className="pl-9 pr-8"
        />
        {search && (
          <button
            type="button"
            onClick={() => setSearch('')}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:bg-accent"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {loading ? (
        <div className="space-y-2">
          {[...Array(5)].map((_, i) => (
            <Skeleton key={i} className="h-14" />
          ))}
        </div>
      ) : filteredNodes.length === 0 ? (
        <Card className="p-8 text-center text-sm text-muted-foreground">
          {search ? 'Nenhuma categoria encontrada para o filtro.' : 'Nenhuma categoria cadastrada ainda.'}
        </Card>
      ) : (
        <Card className="divide-y divide-border overflow-hidden p-0">
          {filteredNodes.map(({ category: c, depth }) => (
            <div
              key={c.id}
              className="group flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-muted/40"
              style={{ paddingLeft: `${16 + (depth - 1) * 28}px` }}
            >
              <div className="flex min-w-0 items-center gap-3">
                {depth > 1 && (
                  <span className="text-xs text-muted-foreground/60 select-none">└</span>
                )}
                <div
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg"
                  style={{ backgroundColor: `${c.color}20`, color: c.color }}
                >
                  <CategoryIcon name={c.icon} className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-medium">{c.name}</span>
                    {typeof c.articles_count === 'number' && (
                      <Badge variant="secondary" className="text-[11px] font-normal">
                        {c.articles_count} {c.articles_count === 1 ? 'artigo' : 'artigos'}
                      </Badge>
                    )}
                  </div>
                  {c.description && (
                    <p className="truncate text-xs text-muted-foreground">{c.description}</p>
                  )}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                {depth < 3 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => openCreateSub(c)}
                    className="h-8 px-2 text-xs text-muted-foreground hover:text-foreground"
                    title="Criar subcategoria"
                  >
                    <FolderPlus className="mr-1 h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Subcategoria</span>
                  </Button>
                )}
                <Button variant="ghost" size="icon-sm" onClick={() => setEditing(c)} title="Editar">
                  <Edit className="h-4 w-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => handleDelete(c.id)}
                  className="text-destructive hover:text-destructive"
                  title="Excluir"
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            </div>
          ))}
        </Card>
      )}

      <CategoryDialog
        open={creating}
        onOpenChange={(o) => {
          setCreating(o)
          if (!o) setPresetParent(null)
        }}
        category={null}
        presetParent={presetParent}
        nodes={nodes}
        categories={categories}
        onSaved={(keepOpen) => {
          load()
          if (!keepOpen) {
            setCreating(false)
            setPresetParent(null)
          }
        }}
      />
      <CategoryDialog
        open={Boolean(editing)}
        onOpenChange={(o) => !o && setEditing(null)}
        category={editing}
        presetParent={null}
        nodes={nodes}
        categories={categories}
        onSaved={() => {
          setEditing(null)
          load()
        }}
      />
    </div>
  )
}

function CategoryDialog({
  open,
  onOpenChange,
  category,
  presetParent,
  nodes,
  categories,
  onSaved,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  category: Category | null
  presetParent: Category | null
  nodes: CategoryNode[]
  categories: Category[]
  onSaved: (keepOpen?: boolean) => void
}) {
  const [name, setName] = useState('')
  const [parentId, setParentId] = useState<number | null>(null)
  const [description, setDescription] = useState('')
  const [color, setColor] = useState('#FF6B35')
  const [icon, setIcon] = useState('folder')
  const [sortOrder, setSortOrder] = useState(1)
  const [saving, setSaving] = useState(false)
  const { handleError } = useApiError()

  const nextSortOrder = (pid: number | null) => {
    const siblings = categories.filter((c) => (c.parent_id ?? null) === pid)
    if (siblings.length === 0) return 1
    return Math.max(...siblings.map((s) => s.sort_order)) + 1
  }

  const resetForCreate = (pid: number | null, inheritedColor?: string) => {
    setName('')
    setDescription('')
    setParentId(pid)
    setColor(inheritedColor ?? presetParent?.color ?? '#FF6B35')
    setIcon(presetParent?.icon ?? 'folder')
    setSortOrder(nextSortOrder(pid))
  }

  useEffect(() => {
    if (!open) return
    if (category) {
      setName(category.name)
      setParentId(category.parent_id ?? null)
      setDescription(category.description ?? '')
      setColor(category.color)
      setIcon(category.icon)
      setSortOrder(category.sort_order)
    } else {
      const pid = presetParent?.id ?? null
      resetForCreate(pid, presetParent?.color)
    }
  }, [category, presetParent, open])

  const availableParents = useMemo(() => {
    const excluded = new Set<number>()
    if (category) {
      excluded.add(category.id)
      let added = true
      while (added) {
        added = false
        for (const c of categories) {
          if (c.parent_id && excluded.has(c.parent_id) && !excluded.has(c.id)) {
            excluded.add(c.id)
            added = true
          }
        }
      }
    }
    return nodes.filter((n) => n.depth < 3 && !excluded.has(n.category.id))
  }, [nodes, categories, category])

  const handleSave = async (keepOpen = false) => {
    if (!name.trim()) {
      toast.warning('Nome é obrigatório')
      return
    }
    setSaving(true)
    try {
      const payload = {
        parent_id: parentId,
        name: name.trim(),
        description: description.trim() || null,
        color,
        icon,
        sort_order: sortOrder,
      }
      if (category) {
        await api.put(`/admin/categories/${category.id}`, payload)
        toast.success('Categoria atualizada')
        onSaved(false)
      } else {
        await api.post('/admin/categories', payload)
        toast.success(`Categoria "${name.trim()}" criada`)
        onSaved(keepOpen)
        if (keepOpen) {
          const nextOrder = sortOrder + 1
          setName('')
          setDescription('')
          setSortOrder(nextOrder)
        }
      }
    } catch (err) {
      handleError(err, 'Erro ao salvar categoria')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {category
              ? 'Editar categoria'
              : presetParent
                ? `Nova subcategoria em "${presetParent.name}"`
                : 'Nova categoria'}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-[1fr_90px]">
            <div className="space-y-1.5">
              <Label htmlFor="cat-name">Nome *</Label>
              <Input
                id="cat-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    handleSave(!category)
                  }
                }}
                placeholder="Ex.: Fiscal"
                autoFocus
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cat-order">Ordem</Label>
              <Input
                id="cat-order"
                type="number"
                min={0}
                value={sortOrder}
                onChange={(e) => setSortOrder(Number(e.target.value))}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label>Categoria pai</Label>
            <Select
              value={parentId?.toString() ?? '__root__'}
              onValueChange={(v) => {
                const pid = v === '__root__' ? null : Number(v)
                setParentId(pid)
                if (!category) setSortOrder(nextSortOrder(pid))
              }}
            >
              <SelectTrigger>
                <SelectValue placeholder="Nível principal (sem pai)" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__root__">Nível principal (sem pai)</SelectItem>
                {availableParents.map((n) => (
                  <SelectItem key={n.category.id} value={n.category.id.toString()}>
                    {n.path}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label>Cor</Label>
            <div className="flex flex-wrap items-center gap-2">
              {COLOR_PRESETS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  className={cn(
                    'h-7 w-7 rounded-full border-2 transition-transform hover:scale-110',
                    color.toUpperCase() === c ? 'border-foreground scale-110' : 'border-transparent',
                  )}
                  style={{ backgroundColor: c }}
                  title={c}
                />
              ))}
              <input
                type="color"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                className="h-7 w-9 cursor-pointer rounded border border-input bg-background p-0.5"
                title="Cor personalizada"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label>Ícone</Label>
            <div className="flex flex-wrap gap-1.5">
              {ICONS.map((ic) => (
                <button
                  key={ic}
                  type="button"
                  onClick={() => setIcon(ic)}
                  className={cn(
                    'flex h-9 w-9 items-center justify-center rounded-lg border transition-colors',
                    icon === ic
                      ? 'border-primary bg-primary/10 text-primary'
                      : 'border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground',
                  )}
                  title={ic}
                >
                  <CategoryIcon name={ic} className="h-4 w-4" />
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="cat-desc">Descrição (opcional)</Label>
            <Textarea
              id="cat-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Breve descrição"
              rows={2}
            />
          </div>
        </div>
        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            <X className="h-4 w-4" />
            Cancelar
          </Button>
          {!category && (
            <Button variant="secondary" onClick={() => handleSave(true)} disabled={saving}>
              <Plus className="h-4 w-4" />
              Salvar e criar outra
            </Button>
          )}
          <Button onClick={() => handleSave(false)} disabled={saving}>
            <Save className="h-4 w-4" />
            Salvar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
