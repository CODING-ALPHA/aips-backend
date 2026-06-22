import { NotFoundException } from '@nestjs/common';
import { ScheduleController } from './schedule.controller';
import { SchedulingService } from './scheduling.service';
import { TasksService } from '../tasks/tasks.service';
import { UsersService } from '../users/users.service';

describe('ScheduleController', () => {
  let controller: ScheduleController;
  let schedulingService: { schedule: jest.Mock };
  let tasksService: { findNonComplete: jest.Mock; applyScheduleResults: jest.Mock };
  let usersService: { findById: jest.Mock };
  let disruptionLogModel: { create: jest.Mock };

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 4, 8, 10, 15, 0, 0));

    schedulingService = {
      schedule: jest.fn(),
    };
    tasksService = {
      findNonComplete: jest.fn(),
      applyScheduleResults: jest.fn(),
    };
    usersService = {
      findById: jest.fn(),
    };
    disruptionLogModel = {
      create: jest.fn(),
    };

    controller = new ScheduleController(
      schedulingService as unknown as SchedulingService,
      tasksService as unknown as TasksService,
      usersService as unknown as UsersService,
      disruptionLogModel as any,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('returns existing scheduled tasks on today without recalculating', async () => {
    const tasks = [
      {
        _id: 'scheduled-1',
        status: 'pending',
        scheduledStart: new Date(2026, 4, 8, 11, 0, 0, 0),
        scheduledEnd: new Date(2026, 4, 8, 12, 0, 0, 0),
      },
      {
        _id: 'deferred-1',
        status: 'deferred',
      },
    ];

    usersService.findById.mockResolvedValue({
      _id: 'user-1',
      workStartTime: '08:00',
      workEndTime: '17:00',
    });
    tasksService.findNonComplete.mockResolvedValue(tasks);

    const result = await controller.today({ user: { userId: 'user-1' } });

    expect(result).toBe(tasks);
    expect(schedulingService.schedule).not.toHaveBeenCalled();
    expect(tasksService.applyScheduleResults).not.toHaveBeenCalled();
  });

  it('bootstraps today schedule when unfinished tasks have no scheduled slot yet', async () => {
    const unscheduledTasks = [
      {
        _id: 'task-1',
        status: 'pending',
      },
    ];
    const scheduledResults = [
      {
        taskId: 'task-1',
        scheduledStart: new Date(2026, 4, 8, 8, 0, 0, 0),
        scheduledEnd: new Date(2026, 4, 8, 9, 0, 0, 0),
        status: 'scheduled' as const,
        taskStatus: 'pending' as const,
      },
    ];
    const updatedTasks = [
      {
        _id: 'task-1',
        status: 'pending',
        scheduledStart: new Date(2026, 4, 8, 8, 0, 0, 0),
        scheduledEnd: new Date(2026, 4, 8, 9, 0, 0, 0),
      },
    ];

    usersService.findById.mockResolvedValue({
      _id: 'user-1',
      workStartTime: '08:00',
      workEndTime: '17:00',
    });
    tasksService.findNonComplete
      .mockResolvedValueOnce(unscheduledTasks)
      .mockResolvedValueOnce(unscheduledTasks)
      .mockResolvedValueOnce(updatedTasks);
    schedulingService.schedule.mockReturnValue(scheduledResults);
    tasksService.applyScheduleResults.mockResolvedValue(undefined);

    const result = await controller.today({ user: { userId: 'user-1' } });

    expect(schedulingService.schedule).toHaveBeenCalledWith({
      tasks: unscheduledTasks,
      workStart: '08:00',
      workEnd: '17:00',
      targetDate: new Date(2026, 4, 8, 0, 0, 0, 0),
    });
    expect(tasksService.applyScheduleResults).toHaveBeenCalledWith(
      'user-1',
      scheduledResults,
    );
    expect(result).toEqual(updatedTasks);
  });

  it('computes lost time automatically from unfinished scheduled work and current time', async () => {
    const now = new Date(2026, 4, 8, 10, 15, 0, 0);
    const targetDate = new Date(2026, 4, 8, 0, 0, 0, 0);
    const workStart = new Date(targetDate);
    workStart.setHours(8, 0, 0, 0);

    const tasks = [
      {
        _id: 'missed-1',
        status: 'pending',
        scheduledStart: new Date(2026, 4, 8, 8, 0, 0, 0),
        scheduledEnd: new Date(2026, 4, 8, 9, 0, 0, 0),
      },
      {
        _id: 'missed-2',
        status: 'in_progress',
        scheduledStart: new Date(2026, 4, 8, 9, 30, 0, 0),
        scheduledEnd: new Date(2026, 4, 8, 10, 30, 0, 0),
      },
      {
        _id: 'future',
        status: 'pending',
        scheduledStart: new Date(2026, 4, 8, 11, 0, 0, 0),
        scheduledEnd: new Date(2026, 4, 8, 12, 0, 0, 0),
      },
      {
        _id: 'unscheduled',
        status: 'deferred',
      },
    ];

    const scheduledResults = [
      {
        taskId: 'future',
        scheduledStart: new Date(2026, 4, 8, 11, 0, 0, 0),
        scheduledEnd: new Date(2026, 4, 8, 12, 0, 0, 0),
        status: 'scheduled' as const,
        taskStatus: 'pending' as const,
      },
    ];

    usersService.findById.mockResolvedValue({
      _id: 'user-1',
      workStartTime: '08:00',
      workEndTime: '17:00',
    });
    tasksService.findNonComplete
      .mockResolvedValueOnce(tasks)
      .mockResolvedValueOnce(['updated']);
    schedulingService.schedule.mockReturnValue(scheduledResults);
    tasksService.applyScheduleResults.mockResolvedValue(undefined);
    disruptionLogModel.create.mockResolvedValue(undefined);

    const result = await controller.disrupt({ user: { userId: 'user-1' } });

    expect(schedulingService.schedule).toHaveBeenCalledWith({
      tasks,
      workStart: '08:00',
      workEnd: '17:00',
      targetDate,
      startAt: now,
      preserveExistingSlots: true,
      preserveExistingSlotsFrom: now,
    });
    expect(disruptionLogModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-1',
        lostMinutes: 105,
      }),
    );
    expect(result).toEqual({
      updatedTasks: ['updated'],
      tasksRescheduled: 1,
      tasksDeferred: 0,
    });
    expect(tasksService.applyScheduleResults).toHaveBeenCalledWith(
      'user-1',
      scheduledResults,
    );
    expect(workStart.getHours()).toBe(8);
  });

  it('throws when the user record is missing', async () => {
    usersService.findById.mockResolvedValue(null);

    await expect(
      controller.disrupt({ user: { userId: 'missing-user' } }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
