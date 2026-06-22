import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  Request,
  UseGuards,
  NotFoundException,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { TasksService } from './tasks.service';
import { UsersService } from '../users/users.service';
import { SchedulingService } from '../scheduling/scheduling.service';
import { CreateTaskDto } from './dto/create-task.dto';
import { UpdateTaskDto } from './dto/update-task.dto';

@UseGuards(JwtAuthGuard)
@Controller('tasks')
export class TasksController {
  constructor(
    private tasksService: TasksService,
    private usersService: UsersService,
    private schedulingService: SchedulingService,
  ) {}

  private async triggerReschedule(userId: string) {
    const user = await this.usersService.findById(userId);
    if (!user) return;
    const tasks = await this.tasksService.findNonComplete(userId);
    const today = new Date();
    today.setHours(0, 0, 0, 0);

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
      targetDate: today,
      alreadyBlockedRanges,
    });
    await this.tasksService.applyScheduleResults(userId, results);
  }

  @Get()
  findAll(
    @Request() req: any,
    @Query('date') date?: string,
    @Query('status') status?: string,
    @Query('priority') priority?: string,
  ) {
    return this.tasksService.findAll(req.user.userId, { date, status, priority });
  }

  @Post()
  async create(@Request() req: any, @Body() dto: CreateTaskDto) {
    const task = await this.tasksService.create(req.user.userId, dto);
    // Trigger reschedule after new task added
    await this.triggerReschedule(req.user.userId);
    return task;
  }

  @Get(':id')
  findOne(@Request() req: any, @Param('id') id: string) {
    return this.tasksService.findOne(req.user.userId, id);
  }

  @Patch(':id')
  async update(@Request() req: any, @Param('id') id: string, @Body() dto: UpdateTaskDto) {
    const task = await this.tasksService.update(req.user.userId, id, dto);
    // Trigger reschedule if priority or duration changed
    if (dto.priority !== undefined || dto.durationMinutes !== undefined) {
      await this.triggerReschedule(req.user.userId);
    }
    return task;
  }

  @Delete(':id')
  async remove(@Request() req: any, @Param('id') id: string) {
    const result = await this.tasksService.remove(req.user.userId, id);
    // Freed slot — reschedule remaining tasks
    await this.triggerReschedule(req.user.userId);
    return result;
  }

  @Patch(':id/complete')
  async markComplete(@Request() req: any, @Param('id') id: string) {
    const task = await this.tasksService.markComplete(req.user.userId, id);
    // Freed slot — reschedule remaining tasks
    await this.triggerReschedule(req.user.userId);
    return task;
  }
}
