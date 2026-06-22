import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Schema as MongooseSchema } from 'mongoose';

export type DisruptionLogDocument = DisruptionLog & Document;

@Schema({ timestamps: true })
export class DisruptionLog {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true, index: true })
  userId: MongooseSchema.Types.ObjectId;

  @Prop({ required: true })
  lostMinutes: number;

  @Prop({ required: true })
  triggeredAt: Date;

  @Prop()
  tasksRescheduled?: number;

  @Prop()
  tasksDeferred?: number;
}

export const DisruptionLogSchema = SchemaFactory.createForClass(DisruptionLog);
