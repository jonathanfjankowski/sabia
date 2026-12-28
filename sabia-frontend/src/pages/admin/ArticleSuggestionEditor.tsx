import { useNavigate, useParams } from 'react-router-dom'
import { useEffect, useState } from 'react'
import { ArticleForm } from '@/components/admin/ArticleForm'
import { api } from '@/lib/api'
import type { ArticleSuggestion, Category } from '@/types'

export function ArticleSuggestionEditor() {
  const { id } = useParams<{ id?: string }>()
  const navigate = useNavigate()

  const [categories, setCategories] = useState<Category[]>([])
  const [suggestion, setSuggestion] = useState<ArticleSuggestion | null>(null)
  const [loading, setLoading] = useState(Boolean(id))

  useEffect(() => {
    api.get<Category[]>('/categories').then(setCategories).catch(() => {})

    if (id) {
      api
        .get<ArticleSuggestion>(`/article-suggestions/${id}`)
        .then(setSuggestion)
        .catch(() => {})
        .finally(() => setLoading(false))
    } else {
      setLoading(false)
    }
  }, [id])

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="h-12 animate-pulse rounded-lg bg-muted" />
        <div className="h-96 animate-pulse rounded-lg bg-muted" />
      </div>
    )
  }

  const handleSaved = () => {
    navigate('/article-suggestions', { replace: true })
  }

  const isReadOnly = Boolean(id && suggestion && suggestion.status !== 'pending')

  return (
    <ArticleForm
      mode={id ? 'suggestion-edit' : 'suggestion-create'}
      id={id}
      categories={categories}
      readOnly={isReadOnly}
      title={isReadOnly ? 'Detalhes da sugestão' : id ? 'Editar sugestão' : 'Nova sugestão'}
      onSaved={handleSaved}
      showPublishButton={false}
      actionButtonText="Enviar para revisão"
    />
  )
}