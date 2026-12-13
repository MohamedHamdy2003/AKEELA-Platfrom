import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { Request } from 'express';
import { Role } from '../../modules/users/account.types';

export interface AuthActor {
  userId: string;
  sessionId: string;
  role: Role;
  restId?: string;
  restActivationStatus?: 'Pending' | 'Active' | 'Suspended';
  companyId?: string;
  companyIsActive?: boolean;
}
export type AuthenticatedRequest = Request & { actor: AuthActor };
export const CurrentActor = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthActor =>
    context.switchToHttp().getRequest<AuthenticatedRequest>().actor,
);
