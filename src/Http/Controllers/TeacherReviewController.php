<?php
declare(strict_types=1);

namespace App\Http\Controllers;

use App\Core\Auth;
use App\Core\Page;
use App\Core\Request;
use App\Core\Response;
use App\Core\Validator;
use App\Services\TeacherReviewService;

final class TeacherReviewController
{
    public function __construct(private readonly TeacherReviewService $service = new TeacherReviewService())
    {
    }

    /** GET /admin/teacher-applications */
    public function pending(Request $request): Response
    {
        [$items, $meta] = $this->service->pending($request->query, Page::fromRequest($request));
        return Response::ok($items, $meta);
    }

    /** POST /admin/teacher-applications/{user_id}/approve */
    public function approve(Request $request): Response
    {
        return Response::ok($this->service->approve(Auth::id(), Validator::id($request->params['user_id'] ?? null)));
    }

    /** POST /admin/teacher-applications/{user_id}/reject */
    public function reject(Request $request): Response
    {
        return Response::ok($this->service->reject(Auth::id(), Validator::id($request->params['user_id'] ?? null), $request->body()));
    }

    /** GET /admin/teacher-reviews */
    public function history(Request $request): Response
    {
        [$items, $meta] = $this->service->history($request->query, Page::fromRequest($request));
        return Response::ok($items, $meta);
    }
}
