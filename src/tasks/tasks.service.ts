import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Task, TaskDocument } from './task.schema';
import { CreateTaskDto } from './dto/create-task.dto';
import { UpdateTaskDto } from './dto/update-task.dto';

@Injectable()
export class TasksService {
  private readonly logger = new Logger(TasksService.name);

  constructor(@InjectModel(Task.name) private taskModel: Model<TaskDocument>) {}

  private oid(id: string) {
    return new Types.ObjectId(id);
  }

  private baseFilter(userId: string, taskId?: string) {
    const q: Record<string, unknown> = { userId: this.oid(userId) };
    if (taskId) q._id = this.oid(taskId);
    return q;
  }

  async create(userId: string, dto: CreateTaskDto): Promise<TaskDocument> {
    const task = new this.taskModel({
      ...dto,
      userId: this.oid(userId),
      deadline: new Date(dto.deadline),
      ...(dto.scheduledStart ? { scheduledStart: new Date(dto.scheduledStart) } : {}),
      ...(dto.scheduledEnd   ? { scheduledEnd:   new Date(dto.scheduledEnd)   } : {}),
    });
    return task.save();
  }

  async findAll(
    userId: string,
    filters: { date?: string; status?: string; priority?: string },
  ): Promise<TaskDocument[]> {
    const query = this.baseFilter(userId);

    if (filters.status) query.status = filters.status;
    if (filters.priority) query.priority = filters.priority;

    if (filters.date) {
      const day = new Date(filters.date + 'T00:00:00');
      const next = new Date(day);
      next.setDate(next.getDate() + 1);
      query.scheduledStart = { $gte: day, $lt: next };
    }

    return this.taskModel.find(query).sort({ deadline: 1 }).exec();
  }

  async findOne(userId: string, taskId: string): Promise<TaskDocument> {
    const task = await this.taskModel.findOne(this.baseFilter(userId, taskId)).exec();
    if (!task) throw new NotFoundException('Task not found');
    return task;
  }

  async update(userId: string, taskId: string, dto: UpdateTaskDto): Promise<TaskDocument> {
    const patch: Record<string, unknown> = {};
    if (dto.title !== undefined) patch.title = dto.title;
    if (dto.description !== undefined) patch.description = dto.description;
    if (dto.durationMinutes !== undefined) patch.durationMinutes = dto.durationMinutes;
    if (dto.priority !== undefined) patch.priority = dto.priority;
    if (dto.deadline) patch.deadline = new Date(dto.deadline);
    if (dto.scheduledStart) patch.scheduledStart = new Date(dto.scheduledStart);
    if (dto.scheduledEnd) patch.scheduledEnd = new Date(dto.scheduledEnd);
    if (dto.isManualOverride !== undefined) patch.isManualOverride = dto.isManualOverride;

    // Auto-compute scheduledEnd if scheduledStart is set but not scheduledEnd
    if (dto.scheduledStart && !dto.scheduledEnd) {
      const existing = await this.taskModel.findOne(this.baseFilter(userId, taskId)).exec();
      if (existing) {
        const duration = dto.durationMinutes ?? existing.durationMinutes;
        const start = new Date(dto.scheduledStart);
        patch.scheduledEnd = new Date(start.getTime() + duration * 60_000);
      }
    }

    const task = await this.taskModel
      .findOneAndUpdate(this.baseFilter(userId, taskId), { $set: patch }, { new: true })
      .exec();
    if (!task) throw new NotFoundException('Task not found');
    return task as unknown as TaskDocument;
  }

  async remove(userId: string, taskId: string): Promise<{ deleted: boolean }> {
    const result = await this.taskModel
      .findOneAndDelete(this.baseFilter(userId, taskId))
      .exec();
    if (!result) throw new NotFoundException('Task not found');
    return { deleted: true };
  }

  async findNonComplete(userId: string): Promise<TaskDocument[]> {
    return this.taskModel
      .find({ userId: this.oid(userId), status: { $ne: 'complete' } } as any)
      .sort({ deadline: 1 })
      .exec();
  }

  async applyScheduleResults(
    userId: string,
    results: {
      taskId: string;
      scheduledStart: Date;
      scheduledEnd: Date;
      status: 'scheduled' | 'deferred';
      taskStatus: 'pending' | 'in_progress' | 'deferred';
      deferredToDate?: Date;
    }[],
  ): Promise<void> {
    await Promise.all(
      results.map(async (r) => {
        const setPatch: Record<string, unknown> = {
          scheduledStart: r.scheduledStart,
          scheduledEnd: r.scheduledEnd,
          status: r.taskStatus,
        };
        const update: Record<string, unknown> = { $set: setPatch };

        if (r.status === 'deferred') {
          if (r.deferredToDate) setPatch.deferredToDate = r.deferredToDate;
        } else {
          update.$unset = { deferredToDate: 1 };
        }

        const result = await this.taskModel
          .findOneAndUpdate(
            { _id: this.oid(r.taskId), userId: this.oid(userId) } as any,
            update,
          )
          .exec();

        if (!result) {
          this.logger.warn(
            `applyScheduleResults: task ${r.taskId} not found — ghost slot`,
          );
        }
      }),
    );
  }

  async markComplete(userId: string, taskId: string): Promise<TaskDocument> {
    // scheduledStart/scheduledEnd are kept so the task remains visible in the
    // Today view (date filter uses scheduledStart) and shows what slot it held.
    const task = await this.taskModel
      .findOneAndUpdate(
        this.baseFilter(userId, taskId),
        {
          $set: { status: 'complete', completedAt: new Date() },
          $unset: { deferredToDate: 1 },
        },
        { new: true },
      )
      .exec();
    if (!task) throw new NotFoundException('Task not found');
    return task as unknown as TaskDocument;
  }
}
