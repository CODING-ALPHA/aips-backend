import {
  Controller,
  Get,
  Post,
  Body,
  Request,
  UseGuards,
  NotFoundException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { SchedulingService } from './scheduling.service';
import { TasksService } from '../tasks/tasks.service';
import { UsersService } from '../users/users.service';
import { DisruptionLog, DisruptionLogDocument } from './disruption-log.schema';

@UseGuards(JwtAuthGuard)
@Controller('schedule')
export class ScheduleController {
  private readonly logger = new Logger(ScheduleController.name);

  constructor(
    private schedulingService: SchedulingService,
    private tasksService: TasksService,
    private usersService: UsersService,
    @InjectModel(DisruptionLog.name)
    private disruptionLogModel: Model<DisruptionLogDocument>,
  ) {}

  private dayStart(dateStr?: string): Date {
    const d = dateStr ? new Date(dateStr) : new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  }

  private overlapMinutes(
    startA: Date,
    endA: Date,
    startB: Date,
    endB: Date,
  ): number {
    const overlapStart = Math.max(startA.getTime(), startB.getTime());
    const overlapEnd = Math.min(endA.getTime(), endB.getTime());
    return overlapEnd > overlapStart
      ? Math.round((overlapEnd - overlapStart) / 60_000)
      : 0;
  }

  private computeLostMinutesForNow(
    tasks: Array<{
      status: string;
      scheduledStart?: Date;
      scheduledEnd?: Date;
    }>,
    workStart: Date,
    now: Date,
  ): number {
    return tasks.reduce((total, task) => {
      if (
        task.status === 'complete' ||
        !task.scheduledStart ||
        !task.scheduledEnd ||
        task.scheduledEnd <= workStart ||
        task.scheduledStart >= now
      ) {
        return total;
      }

      return (
        total +
        this.overlapMinutes(task.scheduledStart, task.scheduledEnd, workStart, now)
      );
    }, 0);
  }

  private needsInitialScheduling(
    tasks: Array<{
      status: string;
      scheduledStart?: Date;
      scheduledEnd?: Date;
      isManualOverride?: boolean;
    }>,
  ): boolean {
    return tasks.some(
      (task) =>
        !task.isManualOverride &&
        task.status !== 'deferred' &&
        (!task.scheduledStart || !task.scheduledEnd),
    );
  }

  private validateWorkTimes(workStart: string, workEnd: string) {
    const [sh, sm] = workStart.split(':').map(Number);
    const [eh, em] = workEnd.split(':').map(Number);
    const startMin = sh * 60 + sm;
    const endMin = eh * 60 + em;
    if (startMin >= endMin) {
      throw new BadRequestException(
        'User work start time must be before work end time. Please update your profile settings.',
      );
    }
  }

  private async runSchedule(
    userId: string,
    workStart: string,
    workEnd: string,
    targetDate: Date,
    options?: {
      preserveInProgress?: boolean;
    },
  ) {
    this.validateWorkTimes(workStart, workEnd);

    const tasks = await this.tasksService.findNonComplete(userId);

    // Build blocked ranges for in_progress tasks so they aren't displaced
    const alreadyBlockedRanges: { start: Date; end: Date }[] = [];
    if (options?.preserveInProgress) {
      for (const task of tasks) {
        if (
          task.status === 'in_progress' &&
          task.scheduledStart &&
          task.scheduledEnd
        ) {
          alreadyBlockedRanges.push({
            start: new Date(task.scheduledStart),
            end: new Date(task.scheduledEnd),
          });
        }
      }
    }

    const results = this.schedulingService.schedule({
      tasks,
      workStart,
      workEnd,
      targetDate,
      alreadyBlockedRanges,
    });
    await this.tasksService.applyScheduleResults(userId, results);
    return this.tasksService.findNonComplete(userId);
  }

  @Get('today')
  async today(@Request() req: any) {
    const userId = req.user.userId;
    const user = await this.usersService.findById(userId);
    if (!user) throw new NotFoundException();
    const tasks = await this.tasksService.findNonComplete(userId);
    if (!this.needsInitialScheduling(tasks)) {
      return tasks;
    }
    return this.runSchedule(
      userId,
      user.workStartTime,
      user.workEndTime,
      this.dayStart(),
      { preserveInProgress: true },
    );
  }

  @Post('disrupt')
  async disrupt(@Request() req: any) {
    const userId = req.user.userId;
    const user = await this.usersService.findById(userId);
    if (!user) throw new NotFoundException();

    this.validateWorkTimes(user.workStartTime, user.workEndTime);

    const targetDate = this.dayStart();
    const now = new Date();
    now.setSeconds(0, 0);
    const [wh, wm] = user.workStartTime.split(':').map(Number);
    const [eh, em] = user.workEndTime.split(':').map(Number);
    const originalStart = new Date(targetDate);
    originalStart.setHours(wh, wm, 0, 0);
    const workEndToday = new Date(targetDate);
    workEndToday.setHours(eh, em, 0, 0);
    const effectiveStart = new Date(
      Math.max(now.getTime(), originalStart.getTime()),
    );

    const tasks = await this.tasksService.findNonComplete(userId);
    const lostMinutes = this.computeLostMinutesForNow(
      tasks,
      originalStart,
      new Date(Math.min(effectiveStart.getTime(), workEndToday.getTime())),
    );

    // Protect in_progress tasks from displacement
    const alreadyBlockedRanges: { start: Date; end: Date }[] = [];
    for (const task of tasks) {
      if (
        task.status === 'in_progress' &&
        task.scheduledStart &&
        task.scheduledEnd
      ) {
        alreadyBlockedRanges.push({
          start: new Date(task.scheduledStart),
          end: new Date(task.scheduledEnd),
        });
      }
    }

    const results = this.schedulingService.schedule({
      tasks,
      workStart: user.workStartTime,
      workEnd: user.workEndTime,
      targetDate,
      startAt: effectiveStart,
      alreadyBlockedRanges,
      preserveExistingSlots: true,
      preserveExistingSlotsFrom: effectiveStart,
    });

    const tasksRescheduled = results.filter((r) => r.status === 'scheduled').length;
    const tasksDeferred = results.filter((r) => r.status === 'deferred').length;

    await this.tasksService.applyScheduleResults(userId, results);

    await this.disruptionLogModel.create({
      userId,
      lostMinutes,
      triggeredAt: new Date(),
      tasksRescheduled,
      tasksDeferred,
    });

    const updatedTasks = await this.tasksService.findNonComplete(userId);
    return { updatedTasks, tasksRescheduled, tasksDeferred };
  }

  @Post('recalculate')
  async recalculate(@Request() req: any, @Body() body: { date: string }) {
    const userId = req.user.userId;
    const user = await this.usersService.findById(userId);
    if (!user) throw new NotFoundException();
    return this.runSchedule(
      userId,
      user.workStartTime,
      user.workEndTime,
      this.dayStart(body.date),
      { preserveInProgress: true },
    );
  }
}
