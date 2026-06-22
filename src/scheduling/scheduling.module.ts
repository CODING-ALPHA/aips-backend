import { Module, forwardRef } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { DisruptionLog, DisruptionLogSchema } from './disruption-log.schema';
import { SchedulingService } from './scheduling.service';
import { ScheduleController } from './schedule.controller';
import { TasksModule } from '../tasks/tasks.module';
import { UsersModule } from '../users/users.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: DisruptionLog.name, schema: DisruptionLogSchema },
    ]),
    forwardRef(() => TasksModule),
    UsersModule,
  ],
  providers: [SchedulingService],
  controllers: [ScheduleController],
  exports: [SchedulingService],
})
export class SchedulingModule {}
