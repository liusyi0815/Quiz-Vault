<?php
declare(strict_types=1);

namespace App\Serializers;

use App\Services\AccessPolicy;
use App\Services\LevelService;
use App\Support\Dates;

final class CourseSerializer
{
    /** 列表用 */
    public static function item(array $row, array $viewer): array
    {
        $out = [
            'course_id'   => (int) $row['course_id'],
            'name'        => $row['name'],
            'description' => $row['description'],
            'teacher'     => ['user_id' => (int) $row['teacher_id'], 'username' => $row['teacher_name']],
            'created_at'  => Dates::iso($row['created_at']),
            'enrolled'    => (bool) ($row['enrolled'] ?? false),   // 只有學生會是 true
            'can_manage'  => AccessPolicy::canManageCourse($viewer, $row),
        ];
        // 已修這門課的學生：附上自己的等級與進度（my_xp 只在學生的「我的課程」列表才有值）
        if (array_key_exists('my_xp', $row) && $row['my_xp'] !== null) {
            $out['level'] = LevelService::progress((int) $row['my_xp']);
        }
        return $out;
    }

    /** 詳情用：課程擁有者與管理員多看到修課人數、題目數、考卷數 */
    public static function detail(array $row, array $viewer, array $counts, bool $enrolled): array
    {
        $out = self::item($row, $viewer);
        $out['enrolled'] = $enrolled;
        $out['chapter_count'] = $counts['chapters'];
        if ($out['can_manage']) {
            $out['student_count'] = $counts['students'];
            $out['question_count'] = $counts['questions'];
            $out['exam_count'] = $counts['exams'];
        }
        return $out;
    }
}
