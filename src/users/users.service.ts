import { ConflictException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { User, UserDocument } from './user.schema';

@Injectable()
export class UsersService {
  constructor(@InjectModel(User.name) private userModel: Model<UserDocument>) {}

  async create(data: { name: string; email: string; password: string }): Promise<UserDocument> {
    const user = new this.userModel({ name: data.name, email: data.email });
    (user as any).password = data.password;
    try {
      return await user.save();
    } catch (err: any) {
      if (err?.code === 11000) {
        throw new ConflictException('An account with this email already exists');
      }
      throw err;
    }
  }

  async findByEmail(email: string): Promise<UserDocument | null> {
    return this.userModel.findOne({ email: email.toLowerCase() }).exec();
  }

  async findById(id: string): Promise<UserDocument | null> {
    return this.userModel.findById(id).exec();
  }

  async update(id: string, data: Record<string, unknown>): Promise<UserDocument | null> {
    try {
      return await this.userModel
        .findByIdAndUpdate(id, { $set: data }, { new: true })
        .exec();
    } catch (err: any) {
      if (err?.code === 11000) {
        throw new ConflictException('An account with this email already exists');
      }
      throw err;
    }
  }
}
