import { Controller, Get, Query, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AnalyticsService } from './analytics.service';

@UseGuards(JwtAuthGuard)
@Controller('analytics')
export class AnalyticsController {
  constructor(private analyticsService: AnalyticsService) {}

  @Get()
  getAnalytics(
    @Request() req: any,
    @Query('period') period: string,
  ) {
    const p = period === '30d' ? '30d' : '7d';
    return this.analyticsService.getAnalytics(req.user.userId, p);
  }
}
