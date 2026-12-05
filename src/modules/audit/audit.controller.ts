import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Permission } from '../../common/constants/permissions';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { AuditService } from './audit.service';
import { AuditListQueryDto } from './dto/audit.dto';

@ApiTags('Audit')
@Controller('audit')
@RequirePermissions(Permission.AuditView)
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  list(@Query() query: AuditListQueryDto) {
    return this.audit.list(query);
  }

  @Get('filters')
  filters() {
    return this.audit.filters();
  }
}
