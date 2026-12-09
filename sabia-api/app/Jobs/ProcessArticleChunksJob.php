<?php

namespace App\Jobs;

use App\Models\Article;
use App\Services\ArticleChunkService;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;

class ProcessArticleChunksJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries = 3;

    public int $timeout = 180;

    public function __construct(public readonly int $articleId) {}

    public function handle(ArticleChunkService $chunkService): void
    {
        $article = Article::find($this->articleId);
        if (! $article) {
            return;
        }

        $chunkService->process($article);
    }
}
