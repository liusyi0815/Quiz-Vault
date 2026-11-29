<?php
declare(strict_types=1);

namespace App\Services;

use App\Core\Config;
use App\Core\Validator;
use App\Repositories\AdminStatsRepository;

/** F-25 全站數據 */
final class AdminStatsService
{
    public function __construct(private readonly AdminStatsRepository $stats = new AdminStatsRepository())
    {
    }

    public function overview(): array
    {
        $r = $this->stats->overview();
        $n = static fn (array $row): array => array_map('intval', $row);   // SUM 沒有資料時是 null
        $u = $n($r['users']);
        $c = $n($r['content']);
        $a = $n($r['attempts']);

        return [
            'users'    => $u,
            'content'  => [
                'courses' => $c['courses'], 'questions' => $c['questions'],
                'exams'   => ['draft' => $c['exams_draft'], 'published' => $c['exams_published'], 'closed' => $c['exams_closed']],
            ],
            'attempts' => $a,
        ];
    }

    /** 最近 N 天（含今天），沒有作答的日子補 0，由舊到新 */
    public function dailyAttempts(array $query): array
    {
        $v = Validator::validate($query, ['days' => 'int|min:1|max:90']);
        $days = $v['days'] ?? 14;

        $tz = new \DateTimeZone(Config::get('APP_TIMEZONE', 'Asia/Taipei'));
        $today = new \DateTimeImmutable('today', $tz);
        $from = $today->modify('-' . ($days - 1) . ' days');
        $data = $this->stats->dailyAttempts($from->format('Y-m-d'));

        $series = [];
        for ($i = 0; $i < $days; $i++) {
            $d = $from->modify("+{$i} days")->format('Y-m-d');
            $series[] = ['date' => $d] + ($data[$d] ?? ['started' => 0, 'submitted' => 0]);
        }
        return ['days' => $days, 'series' => $series];
    }
}
