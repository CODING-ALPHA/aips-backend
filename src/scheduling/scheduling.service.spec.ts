import { SchedulingService } from './scheduling.service';
import { TaskDocument } from '../tasks/task.schema';

function makeTask(opts: {
  id: string;
  priority: 'high' | 'medium' | 'low';
  durationMinutes: number;
  deadline?: Date;
  status?: string;
  isManualOverride?: boolean;
  scheduledStart?: Date;
  scheduledEnd?: Date;
}): TaskDocument {
  return {
    _id: opts.id,
    priority: opts.priority,
    durationMinutes: opts.durationMinutes,
    deadline: opts.deadline ?? new Date(Date.now() + 7 * 24 * 3600_000),
    status: opts.status ?? 'pending',
    isManualOverride: opts.isManualOverride ?? false,
    scheduledStart: opts.scheduledStart,
    scheduledEnd: opts.scheduledEnd,
  } as unknown as TaskDocument;
}

describe('SchedulingService', () => {
  let svc: SchedulingService;
  let targetDate: Date;
  let workStartDate: Date;
  let workEndDate: Date;

  beforeEach(() => {
    svc = new SchedulingService();
    targetDate = new Date();
    targetDate.setHours(0, 0, 0, 0);
    workStartDate = new Date(targetDate);
    workStartDate.setHours(8, 0, 0, 0);
    workEndDate = new Date(targetDate);
    workEndDate.setHours(16, 0, 0, 0);
  });

  const WORK_START = '08:00';
  const WORK_END = '16:00'; // 8-hour = 480 min window

  it('schedules 3 tasks in WSJF order without overlap', () => {
    // Same deadline → urgency factor is equal → ordering is purely priority/duration
    // Scores: high/120 = 0.025, medium/120 = 0.0167, low/120 = 0.0083
    const DEADLINE = new Date(Date.now() + 7 * 24 * 3600_000);
    const tasks = [
      makeTask({ id: 'c', priority: 'low',    durationMinutes: 120, deadline: DEADLINE }),
      makeTask({ id: 'b', priority: 'medium', durationMinutes: 120, deadline: DEADLINE }),
      makeTask({ id: 'a', priority: 'high',   durationMinutes: 120, deadline: DEADLINE }),
    ];

    const results = svc.schedule({ tasks, workStart: WORK_START, workEnd: WORK_END, targetDate });

    expect(results).toHaveLength(3);
    expect(results.every((r) => r.status === 'scheduled')).toBe(true);

    const byId = new Map(results.map((r) => [r.taskId, r]));
    const a = byId.get('a')!;
    const b = byId.get('b')!;
    const c = byId.get('c')!;

    // WSJF order: high before medium before low
    expect(a.scheduledStart.getTime()).toBeLessThan(b.scheduledStart.getTime());
    expect(b.scheduledStart.getTime()).toBeLessThan(c.scheduledStart.getTime());

    // No gap between consecutive tasks
    expect(a.scheduledEnd.getTime()).toBe(b.scheduledStart.getTime());
    expect(b.scheduledEnd.getTime()).toBe(c.scheduledStart.getTime());

    // Correct durations (120 min each)
    [a, b, c].forEach((r) => {
      expect(r.scheduledEnd.getTime() - r.scheduledStart.getTime()).toBe(120 * 60_000);
    });

    // First task starts at workStart
    expect(a.scheduledStart.getTime()).toBe(workStartDate.getTime());
  });

  it('defers task that overflows the work window to next day at workStart', () => {
    // Scores: high/240 = 0.0125, medium/180 = 0.0111, low/120 = 0.0083
    // Schedule: t1 08:00-12:00 (240 min), t2 12:00-15:00 (180 min) → only 60 min left, t3 needs 120 → deferred
    const DEADLINE = new Date(Date.now() + 7 * 24 * 3600_000);
    const tasks = [
      makeTask({ id: 't1', priority: 'high',   durationMinutes: 240, deadline: DEADLINE }),
      makeTask({ id: 't2', priority: 'medium', durationMinutes: 180, deadline: DEADLINE }),
      makeTask({ id: 't3', priority: 'low',    durationMinutes: 120, deadline: DEADLINE }),
    ];

    const results = svc.schedule({ tasks, workStart: WORK_START, workEnd: WORK_END, targetDate });

    expect(results).toHaveLength(3);
    const byId = new Map(results.map((r) => [r.taskId, r]));

    expect(byId.get('t1')!.status).toBe('scheduled'); // 08:00–12:00
    expect(byId.get('t2')!.status).toBe('scheduled'); // 12:00–15:00
    expect(byId.get('t3')!.status).toBe('deferred');  // 60 min remain, needs 120

    const deferred = byId.get('t3')!;
    expect(deferred.deferredToDate).toBeDefined();

    // deferredToDate = tomorrow at workStart (08:00)
    const expectedTomorrow = new Date(targetDate);
    expectedTomorrow.setDate(expectedTomorrow.getDate() + 1);
    expectedTomorrow.setHours(8, 0, 0, 0);
    expect(deferred.deferredToDate!.getTime()).toBe(expectedTomorrow.getTime());
  });

  it('preserves isManualOverride task times and treats its slot as blocked', () => {
    // Manual task occupies 09:00–10:00
    // reg1 (high) should go 08:00–09:00 (before manual)
    // reg2 (low) should advance past the manual block → 10:00–11:00
    const DEADLINE = new Date(Date.now() + 7 * 24 * 3600_000);

    const manualStart = new Date(targetDate);
    manualStart.setHours(9, 0, 0, 0);
    const manualEnd = new Date(targetDate);
    manualEnd.setHours(10, 0, 0, 0);

    const tasks = [
      makeTask({
        id: 'manual',
        priority: 'medium',
        durationMinutes: 60,
        deadline: DEADLINE,
        isManualOverride: true,
        scheduledStart: manualStart,
        scheduledEnd: manualEnd,
        status: 'in_progress',
      }),
      makeTask({ id: 'reg1', priority: 'high', durationMinutes: 60, deadline: DEADLINE }),
      makeTask({ id: 'reg2', priority: 'low',  durationMinutes: 60, deadline: DEADLINE }),
    ];

    const results = svc.schedule({ tasks, workStart: WORK_START, workEnd: WORK_END, targetDate });

    expect(results).toHaveLength(3);
    const byId = new Map(results.map((r) => [r.taskId, r]));

    // Manual task: times unchanged, status = scheduled
    const manual = byId.get('manual')!;
    expect(manual.scheduledStart.getTime()).toBe(manualStart.getTime());
    expect(manual.scheduledEnd.getTime()).toBe(manualEnd.getTime());
    expect(manual.status).toBe('scheduled');

    // reg1 (high): scheduled 08:00–09:00 (before the blocked 09:00–10:00 slot)
    const reg1 = byId.get('reg1')!;
    expect(reg1.status).toBe('scheduled');
    expect(reg1.scheduledStart.getTime()).toBe(workStartDate.getTime());
    expect(reg1.scheduledEnd.getTime()).toBe(manualStart.getTime());

    // reg2 (low): cursor advanced past block → scheduled 10:00–11:00
    const reg2 = byId.get('reg2')!;
    expect(reg2.status).toBe('scheduled');
    expect(reg2.scheduledStart.getTime()).toBe(manualEnd.getTime());
    expect(reg2.scheduledEnd.getTime()).toBe(manualEnd.getTime() + 60 * 60_000);
  });

  it('keeps an equal-priority occupied slot intact during disruption and moves the challenger', () => {
    const occupantStart = new Date(targetDate);
    occupantStart.setHours(9, 0, 0, 0);
    const occupantEnd = new Date(targetDate);
    occupantEnd.setHours(10, 0, 0, 0);

    const occupantDeadline = new Date(Date.now() + 3 * 24 * 3600_000);
    const challengerDeadline = new Date(Date.now() + 1 * 24 * 3600_000);

    const tasks = [
      makeTask({
        id: 'occupied',
        priority: 'medium',
        durationMinutes: 60,
        deadline: occupantDeadline,
        scheduledStart: occupantStart,
        scheduledEnd: occupantEnd,
      }),
      makeTask({
        id: 'challenger',
        priority: 'medium',
        durationMinutes: 60,
        deadline: challengerDeadline,
      }),
    ];

    const results = svc.schedule({
      tasks,
      workStart: '09:00',
      workEnd: '12:00',
      targetDate,
      preserveExistingSlots: true,
    });

    const byId = new Map(results.map((r) => [r.taskId, r]));
    const occupied = byId.get('occupied')!;
    const challenger = byId.get('challenger')!;

    expect(occupied.scheduledStart.getTime()).toBe(occupantStart.getTime());
    expect(occupied.scheduledEnd.getTime()).toBe(occupantEnd.getTime());
    expect(challenger.scheduledStart.getTime()).toBe(occupantEnd.getTime());
    expect(challenger.scheduledEnd.getTime()).toBe(
      occupantEnd.getTime() + 60 * 60_000,
    );
  });

  it('displaces a low-priority occupied slot for a higher-priority task without overlap', () => {
    const lowStart = new Date(targetDate);
    lowStart.setHours(9, 0, 0, 0);
    const lowEnd = new Date(targetDate);
    lowEnd.setHours(10, 0, 0, 0);

    const tasks = [
      makeTask({
        id: 'low',
        priority: 'low',
        durationMinutes: 60,
        deadline: new Date(Date.now() + 5 * 24 * 3600_000),
        scheduledStart: lowStart,
        scheduledEnd: lowEnd,
      }),
      makeTask({
        id: 'high',
        priority: 'high',
        durationMinutes: 60,
        deadline: new Date(Date.now() + 1 * 24 * 3600_000),
      }),
    ];

    const results = svc.schedule({
      tasks,
      workStart: '09:00',
      workEnd: '12:00',
      targetDate,
      preserveExistingSlots: true,
    });

    expect(results).toHaveLength(2);

    const byId = new Map(results.map((r) => [r.taskId, r]));
    const high = byId.get('high')!;
    const low = byId.get('low')!;

    expect(high.scheduledStart.getTime()).toBe(lowStart.getTime());
    expect(high.scheduledEnd.getTime()).toBe(lowEnd.getTime());
    expect(low.scheduledStart.getTime()).toBe(lowEnd.getTime());
    expect(low.scheduledEnd.getTime()).toBe(lowEnd.getTime() + 60 * 60_000);

    const [first, second] = [...results].sort(
      (a, b) => a.scheduledStart.getTime() - b.scheduledStart.getTime(),
    );
    expect(first.scheduledEnd.getTime()).toBeLessThanOrEqual(
      second.scheduledStart.getTime(),
    );
  });

  it('does not preserve occupied slots that start before the disruption time', () => {
    const pastStart = new Date(targetDate);
    pastStart.setHours(9, 0, 0, 0);
    const pastEnd = new Date(targetDate);
    pastEnd.setHours(10, 0, 0, 0);
    const disruptionStart = new Date(targetDate);
    disruptionStart.setHours(10, 15, 0, 0);

    const tasks = [
      makeTask({
        id: 'missed',
        priority: 'medium',
        durationMinutes: 60,
        deadline: new Date(Date.now() + 2 * 24 * 3600_000),
        scheduledStart: pastStart,
        scheduledEnd: pastEnd,
      }),
    ];

    const results = svc.schedule({
      tasks,
      workStart: WORK_START,
      workEnd: WORK_END,
      targetDate,
      startAt: disruptionStart,
      preserveExistingSlots: true,
      preserveExistingSlotsFrom: disruptionStart,
    });

    const missed = results[0];
    expect(missed.scheduledStart.getTime()).toBe(disruptionStart.getTime());
    expect(missed.scheduledEnd.getTime()).toBe(
      disruptionStart.getTime() + 60 * 60_000,
    );
  });
});
