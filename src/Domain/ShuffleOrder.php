<?php
declare(strict_types=1);

namespace App\Domain;

/**
 * 考卷亂序（F-31）。純函式：順序只由「作答編號 + 題目／選項編號」決定，
 * 不用另外存進資料庫，而且同一次作答不管重新整理幾次，順序都不會變。
 */
final class ShuffleOrder
{
    /**
     * @param list<array> $rows
     * @param string $key    每列的編號欄位（question_id 或 option_id）
     * @param string $scope  區分不同用途，避免題目與選項算出互相關聯的順序
     * @return list<array>
     */
    public static function apply(array $rows, string $key, int $attemptId, string $scope): array
    {
        $rank = static fn (array $r): string => hash('sha256', "{$scope}:{$attemptId}:{$r[$key]}");
        usort($rows, static fn (array $a, array $b): int => $rank($a) <=> $rank($b));
        return $rows;
    }

    /** 題目順序 */
    public static function questions(array $attempt, array $answers): array
    {
        return empty($attempt['shuffle_questions'])
            ? $answers
            : self::apply($answers, 'question_id', (int) $attempt['attempt_id'], 'question');
    }

    /**
     * 選項順序。是非題固定「對、錯」，不亂序。
     *
     * @param list<array> $answers                題目（要用到 question_id 與 type）
     * @param array<int,list<array>> $options     question_id => 選項
     * @return array<int,list<array>>
     */
    public static function options(array $attempt, array $answers, array $options): array
    {
        if (empty($attempt['shuffle_options'])) {
            return $options;
        }
        foreach ($answers as $a) {
            $id = (int) $a['question_id'];
            if ($a['type'] !== 'truefalse' && isset($options[$id])) {
                $options[$id] = self::apply($options[$id], 'option_id', (int) $attempt['attempt_id'], 'option');
            }
        }
        return $options;
    }
}
