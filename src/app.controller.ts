import { Controller, Get } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';

@Controller()
export class AppController {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  @Get()
  getHello(): string {
    return 'AIPS API v1 — Running';
  }

  @Get('health')
  async healthCheck() {
    const dbState = this.connection.readyState;
    const dbStatus = dbState === 1 ? 'connected' : 'disconnected';
    return {
      status: dbStatus === 'connected' ? 'healthy' : 'unhealthy',
      timestamp: new Date().toISOString(),
      database: dbStatus,
    };
  }
}
