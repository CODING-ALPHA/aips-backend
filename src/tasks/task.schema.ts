import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Schema as MongooseSchema } from 'mongoose';

export type TaskPriority = 'high' | 'medium' | 'low';
export type TaskStatus = 'pending' | 'in_progress' | 'complete' | 'deferred';

export type TaskDocument = Task & Document;

@Schema({ timestamps: true })
export class Task {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true, index: true })
  userId: MongooseSchema.Types.ObjectId;

  @Prop({ type: String, required: true, maxlength: 100 })
  title: string;

  @Prop({ type: String, maxlength: 500 })
  description?: string;

  @Prop({ type: Number, required: true, min: 1 })
  durationMinutes: number;

  @Prop({ type: String, enum: ['high', 'medium', 'low'], required: true })
  priority: TaskPriority;

  @Prop({ type: Date, required: true })
  deadline: Date;

  @Prop({ type: Date })
  scheduledStart?: Date;

  @Prop({ type: Date })
  scheduledEnd?: Date;

  @Prop({
    type: String,
    enum: ['pending', 'in_progress', 'complete', 'deferred'],
    default: 'pending',
  })
  status: TaskStatus;

  @Prop({ type: Date })
  deferredToDate?: Date;

  @Prop({ type: Date })
  completedAt?: Date;

  @Prop({ type: Boolean, default: false })
  isManualOverride: boolean;
}

export const TaskSchema = SchemaFactory.createForClass(Task);

// Compound indexes for common queries
TaskSchema.index({ userId: 1, status: 1 });
TaskSchema.index({ userId: 1, scheduledStart: 1 });
TaskSchema.index({ userId: 1, deadline: 1 });
