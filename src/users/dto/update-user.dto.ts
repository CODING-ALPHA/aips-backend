import {
  IsBoolean,
  IsEmail,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class UpdateUserDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  currentPassword?: string;

  @IsOptional()
  @Matches(/^\d{2}:\d{2}$/, { message: 'workStartTime must be in HH:mm format' })
  workStartTime?: string;

  @IsOptional()
  @Matches(/^\d{2}:\d{2}$/, { message: 'workEndTime must be in HH:mm format' })
  workEndTime?: string;

  @IsOptional()
  @IsBoolean()
  notificationsEnabled?: boolean;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  timezone?: string;
}
