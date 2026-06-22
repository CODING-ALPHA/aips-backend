import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';
import * as bcrypt from 'bcrypt';
import { UsersService } from '../users/users.service';

@Injectable()
export class AuthService {
  constructor(
    private usersService: UsersService,
    private jwtService: JwtService,
  ) {}

  private async buildTokens(userId: string, email: string) {
    const accessToken = this.jwtService.sign({ sub: userId, email });
    const refreshToken = randomUUID();
    const refreshTokenHash = await bcrypt.hash(refreshToken, 10);
    const refreshTokenExpiresAt = new Date(
      Date.now() + 7 * 24 * 60 * 60 * 1000,
    ); // 7 days
    return { accessToken, refreshToken, refreshTokenHash, refreshTokenExpiresAt };
  }

  async register(dto: { name: string; email: string; password: string }) {
    const user = await this.usersService.create(dto);
    const userId = (user as any)._id.toString();
    const { accessToken, refreshToken, refreshTokenHash, refreshTokenExpiresAt } =
      await this.buildTokens(userId, user.email);
    await this.usersService.update(userId, { refreshTokenHash, refreshTokenExpiresAt });
    return { accessToken, refreshToken, userId };
  }

  async login(user: any) {
    const userId = user._id.toString();
    const { accessToken, refreshToken, refreshTokenHash, refreshTokenExpiresAt } =
      await this.buildTokens(userId, user.email);
    await this.usersService.update(userId, { refreshTokenHash, refreshTokenExpiresAt });
    return { accessToken, refreshToken, userId };
  }

  async refresh(userId: string, rawRefreshToken: string) {
    const user = await this.usersService.findById(userId);
    if (!user?.refreshTokenHash) throw new UnauthorizedException();

    // Check expiry
    if (
      user.refreshTokenExpiresAt &&
      new Date(user.refreshTokenExpiresAt).getTime() < Date.now()
    ) {
      await this.usersService.update(userId, {
        refreshTokenHash: null,
        refreshTokenExpiresAt: null,
      });
      throw new UnauthorizedException('Refresh token expired');
    }

    const valid = await bcrypt.compare(rawRefreshToken, user.refreshTokenHash);
    if (!valid) throw new UnauthorizedException();

    // Rotate: issue new tokens and invalidate old refresh token
    const { accessToken, refreshToken, refreshTokenHash, refreshTokenExpiresAt } =
      await this.buildTokens(userId, user.email);
    await this.usersService.update(userId, { refreshTokenHash, refreshTokenExpiresAt });

    return { accessToken, refreshToken };
  }

  async logout(userId: string) {
    await this.usersService.update(userId, {
      refreshTokenHash: null,
      refreshTokenExpiresAt: null,
    });
  }

  async validateUser(email: string, password: string) {
    const user = await this.usersService.findByEmail(email);
    if (!user) return null;
    const valid = await bcrypt.compare(password, user.passwordHash);
    return valid ? user : null;
  }
}
