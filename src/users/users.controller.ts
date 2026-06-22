import {
  Controller,
  Get,
  Patch,
  Body,
  Request,
  UseGuards,
  NotFoundException,
  BadRequestException,
  UnauthorizedException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { UsersService } from './users.service';
import { UpdateUserDto } from './dto/update-user.dto';

@UseGuards(JwtAuthGuard)
@Controller('users')
export class UsersController {
  constructor(private usersService: UsersService) {}

  @Get('me')
  async getMe(@Request() req: any) {
    const user = await this.usersService.findById(req.user.userId);
    if (!user) throw new NotFoundException();
    const obj = user.toObject() as any;
    delete obj.passwordHash;
    delete obj.refreshTokenHash;
    delete obj.refreshTokenExpiresAt;
    return obj;
  }

  @Patch('me')
  async updateMe(
    @Request() req: any,
    @Body() body: UpdateUserDto,
  ) {
    const user = await this.usersService.findById(req.user.userId);
    if (!user) throw new NotFoundException();

    // Email change requires current password verification and invalidates the session
    if (body.email !== undefined && body.email.toLowerCase() !== user.email) {
      if (!body.currentPassword) {
        throw new BadRequestException('currentPassword is required to change your email');
      }
      const passwordValid = await bcrypt.compare(body.currentPassword, user.passwordHash);
      if (!passwordValid) {
        throw new UnauthorizedException('Current password is incorrect');
      }
    }

    // Validate work time order if either field is provided
    const effectiveStart = body.workStartTime ?? user.workStartTime;
    const effectiveEnd = body.workEndTime ?? user.workEndTime;
    if (effectiveStart && effectiveEnd) {
      const [sh, sm] = effectiveStart.split(':').map(Number);
      const [eh, em] = effectiveEnd.split(':').map(Number);
      if (sh * 60 + sm >= eh * 60 + em) {
        throw new BadRequestException('workStartTime must be before workEndTime');
      }
    }

    const patch: Record<string, unknown> = {};
    if (body.name !== undefined) patch.name = body.name;
    if (body.email !== undefined) patch.email = body.email;
    if (body.workStartTime !== undefined) patch.workStartTime = body.workStartTime;
    if (body.workEndTime !== undefined) patch.workEndTime = body.workEndTime;
    if (body.notificationsEnabled !== undefined) patch.notificationsEnabled = body.notificationsEnabled;
    if (body.timezone !== undefined) patch.timezone = body.timezone;

    // On email change, invalidate refresh token so the old JWT email claim can't be reused
    if (patch.email) {
      patch.refreshTokenHash = null;
      patch.refreshTokenExpiresAt = null;
    }

    const updated = await this.usersService.update(req.user.userId, patch);
    if (!updated) throw new NotFoundException();
    const obj = updated.toObject() as any;
    delete obj.passwordHash;
    delete obj.refreshTokenHash;
    delete obj.refreshTokenExpiresAt;
    return obj;
  }
}
