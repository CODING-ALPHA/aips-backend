import {
  IsString,
  IsInt,
  Min,
  Max,
  IsIn,
  IsDateString,
  IsOptional,
  MaxLength,
} from 'class-validator';

export class CreateTaskDto {
  @IsString()
  @MaxLength(100)
  title: string;

  @IsInt()
  @Min(1, { message: 'Duration must be at least 1 minute' })
  @Max(480, { message: 'Duration cannot exceed 480 minutes (8 hours)' })
  durationMinutes: number;

  @IsDateString()
  deadline: string;

  @IsIn(['high', 'medium', 'low'])
  priority: 'high' | 'medium' | 'low';

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @IsDateString()
  scheduledStart?: string;

  @IsOptional()
  @IsDateString()
  scheduledEnd?: string;
}
