import {
  Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post,
} from '@nestjs/common';
import {
  ApiBearerAuth, ApiCreatedResponse, ApiForbiddenResponse, ApiNotFoundResponse,
  ApiOkResponse, ApiOperation, ApiTags, ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { AuthUser } from '../common/auth-user.js';
import { CurrentUser, Roles } from '../common/decorators.js';
import { InviteUserResponse, MessageResponse, UserView } from '../common/dto/responses.dto.js';
import { InviteUserDto } from './dto/invite-user.dto.js';
import { UpdateUserDto } from './dto/update-user.dto.js';
import { Role } from './user.entity.js';
import { UsersAdminService } from './users-admin.service.js';

@ApiTags('users')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Missing or invalid access token.' })
@ApiForbiddenResponse({ description: 'Not an admin, or not allowed to manage this user.' })
@Roles(Role.Admin)
@Controller('users')
export class UsersController {
  constructor(private readonly admin: UsersAdminService) {}

  @ApiOperation({
    summary: 'Invite a user',
    description:
      'Creates an invited user in your organization and emails a set-password link. No password is set by the admin. Only the root user can invite admins.',
  })
  @ApiCreatedResponse({ type: InviteUserResponse })
  @Post()
  invite(@CurrentUser() actor: AuthUser, @Body() dto: InviteUserDto) {
    return this.admin.invite(actor, dto);
  }

  @ApiOperation({ summary: 'List the users of your organization' })
  @ApiOkResponse({ type: [UserView] })
  @Get()
  list(@CurrentUser() actor: AuthUser) {
    return this.admin.list(actor);
  }

  @ApiOperation({
    summary: 'Change a role or activate/deactivate a user',
    description:
      'Nobody can change the root user or themselves. Only the root user can change admins or assign the admin role. Deactivating ends the user\'s sessions.',
  })
  @ApiOkResponse({ type: UserView })
  @ApiNotFoundResponse({ description: 'No such user in your organization.' })
  @Patch(':id')
  update(
    @CurrentUser() actor: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateUserDto,
  ) {
    return this.admin.update(actor, id, dto);
  }

  @ApiOperation({
    summary: 'Resend an invitation',
    description: 'Issues a fresh link. The previous link stops working. Only for users who have not set a password yet.',
  })
  @ApiOkResponse({ type: MessageResponse })
  @ApiNotFoundResponse({ description: 'No such user in your organization.' })
  @Post(':id/resend-invite')
  @HttpCode(HttpStatus.OK)
  resendInvite(@CurrentUser() actor: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.admin.resendInvite(actor, id);
  }
}