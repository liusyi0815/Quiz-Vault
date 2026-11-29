<?php
declare(strict_types=1);

namespace App\Http\Controllers;

use App\Core\Page;
use App\Core\Request;
use App\Core\Response;
use App\Services\AuditService;

final class AuditController
{
    public function __construct(private readonly AuditService $service = new AuditService())
    {
    }

    /** GET /admin/audit-logs */
    public function index(Request $request): Response
    {
        [$items, $meta] = $this->service->list($request->query, Page::fromRequest($request));
        return Response::ok($items, $meta + ['actions' => AuditService::ACTIONS]);
    }
}
