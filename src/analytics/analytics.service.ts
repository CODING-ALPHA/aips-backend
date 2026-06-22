import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Task, TaskDocument } from '../tasks/task.schema';
import { DisruptionLog, DisruptionLogDocument } from '../scheduling/disruption-log.schema';

@Injectable()
export class AnalyticsService {
  constructor(
    @InjectModel(Task.name) private taskModel: Model<TaskDocument>,
    @InjectModel(DisruptionLog.name)
    private disruptionLogModel: Model<DisruptionLogDocument>,
  ) {}

  async getAnalytics(userId: string, period: '7d' | '30d') {
    const days = period === '30d' ? 30 : 7;
    const startDate = new Date(Date.now() - days * 24 * 3_600_000);
    const uid = new Types.ObjectId(userId);

    // Aggregate task stats grouped by scheduled day
    const dailyStats: {
      _id: { date: string; dayOfWeek: number };
      scheduled: number;
      completed: number;
      deferred: number;
    }[] = await this.taskModel.aggregate([
      {
        $match: {
          userId: uid,
          scheduledStart: { $exists: true, $gte: startDate },
        },
      },
      {
        $group: {
          _id: {
            date: { $dateToString: { format: '%Y-%m-%d', date: '$scheduledStart' } },
            dayOfWeek: { $dayOfWeek: '$scheduledStart' },
          },
          scheduled: { $sum: 1 },
          completed: {
            $sum: { $cond: [{ $eq: ['$status', 'complete'] }, 1, 0] },
          },
          deferred: {
            $sum: { $cond: [{ $eq: ['$status', 'deferred'] }, 1, 0] },
          },
        },
      },
      { $sort: { '_id.date': 1 } },
    ]);

    // Disruption log by day
    const disruptionStats: { _id: string; count: number }[] =
      await this.disruptionLogModel.aggregate([
        { $match: { userId: uid, triggeredAt: { $gte: startDate } } },
        {
          $group: {
            _id: { $dateToString: { format: '%Y-%m-%d', date: '$triggeredAt' } },
            count: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
      ]);

    const safeRate = (n: number, d: number) => (d > 0 ? n / d : 0);

    const dailyCompletionRate = dailyStats.map((d) => ({
      date: d._id.date,
      completed: d.completed,
      scheduled: d.scheduled,
      rate: safeRate(d.completed, d.scheduled),
    }));

    const deferralRate = dailyStats.map((d) => ({
      date: d._id.date,
      deferred: d.deferred,
      scheduled: d.scheduled,
      rate: safeRate(d.deferred, d.scheduled),
    }));

    const totalScheduled = dailyStats.reduce((s, d) => s + d.scheduled, 0);
    const totalCompleted = dailyStats.reduce((s, d) => s + d.completed, 0);
    const avgTasksPerDay =
      dailyStats.length > 0 ? totalScheduled / dailyStats.length : 0;

    const lifeHappenedEvents = disruptionStats.map((d) => ({
      date: d._id,
      count: d.count,
    }));

    // Insight: Monday (dayOfWeek=2) vs all weekdays (2–6)
    const weekdays = dailyStats.filter(
      (d) => d._id.dayOfWeek >= 2 && d._id.dayOfWeek <= 6,
    );
    const mondays = weekdays.filter((d) => d._id.dayOfWeek === 2);

    let insight = 'Keep up the great work!';
    if (weekdays.length > 0 && mondays.length > 0) {
      const weekdayAvg =
        weekdays.reduce((s, d) => s + safeRate(d.completed, d.scheduled), 0) /
        weekdays.length;
      const mondayAvg =
        mondays.reduce((s, d) => s + safeRate(d.completed, d.scheduled), 0) /
        mondays.length;
      if (mondayAvg < weekdayAvg) insight = 'You tend to over-plan Mondays';
    }

    const completionPercent =
      totalScheduled > 0
        ? Math.round((totalCompleted / totalScheduled) * 100)
        : 0;

    return {
      dailyCompletionRate,
      deferralRate,
      avgTasksPerDay,
      lifeHappenedEvents,
      summary: { completionPercent, insight },
    };
  }
}
