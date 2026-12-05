import { Module } from '@nestjs/common';
import { SettingsModule } from '../settings/settings.module';
import { RolesRepository } from './repo/roles.repository';
import { RolesController } from './roles.controller';
import { RolesService } from './roles.service';

@Module({
  imports: [SettingsModule],
  controllers: [RolesController],
  providers: [RolesService, RolesRepository],
  exports: [RolesService],
})
export class RolesModule {}
