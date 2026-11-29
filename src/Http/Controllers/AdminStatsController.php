<?php
declare(strict_types=1);

namespace App\Http\Controllers;

use App\Core\Request;
use App\Core\Response;
use App\Services\AdminStatsService;

final class AdminStatsController
{
    public function __construct(private readonly AdminStatsService $service = new AdminStatsService())
    {
    }

    /** GET /admin/stats/overview */
    public function overview(Request $request): Response
    {
        return Response::ok($this->service->overview());
    }

    /** GET /admin/stats/daily-attempts?days=14 */
    public function dailyAttempts(Request $request): Response
    {
        return Response::ok($this->service->dailyAttempts($request->query));
    }
}
