import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import * as bcrypt from 'bcrypt';

export type UserDocument = User & Document;

@Schema({ timestamps: true })
export class User {
  @Prop({ required: true })
  name: string;

  @Prop({ required: true, unique: true, lowercase: true })
  email: string;

  @Prop({ required: true })
  passwordHash: string;

  @Prop({ default: '08:00' })
  workStartTime: string;

  @Prop({ default: '18:00' })
  workEndTime: string;

  @Prop({ default: true })
  notificationsEnabled: boolean;

  @Prop({ default: 'UTC' })
  timezone: string;

  @Prop()
  refreshTokenHash?: string;

  @Prop()
  refreshTokenExpiresAt?: Date;
}

export const UserSchema = SchemaFactory.createForClass(User);

UserSchema.virtual('password').set(function (this: any, password: string) {
  this._password = password;
});

UserSchema.pre('validate', async function (this: any) {
  if (this._password) {
    this.passwordHash = await bcrypt.hash(this._password, 10);
    this._password = undefined;
  }
});
