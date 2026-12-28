<?php

namespace App\Http\Controllers;

use App\Models\Article;
use App\Models\Category;
use App\Services\AuditService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class CategoryController extends Controller
{
    public function index(Request $request): JsonResponse
    {
        $activeOnly = $request->boolean('active_only');
        $isWidget = $request->user()?->tokenCan('widget');

        return response()->json(
            Category::withCount([
                'articles' => function ($q) use ($activeOnly, $isWidget) {
                    if ($activeOnly) {
                        $q->active()->forAccessLevel($isWidget ? 'public' : 'internal');
                    }
                },
            ])->ordered()->get()
        );
    }

    public function store(Request $request): JsonResponse
    {
        $parentId = $request->input('parent_id');

        $data = $request->validate([
            'parent_id' => 'nullable|integer|exists:categories,id',
            'name' => [
                'required',
                'string',
                'max:255',
                Rule::unique('categories', 'name')->where(
                    fn ($q) => $parentId ? $q->where('parent_id', $parentId) : $q->whereNull('parent_id')
                ),
            ],
            'description' => 'nullable|string',
            'color' => 'sometimes|string|max:7',
            'icon' => 'sometimes|string|max:50',
            'sort_order' => 'sometimes|integer|min:0',
        ], [
            'name.unique' => 'Já existe uma categoria com este nome neste nível.',
        ]);

        if (! empty($data['parent_id']) && $this->depthOf((int) $data['parent_id']) >= 3) {
            return response()->json(['message' => 'Máximo de 3 níveis de categorias permitido.'], 422);
        }

        $data['slug'] = $this->uniqueSlug($data['name'], $data['parent_id'] ?? null);

        $category = Category::create($data);

        AuditService::record('category.create', 'Category', (string) $category->id, null, $category->toArray());

        return response()->json($category, 201);
    }

    public function update(Request $request, $id): JsonResponse
    {
        $category = Category::findOrFail($id);
        $old = $category->toArray();

        $parentId = $request->has('parent_id') ? $request->input('parent_id') : $category->parent_id;

        $data = $request->validate([
            'parent_id' => 'nullable|integer|exists:categories,id',
            'name' => [
                'sometimes',
                'string',
                'max:255',
                Rule::unique('categories', 'name')->ignore($category->id)->where(
                    fn ($q) => $parentId ? $q->where('parent_id', $parentId) : $q->whereNull('parent_id')
                ),
            ],
            'description' => 'nullable|string',
            'color' => 'sometimes|string|max:7',
            'icon' => 'sometimes|string|max:50',
            'sort_order' => 'sometimes|integer|min:0',
        ], [
            'name.unique' => 'Já existe uma categoria com este nome neste nível.',
        ]);

        if (array_key_exists('parent_id', $data) && $data['parent_id'] !== null) {
            $newParentId = (int) $data['parent_id'];
            if ($newParentId === (int) $category->id || $this->isDescendant($newParentId, (int) $category->id)) {
                return response()->json(['message' => 'Categoria pai inválida.'], 422);
            }
            if ($this->depthOf($newParentId) + 1 + $this->subtreeHeight((int) $category->id) > 3) {
                return response()->json(['message' => 'Máximo de 3 níveis de categorias permitido.'], 422);
            }
        }

        if (isset($data['name'])) {
            $data['slug'] = $this->uniqueSlug($data['name'], $parentId ? (int) $parentId : null, (int) $category->id);
        }

        $category->update($data);

        AuditService::record('category.update', 'Category', (string) $id, $old, $category->toArray());

        return response()->json($category);
    }

    public function destroy(Request $request, $id): JsonResponse
    {
        $category = Category::findOrFail($id);
        $old = $category->toArray();

        // Move child categories up one level and detach articles
        Category::where('parent_id', $category->id)->update(['parent_id' => $category->parent_id]);
        Article::where('category_id', $category->id)->update(['category_id' => null]);
        $category->delete();

        AuditService::record('category.delete', 'Category', (string) $id, $old, null);

        return response()->json(['ok' => true]);
    }

    private function depthOf(int $categoryId): int
    {
        $depth = 0;
        $curr = Category::find($categoryId);
        $guard = 0;
        while ($curr && $guard++ < 10) {
            $depth++;
            $curr = $curr->parent_id ? Category::find($curr->parent_id) : null;
        }

        return $depth;
    }

    private function subtreeHeight(int $categoryId): int
    {
        $children = Category::where('parent_id', $categoryId)->pluck('id');
        if ($children->isEmpty()) {
            return 0;
        }
        $max = 0;
        foreach ($children as $cid) {
            $max = max($max, 1 + $this->subtreeHeight((int) $cid));
        }

        return $max;
    }

    private function isDescendant(int $candidateId, int $ancestorId): bool
    {
        $curr = Category::find($candidateId);
        $guard = 0;
        while ($curr && $guard++ < 10) {
            if ((int) $curr->parent_id === $ancestorId) {
                return true;
            }
            $curr = $curr->parent_id ? Category::find($curr->parent_id) : null;
        }

        return false;
    }

    private function uniqueSlug(string $name, ?int $parentId, ?int $ignoreId = null): string
    {
        $base = Str::slug($name) ?: 'categoria';
        if ($parentId && ($parent = Category::find($parentId))) {
            $base = $parent->slug.'-'.$base;
        }
        $slug = Str::limit($base, 200, '');
        $candidate = $slug;
        $i = 2;
        while (
            Category::where('slug', $candidate)
                ->when($ignoreId, fn ($q) => $q->where('id', '!=', $ignoreId))
                ->exists()
        ) {
            $candidate = $slug.'-'.$i++;
        }

        return $candidate;
    }
}
