import { Injectable, Logger } from '@nestjs/common';
import { TaskDocument } from '../tasks/task.schema';

export type ScheduleResult = {
  taskId: string;
  scheduledStart: Date;
  scheduledEnd: Date;
  status: 'scheduled' | 'deferred';
  taskStatus: 'pending' | 'in_progress' | 'deferred';
  deferredToDate?: Date;
  isOverdue?: boolean;
};

const PRIORITY_WEIGHT: Record<string, number> = { high: 3, medium: 2, low: 1 };

type TaskPriority = 'high' | 'medium' | 'low';

type OccupiedRange = {
  start: Date;
  end: Date;
  taskId?: string;
  priority: TaskPriority | 'blocked';
  isProtected: boolean;
};

const MAX_DISPLACEMENT_ITERATIONS = 200;
const MAX_DAY_ADVANCE = 365;

@Injectable()
export class SchedulingService {
  private readonly logger = new Logger(SchedulingService.name);

  schedule(params: {
    tasks: TaskDocument[];
    workStart: string;
    workEnd: string;
    targetDate: Date;
    startAt?: Date;
    alreadyBlockedRanges?: { start: Date; end: Date }[];
    preserveExistingSlots?: boolean;
    preserveExistingSlotsFrom?: Date;
  }): ScheduleResult[] {
    const {
      tasks,
      workStart,
      workEnd,
      targetDate,
      startAt = targetDate,
      alreadyBlockedRanges = [],
      preserveExistingSlots = false,
      preserveExistingSlotsFrom = targetDate,
    } = params;

    const parseTime = (hhMM: string, base: Date): Date => {
      const [h, m] = hhMM.split(':').map(Number);
      const d = new Date(base);
      d.setHours(h, m, 0, 0);
      return d;
    };

    // Compute work window in minutes for validation
    const [wsH, wsM] = workStart.split(':').map(Number);
    const [weH, weM] = workEnd.split(':').map(Number);
    const workWindowMinutes = (weH * 60 + weM) - (wsH * 60 + wsM);

    const workStartForDay = (day: Date): Date => parseTime(workStart, day);
    const workEndForDay = (day: Date): Date => parseTime(workEnd, day);

    // Skip weekends
    const nextWorkdayStart = (day: Date): Date => {
      const d = new Date(day);
      d.setDate(d.getDate() + 1);
      // Skip Saturday (6) and Sunday (0)
      while (d.getDay() === 0 || d.getDay() === 6) {
        d.setDate(d.getDate() + 1);
      }
      return workStartForDay(d);
    };

    const taskIdOf = (task: TaskDocument): string => (task as any)._id.toString();
    const priorityOf = (task: TaskDocument): TaskPriority =>
      task.priority === 'high' || task.priority === 'medium'
        ? task.priority
        : 'low';
    const taskStatusFor = (
      task: TaskDocument,
      outcome: 'scheduled' | 'deferred',
    ): 'pending' | 'in_progress' | 'deferred' => {
      if (outcome === 'deferred') return 'deferred';
      return task.status === 'in_progress' ? 'in_progress' : 'pending';
    };

    const manualTasks = tasks.filter(
      (t) => t.isManualOverride && t.scheduledStart && t.scheduledEnd,
    );
    const schedulableTasks = tasks.filter(
      (t) =>
        !t.isManualOverride &&
        (t.status === 'pending' ||
          t.status === 'in_progress' ||
          t.status === 'deferred'),
    );

    const occupiedRanges: OccupiedRange[] = [
      ...alreadyBlockedRanges.map((range) => ({
        start: new Date(range.start),
        end: new Date(range.end),
        priority: 'blocked' as const,
        isProtected: true,
      })),
      ...manualTasks.map((task) => ({
        start: new Date(task.scheduledStart!),
        end: new Date(task.scheduledEnd!),
        taskId: taskIdOf(task),
        priority: priorityOf(task),
        isProtected: true,
      })),
      ...(preserveExistingSlots
        ? schedulableTasks
            .filter(
              (task) =>
                task.scheduledStart &&
                task.scheduledEnd &&
                new Date(task.scheduledStart).getTime() >=
                  preserveExistingSlotsFrom.getTime(),
            )
            .map((task) => ({
              start: new Date(task.scheduledStart!),
              end: new Date(task.scheduledEnd!),
              taskId: taskIdOf(task),
              priority: priorityOf(task),
              isProtected: false,
            }))
        : []),
    ];

    const sortOccupiedRanges = () =>
      occupiedRanges.sort((a, b) => a.start.getTime() - b.start.getTime());
    const addOccupiedRange = (range: OccupiedRange) => {
      occupiedRanges.push(range);
      sortOccupiedRanges();
    };
    const removeOccupiedRangeForTask = (taskId: string) => {
      for (let i = occupiedRanges.length - 1; i >= 0; i -= 1) {
        if (occupiedRanges[i].taskId === taskId && !occupiedRanges[i].isProtected) {
          occupiedRanges.splice(i, 1);
        }
      }
    };
    const findConflictingRange = (start: Date, end: Date) =>
      occupiedRanges.find((range) => start < range.end && end > range.start);

    // Displacement: any higher-priority task can displace any lower-priority task
    const canDisplace = (
      task: TaskDocument,
      range: OccupiedRange,
    ): range is OccupiedRange & { taskId: string } =>
      Boolean(range.taskId) &&
      !range.isProtected &&
      range.priority !== 'blocked' &&
      PRIORITY_WEIGHT[task.priority] > PRIORITY_WEIGHT[range.priority as string];

    sortOccupiedRanges();

    // Two-pass scoring: sort by priority tier first, then WSJF within tier
    const scored = schedulableTasks
      .map((task) => {
        const priorityWeight = PRIORITY_WEIGHT[task.priority] ?? 1;
        const hoursUntilDeadline =
          (task.deadline.getTime() - Date.now()) / 3_600_000;
        const isOverdue = hoursUntilDeadline < 0;
        // Cap urgency factor to prevent extreme scores for overdue tasks
        const clampedHours = Math.max(hoursUntilDeadline, 0.5);
        const deadlineUrgencyFactor = 1 / clampedHours;
        const score =
          (priorityWeight * priorityWeight / task.durationMinutes) * deadlineUrgencyFactor;
        return { task, score, priorityWeight, isOverdue };
      })
      .sort((a, b) => {
        // First: sort by priority tier (high > medium > low)
        if (a.priorityWeight !== b.priorityWeight) return b.priorityWeight - a.priorityWeight;
        // Within same tier: sort by WSJF score
        if (b.score !== a.score) return b.score - a.score;
        const deadlineDiff =
          a.task.deadline.getTime() - b.task.deadline.getTime();
        if (deadlineDiff !== 0) return deadlineDiff;
        return a.task.durationMinutes - b.task.durationMinutes;
      });

    const advancePastBlocked = (cursor: Date): Date => {
      let c = new Date(cursor);
      let advanced = true;
      let iterations = 0;
      while (advanced && iterations < MAX_DISPLACEMENT_ITERATIONS) {
        advanced = false;
        iterations++;
        for (const range of occupiedRanges) {
          if (range.isProtected && c >= range.start && c < range.end) {
            c = new Date(range.end);
            advanced = true;
          }
        }
      }
      return c;
    };

    const normalizeCursor = (cursor: Date): Date => {
      let c = new Date(cursor);
      let iterations = 0;

      while (iterations < MAX_DAY_ADVANCE) {
        iterations++;
        const dayStart = workStartForDay(c);
        const dayEnd = workEndForDay(c);

        // Skip weekends
        if (c.getDay() === 0 || c.getDay() === 6) {
          c = nextWorkdayStart(c);
          continue;
        }

        if (c < dayStart) {
          c = dayStart;
          continue;
        }

        if (c >= dayEnd) {
          c = nextWorkdayStart(c);
          continue;
        }

        const advanced = advancePastBlocked(c);
        if (advanced.getTime() !== c.getTime()) {
          c = advanced;
          continue;
        }

        return c;
      }

      this.logger.warn('normalizeCursor hit MAX_DAY_ADVANCE limit');
      return c;
    };

    const buildResult = (
      task: TaskDocument,
      scheduledStart: Date,
      scheduledEnd: Date,
      isOverdue = false,
    ): ScheduleResult => {
      const isTargetDate =
        scheduledStart.getFullYear() === targetDate.getFullYear() &&
        scheduledStart.getMonth() === targetDate.getMonth() &&
        scheduledStart.getDate() === targetDate.getDate();
      const status = isTargetDate ? 'scheduled' : 'deferred';

      return {
        taskId: taskIdOf(task),
        scheduledStart: new Date(scheduledStart),
        scheduledEnd: new Date(scheduledEnd),
        status,
        taskStatus: taskStatusFor(task, status),
        deferredToDate: isTargetDate ? undefined : new Date(scheduledStart),
        isOverdue,
      };
    };

    let cursor = normalizeCursor(startAt);
    const resultsByTaskId = new Map<string, ScheduleResult>();
    const taskById = new Map(scored.map(({ task }) => [taskIdOf(task), task]));
    const overdueFlags = new Map(scored.map(({ task, isOverdue }) => [taskIdOf(task), isOverdue]));
    const queue = scored.map(({ task }) => taskIdOf(task));
    const queuedTaskIds = new Set(queue);

    const enqueueTask = (taskId: string) => {
      if (taskById.has(taskId) && !queuedTaskIds.has(taskId)) {
        queue.push(taskId);
        queuedTaskIds.add(taskId);
      }
    };

    const displaceTask = (taskId: string) => {
      removeOccupiedRangeForTask(taskId);
      resultsByTaskId.delete(taskId);
      enqueueTask(taskId);
    };

    const tryKeepExistingSlot = (task: TaskDocument): boolean => {
      if (
        !preserveExistingSlots ||
        !task.scheduledStart ||
        !task.scheduledEnd
      ) {
        return false;
      }

      const start = new Date(task.scheduledStart);
      const end = new Date(task.scheduledEnd);
      const dayStart = workStartForDay(start);
      const dayEnd = workEndForDay(start);

      if (
        start < dayStart ||
        end > dayEnd ||
        start.getTime() < preserveExistingSlotsFrom.getTime()
      ) {
        return false;
      }

      let iterations = 0;
      while (iterations < MAX_DISPLACEMENT_ITERATIONS) {
        iterations++;
        const conflict = findConflictingRange(start, end);
        if (!conflict) {
          resultsByTaskId.set(
            taskIdOf(task),
            buildResult(task, start, end, overdueFlags.get(taskIdOf(task))),
          );
          addOccupiedRange({
            start,
            end,
            taskId: taskIdOf(task),
            priority: priorityOf(task),
            isProtected: false,
          });
          return true;
        }

        if (canDisplace(task, conflict)) {
          displaceTask(conflict.taskId);
          continue;
        }

        return false;
      }

      this.logger.warn(
        `tryKeepExistingSlot hit MAX_DISPLACEMENT_ITERATIONS for task ${taskIdOf(task)}`,
      );
      return false;
    };

    for (const task of manualTasks) {
      resultsByTaskId.set(
        taskIdOf(task),
        buildResult(task, new Date(task.scheduledStart!), new Date(task.scheduledEnd!)),
      );
    }

    let totalIterations = 0;
    while (queue.length > 0) {
      totalIterations++;
      if (totalIterations > tasks.length * MAX_DISPLACEMENT_ITERATIONS) {
        this.logger.error('Scheduling loop exceeded max iterations — aborting');
        break;
      }

      const taskId = queue.shift()!;
      queuedTaskIds.delete(taskId);
      const task = taskById.get(taskId)!;
      const durationMs = task.durationMinutes * 60_000;
      let placed = false;

      // Skip tasks that are too long for the work window
      if (task.durationMinutes > workWindowMinutes) {
        this.logger.warn(
          `Task ${taskId} (${task.durationMinutes}min) exceeds work window (${workWindowMinutes}min) — deferring`,
        );
        const tomorrow = nextWorkdayStart(cursor);
        resultsByTaskId.set(
          taskId,
          buildResult(task, tomorrow, new Date(tomorrow.getTime() + durationMs), overdueFlags.get(taskId)),
        );
        continue;
      }

      removeOccupiedRangeForTask(taskId);
      resultsByTaskId.delete(taskId);

      if (tryKeepExistingSlot(task)) {
        continue;
      }

      let dayAdvanceCount = 0;
      while (!placed && dayAdvanceCount < MAX_DAY_ADVANCE) {
        cursor = normalizeCursor(cursor);
        const dayEnd = workEndForDay(cursor);
        const tentativeEnd = new Date(cursor.getTime() + durationMs);
        const overlappingRange = findConflictingRange(cursor, tentativeEnd);

        if (overlappingRange) {
          if (canDisplace(task, overlappingRange)) {
            displaceTask(overlappingRange.taskId);
            continue;
          }
          cursor = new Date(overlappingRange.end);
          continue;
        }

        if (tentativeEnd <= dayEnd) {
          resultsByTaskId.set(
            taskId,
            buildResult(task, cursor, tentativeEnd, overdueFlags.get(taskId)),
          );
          addOccupiedRange({
            start: new Date(cursor),
            end: tentativeEnd,
            taskId,
            priority: priorityOf(task),
            isProtected: false,
          });
          cursor = tentativeEnd;
          placed = true;
        } else {
          cursor = nextWorkdayStart(cursor);
          dayAdvanceCount++;
        }
      }

      if (!placed) {
        this.logger.warn(
          `Could not place task ${taskId} within ${MAX_DAY_ADVANCE} days — marking deferred`,
        );
        const fallback = nextWorkdayStart(new Date());
        resultsByTaskId.set(
          taskId,
          buildResult(task, fallback, new Date(fallback.getTime() + durationMs), overdueFlags.get(taskId)),
        );
      }
    }

    return [...resultsByTaskId.values()];
  }
}
