<?php

namespace App\Jobs;

use App\Services\Teams\TeamsNotificationService;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;

class SendTeamsNotificationJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries = 2;

    public int $timeout = 30;

    /**
     * @param  array<string, mixed>  $payload
     */
    public function __construct(
        public readonly string $webhookUrl,
        public readonly string $type,
        public readonly array $payload,
    ) {}

    public function handle(): void
    {
        (new TeamsNotificationService($this->webhookUrl))->sendNow($this->type, $this->payload);
    }
}
