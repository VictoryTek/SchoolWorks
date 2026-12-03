import { Request, Response } from 'express';
import crypto from 'crypto';
import { AuthRequest, TypedAuthRequest } from '../middleware/auth';
import { msalClient, graphClient, loginScopes } from '../config/entraId';
import jwt, { SignOptions } from 'jsonwebtoken';
import { prisma } from '../lib/prisma';
import { UserSyncService } from '../services/userSync.service';
import { getCookieConfig } from '../config/cookies';
import { rotateCsrfToken, clearCsrfToken } from '../middleware/csrf';
import { loggers } from '../lib/logger';
import { redactEmail, redactEntraId } from '../utils/redact';
import { derivePermLevelFromGroups, hasDeviceManagementAccess, hasDeviceManagementElevatedAccess, hasDashboardAccess, canSeeAllLocations, isPrincipalOrVP, isTechAssistant, hasTodoAccess, canChangeTicketPriority, getDefaultWorkOrderDepartment, getPrimaryRoleLabel } from '../utils/groupAuth';
import { 
  GraphUser, 
  isGraphUser,
} from '../types/microsoft-graph.types';
import {
  RefreshTokenRequestBody,
  RefreshTokenResponse,
  AuthResponse,
  OAuthCallbackQuery,
  LoginResponse,
  GetMeResponse,
  LogoutResponse,
  SyncUsersResponse,
  JWTAccessTokenPayload,
  JWTRefreshTokenPayload,
  isRefreshTokenPayload,
  AuthUserInfo,
  ErrorResponse,
} from '../types/auth.types';
import { AuthenticationError, ExternalAPIError } from '../utils/errors';

// Parses a jsonwebtoken expiry string (e.g. '7d', '1h') to milliseconds (SP-4).
function parseExpiryMs(expiry: string): number {
  const m = /^(\d+)([smhdw])$/.exec(expiry);
  if (!m) return 7 * 24 * 60 * 60 * 1000;
  const n = parseInt(m[1], 10);
  const mul: Record<string, number> = { s: 1e3, m: 6e4, h: 36e5, d: 864e5, w: 6048e5 };
  return n * (mul[m[2]] ?? 864e5);
}

// Initiate login - redirect to Entra ID
export const login = async (
  req: Request<{}, LoginResponse | ErrorResponse>,
  res: Response<LoginResponse | ErrorResponse>
) => {
  try {
    const isSilent = (req.query as { silent?: string }).silent === 'true';

    // When silent=true: prompt:'none' lets Entra silently authenticate using the
    // device's Primary Refresh Token (Entra-joined/hybrid-joined devices).
    // On failure Entra redirects to REDIRECT_URI with ?error=login_required.
    // When silent=false/unset: no prompt override — Entra uses session cookie naturally.
    // Generate a random state value to prevent CSRF on the OAuth callback.
    // Stored in a short-lived HttpOnly cookie; validated in /callback before
    // exchanging the code. SameSite=Lax is required (not Strict) because the
    // Entra redirect is a cross-site navigation that must carry this cookie.
    const oauthState = crypto.randomBytes(32).toString('hex');
    const isDevelopment = process.env.NODE_ENV === 'development';
    res.cookie('oauth_state', oauthState, {
      httpOnly: true,
      secure: !isDevelopment,
      sameSite: 'lax',
      maxAge: 10 * 60 * 1000, // 10 minutes — enough to complete the login flow
      path: '/api/auth/callback',
    });

    const authCodeUrlParameters = {
      scopes: loginScopes.scopes,
      redirectUri: process.env.REDIRECT_URI!,
      state: oauthState,
      ...(isSilent ? { prompt: 'none' } : {}),
    };

    loggers.auth.debug('Login URL requested', { isSilent });
    const authUrl = await msalClient.getAuthCodeUrl(authCodeUrlParameters);
    res.json({ authUrl });
  } catch (error) {
    loggers.auth.error('Login initiation failed', { error });
    res.status(500).json({
      error: 'Authentication failed',
      message: 'Could not initiate login',
    });
  }
};

// Handle OAuth callback
export const callback = async (
  req: Request,
  res: Response
) => {
  // After validation middleware, query is guaranteed to have the correct structure
  const { code, state } = req.query as unknown as OAuthCallbackQuery;

  if (!code || typeof code !== 'string') {
    return res.status(400).json({
      error: 'Bad Request',
      message: 'Authorization code is required',
    });
  }

  // Validate OAuth state parameter to prevent CSRF.
  // The expected value was stored as an HttpOnly cookie in /login.
  // Always clear the cookie regardless of outcome to prevent replay.
  const expectedState = req.cookies?.oauth_state as string | undefined;
  res.clearCookie('oauth_state', { path: '/api/auth/callback' });

  if (!state || !expectedState) {
    loggers.auth.warn('OAuth callback missing state or state cookie', {
      hasQueryState: !!state,
      hasCookieState: !!expectedState,
    });
    return res.status(400).json({
      error: 'Bad Request',
      message: 'Invalid OAuth state',
    });
  }

  const stateA = Buffer.from(state as string);
  const stateB = Buffer.from(expectedState);
  const stateValid = stateA.length === stateB.length && crypto.timingSafeEqual(stateA, stateB);

  if (!stateValid) {
    loggers.auth.warn('OAuth state mismatch — possible CSRF attempt', {
      ip: req.ip,
    });
    return res.status(400).json({
      error: 'Bad Request',
      message: 'Invalid OAuth state',
    });
  }

  try {
    // Exchange code for tokens
    const tokenRequest = {
      code,
      scopes: loginScopes.scopes,
      redirectUri: process.env.REDIRECT_URI!,
    };

    loggers.auth.debug('Token exchange initiated', {
      scopes: loginScopes.scopes,
      redirectUri: process.env.REDIRECT_URI,
    });

    const response = await msalClient.acquireTokenByCode(tokenRequest);

    if (!response || !response.accessToken) {
      throw new Error('Failed to acquire token');
    }

    // Get user info from Microsoft Graph using the access token from MSAL
    const userInfoResponse = await fetch('https://graph.microsoft.com/v1.0/me?$select=id,displayName,userPrincipalName,mail,givenName,surname,jobTitle,department,accountEnabled', {
      headers: {
        'Authorization': `Bearer ${response.accessToken}`,
      },
    });

    if (!userInfoResponse.ok) {
      throw new ExternalAPIError(
        'Microsoft Graph API',
        `Failed to fetch user info: ${userInfoResponse.statusText}`
      );
    }

    // Validate response structure using type guard
    const userInfoData = await userInfoResponse.json();
    if (!isGraphUser(userInfoData)) {
      throw new ExternalAPIError(
        'Microsoft Graph API',
        'Invalid user data structure received'
      );
    }
    const userInfo = userInfoData; // ✅ Now properly typed as GraphUser

    // Get user's group memberships using app-level Graph client (application permissions)
    // This ensures ALL transitive memberships are resolved, regardless of delegated token scope.
    // Handles pagination to capture all groups for users with many memberships.
    const groupIds: string[] = [];
    let groupsNextLink: string | null = `/users/${userInfo.id}/transitiveMemberOf?$select=id&$top=999`;

    while (groupsNextLink) {
      const groupsPage = await graphClient.api(groupsNextLink).get();
      if (groupsPage?.value && Array.isArray(groupsPage.value)) {
        for (const item of groupsPage.value) {
          if (item.id) groupIds.push(item.id);
        }
      }
      groupsNextLink = groupsPage['@odata.nextLink']
        ? groupsPage['@odata.nextLink'].split('/v1.0')[1] ?? null
        : null;
    }

    // Use UserSyncService to determine role from groups
    const userSyncService = new UserSyncService(prisma, graphClient);
    const roleMapping = userSyncService.getRoleFromGroups(groupIds);
    const determinedRole = roleMapping.role;

    loggers.auth.info('User authenticated and role determined', {
      entraId: redactEntraId(userInfo.id),
      displayName: userInfo.displayName,
      role: determinedRole,
      groupCount: groupIds.length,
      permissions: roleMapping.permissions.map(p => `${p.module}:${p.level}`),
    });

    // Guard: if Graph reports the account as disabled, block login immediately.
    // Entra ID should prevent disabled accounts from completing OAuth, but this
    // is a defense-in-depth check that also ensures the DB reflects the correct state.
    if (userInfo.accountEnabled === false) {
      loggers.auth.warn('Login blocked — account is disabled in Entra', {
        entraId: redactEntraId(userInfo.id),
      });
      // Reflect disabled state in DB (best-effort — do not throw on failure)
      await prisma.user.updateMany({
        where: { entraId: userInfo.id },
        data: { isActive: false },
      }).catch((err) => {
        loggers.auth.error('Failed to mark disabled user as inactive in DB', { error: err });
      });
      return res.status(403).json({
        error: 'Forbidden',
        message: 'Your account has been disabled. Contact your administrator.',
      });
    }

    // Create or update user in database with determined role
    const user = await prisma.user.upsert({
      where: { entraId: userInfo.id },
      update: {
        email: userInfo.userPrincipalName || userInfo.mail || '',
        displayName: userInfo.displayName,
        firstName: userInfo.givenName || '',
        lastName: userInfo.surname || '',
        jobTitle: userInfo.jobTitle,
        department: userInfo.department,
        role: determinedRole, // With simplified 2-role system (ADMIN/USER), role always syncs from Entra groups.
        isActive: userInfo.accountEnabled ?? true,
        lastLogin: new Date(),
        cachedGroups: groupIds,
        groupsLastSyncedAt: new Date(),
      },
      create: {
        entraId: userInfo.id,
        email: userInfo.userPrincipalName || userInfo.mail || '',
        displayName: userInfo.displayName,
        firstName: userInfo.givenName || '',
        lastName: userInfo.surname || '',
        jobTitle: userInfo.jobTitle,
        department: userInfo.department,
        role: determinedRole,
        isActive: userInfo.accountEnabled ?? true,
        lastLogin: new Date(),
        cachedGroups: groupIds,
        groupsLastSyncedAt: new Date(),
      },
    });

    // Use the DB-persisted role for JWT
    const roles: string[] = [user.role];

    // Create JWT access token payload
    const tokenPayload: JWTAccessTokenPayload = {
      id: user.id,
      entraId: user.entraId,
      email: user.email,
      name: user.displayName || `${user.firstName} ${user.lastName}`,
      firstName: user.firstName,
      lastName: user.lastName,
      groups: groupIds,
      roles,
      role: roles[0],
    };

    // Create application JWT
    // Explicitly type options to help TypeScript select correct jwt.sign overload
    const appTokenOptions: SignOptions = {
      expiresIn: (process.env.JWT_EXPIRES_IN || '1h') as SignOptions['expiresIn']
    };
    
    const appToken = jwt.sign(
      tokenPayload,
      process.env.JWT_ACCESS_SECRET!,
      appTokenOptions
    );

    // Create refresh token payload
    const refreshJti = crypto.randomUUID();
    const refreshTokenPayload: JWTRefreshTokenPayload = {
      id: user.id,
      entraId: user.entraId,
      type: 'refresh',
      jti: refreshJti,
      sessionStart: Date.now(),
    };

    // Create refresh token
    // Explicitly type options to help TypeScript select correct jwt.sign overload
    const refreshExpiryStr = process.env.REFRESH_TOKEN_EXPIRES_IN || '7d';
    const refreshTokenOptions: SignOptions = {
      expiresIn: refreshExpiryStr as SignOptions['expiresIn']
    };

    const refreshToken = jwt.sign(
      refreshTokenPayload,
      process.env.JWT_REFRESH_SECRET!,
      refreshTokenOptions
    );

    // Set access token cookie (HttpOnly for XSS protection)
    res.cookie('access_token', appToken, getCookieConfig('access'));

    // Set refresh token cookie (HttpOnly, stricter security)
    res.cookie('refresh_token', refreshToken, getCookieConfig('refresh'));

    // Persist refresh token jti so it can be revoked on logout or reuse detection (SP-4)
    await prisma.refreshToken.create({
      data: {
        jti: refreshJti,
        userId: user.id,
        expiresAt: new Date(Date.now() + parseExpiryMs(refreshExpiryStr)),
      },
    });

    // Rotate CSRF token on login so a cookie-forced token from before the session
    // boundary cannot be reused (SP-8).
    rotateCsrfToken(res);

    // Build permLevels map from roleMapping for the response
    const permLevels = { TECHNOLOGY: 0, MAINTENANCE: 0, REQUISITIONS: 0, FIELD_TRIPS: 0, CHECKOUT: 0, TRANSPORTATION: 0, WORK_ORDERS: 0, REPORTS: 0 };
    for (const p of roleMapping.permissions) {
      if (p.module in permLevels) {
        permLevels[p.module as keyof typeof permLevels] = p.level;
      }
    }
    // FIELD_TRIPS, CHECKOUT, TRANSPORTATION, WORK_ORDERS and REPORTS levels are derived directly from groups (not via roleMapping)
    permLevels.FIELD_TRIPS = derivePermLevelFromGroups(groupIds, 'FIELD_TRIPS');
    permLevels.CHECKOUT = derivePermLevelFromGroups(groupIds, 'CHECKOUT');
    permLevels.TRANSPORTATION = derivePermLevelFromGroups(groupIds, 'TRANSPORTATION');
    permLevels.WORK_ORDERS = derivePermLevelFromGroups(groupIds, 'WORK_ORDERS');
    permLevels.REPORTS = derivePermLevelFromGroups(groupIds, 'REPORTS');

    // Compute explicit group-based approval flags (mirrors backend service checks)
    const fdGroupId     = process.env.ENTRA_FINANCE_DIRECTOR_GROUP_ID;
    const dosGroupId    = process.env.ENTRA_DIRECTOR_OF_SCHOOLS_GROUP_ID;
    const poEntryGroupId = process.env.ENTRA_FINANCE_PO_ENTRY_GROUP_ID;
    const isFinanceDirectorApprover = fdGroupId
      ? groupIds.includes(fdGroupId)
      : permLevels.REQUISITIONS >= 5;
    // Strict FD check — DoS excluded — used for account code assignment
    const isStrictFinanceDirector = fdGroupId
      ? groupIds.includes(fdGroupId)
      : permLevels.REQUISITIONS >= 5;
    const isDosApprover = dosGroupId
      ? groupIds.includes(dosGroupId)
      : permLevels.REQUISITIONS >= 6;
    const isPoEntryUser = poEntryGroupId
      ? groupIds.includes(poEntryGroupId)
      : permLevels.REQUISITIONS >= 4;

    // Food Service-specific flags
    const fsSupGroupId     = process.env.ENTRA_FOOD_SERVICES_SUPERVISOR_GROUP_ID;
    const fsPoEntryGroupId = process.env.ENTRA_FOOD_SERVICES_PO_ENTRY_GROUP_ID;
    const isFoodServiceSupervisor = fsSupGroupId ? groupIds.includes(fsSupGroupId) : false;
    const isFoodServicePoEntry    = fsPoEntryGroupId ? groupIds.includes(fsPoEntryGroupId) : false;

    // Transportation Secretary flag
    const transportSecretaryGroupId = process.env.ENTRA_TRANSPORTATION_SECRETARY_GROUP_ID;
    const isTransportationSecretary = transportSecretaryGroupId ? groupIds.includes(transportSecretaryGroupId) : false;

    // Check whether the user belongs to ANY recognised Entra group from .env.
    // At minimum they need ALL_STAFF or ALL_STUDENTS, but any configured
    // ENTRA_*_GROUP_ID grants access to the system.
    const configuredGroupIds = Object.entries(process.env)
      .filter(([key, val]) => key.startsWith('ENTRA_') && key.endsWith('_GROUP_ID') && val)
      .map(([, val]) => val!);
    const hasBaseAccess = configuredGroupIds.some((gid) => groupIds.includes(gid));
    const canAccessDeviceManagement = hasDeviceManagementAccess(groupIds);

    // Build properly typed response (no tokens in body)
    const authResponse: AuthResponse = {
      success: true,
      user: {
        id: user.id,
        entraId: user.entraId,
        email: user.email,
        name: user.displayName || `${user.firstName} ${user.lastName}`,
        firstName: user.firstName,
        lastName: user.lastName,
        jobTitle: user.jobTitle,
        department: user.department,
        officeLocation: user.officeLocation ?? null,
        roles: roles,
        groups: groupIds,
        permLevels: { ...permLevels, isFinanceDirectorApprover, isStrictFinanceDirector, isDosApprover, isPoEntryUser, isFoodServiceSupervisor, isFoodServicePoEntry, isTransportationSecretary, canChangeWorkOrderPriority: canChangeTicketPriority(groupIds), defaultWorkOrderDepartment: getDefaultWorkOrderDepartment(groupIds) },
        hasBaseAccess,
        canAccessDeviceManagement,
        canAccessDeviceManagementElevated: hasDeviceManagementElevatedAccess(groupIds),
        canAccessDeviceManagementDashboard: hasDashboardAccess(groupIds),
        canSeeAllLocations: canSeeAllLocations(groupIds),
        isPrincipalOrVP: isPrincipalOrVP(groupIds),
        isTechAssistant: isTechAssistant(groupIds),
        canUseTodo: hasTodoAccess(roles, groupIds),
        roleLabel: getPrimaryRoleLabel(groupIds),
      },
    };

    res.json(authResponse);
  } catch (error) {
    // Type-safe error handling
    if (error instanceof Error) {
      loggers.auth.error('Authentication callback failed', {
        error: {
          message: error.message,
          stack: process.env.NODE_ENV === 'development' ? error.stack : undefined,
          name: error.name,
        },
      });
    } else {
      loggers.auth.error('Unknown callback error', { error });
    }
    
    res.status(500).json({
      error: 'Authentication failed',
      message: 'Could not complete authentication',
      details: process.env.NODE_ENV === 'development' && error instanceof Error
        ? error.message
        : undefined,
    });
  }
};

// Refresh access token
export const refreshToken = async (
  req: TypedAuthRequest<RefreshTokenRequestBody, {}, RefreshTokenResponse | ErrorResponse>,
  res: Response<RefreshTokenResponse | ErrorResponse>
) => {
  // Extract refresh token from cookie (not body)
  const refreshToken = req.cookies.refresh_token;

  if (!refreshToken) {
    return res.status(401).json({
      error: 'Unauthorized',
      message: 'No refresh token provided',
    });
  }

  try {
    // Verify and decode the refresh token
    const decoded = jwt.verify(refreshToken, process.env.JWT_REFRESH_SECRET!);

    // Type guard: Ensure the decoded token has the expected refresh token structure
    if (!isRefreshTokenPayload(decoded)) {
      throw new AuthenticationError('Invalid refresh token payload structure');
    }

    // Validate jti against the DB — detect reuse of rotated-out tokens (SP-4)
    const storedToken = await prisma.refreshToken.findUnique({ where: { jti: decoded.jti } });
    if (!storedToken) {
      throw new AuthenticationError('Refresh token not recognized');
    }
    if (storedToken.revokedAt) {
      // Revoked token presented — potential theft; invalidate all active tokens for this user
      await prisma.refreshToken.updateMany({
        where: { userId: decoded.id, revokedAt: null },
        data:  { revokedAt: new Date() },
      });
      loggers.auth.warn('Refresh token reuse detected — all tokens revoked', { userId: decoded.id });
      throw new AuthenticationError('Refresh token has been revoked');
    }

    // Enforce an absolute session lifetime independent of rotation — sessionStart is
    // carried forward unchanged on every refresh, so this cannot be extended by activity.
    const absoluteSessionMs = parseExpiryMs(process.env.ABSOLUTE_SESSION_MAX || '12h');
    if (Date.now() - decoded.sessionStart >= absoluteSessionMs) {
      await prisma.refreshToken.updateMany({
        where: { userId: decoded.id, revokedAt: null },
        data:  { revokedAt: new Date() },
      });
      loggers.auth.info('Absolute session lifetime exceeded — full re-authentication required', { userId: decoded.id });
      throw new AuthenticationError('Session expired — please sign in again');
    }

    // Enforce an idle timeout server-side. Refresh tokens rotate at least every ~30 min
    // while the user is active (the access cookie's 30-minute maxAge forces a refresh on
    // the next request), so an `iat` older than the idle window means the session has been
    // dormant. This is the authoritative check — the client-side idle timer cannot be
    // relied on, since JS timers do not advance while the machine is suspended.
    // Fail closed if `iat` is somehow absent.
    const idleSessionMs = parseExpiryMs(process.env.IDLE_SESSION_MAX || '60m');
    if (typeof decoded.iat !== 'number' || Date.now() - decoded.iat * 1000 >= idleSessionMs) {
      await prisma.refreshToken.updateMany({
        where: { userId: decoded.id, revokedAt: null },
        data:  { revokedAt: new Date() },
      });
      loggers.auth.info('Idle session timeout exceeded — re-authentication required', { userId: decoded.id });
      throw new AuthenticationError('Session timed out due to inactivity — please sign in again');
    }

    // Revoke the consumed token before issuing a replacement
    await prisma.refreshToken.update({
      where: { jti: decoded.jti },
      data:  { revokedAt: new Date() },
    });

    // Fetch fresh user data from database
    const user = await prisma.user.findUnique({
      where: { id: decoded.id },
      select: {
        id: true,
        entraId: true,
        email: true,
        displayName: true,
        firstName: true,
        lastName: true,
        role: true,
        isActive: true,
        cachedGroups: true,
        groupsLastSyncedAt: true,
      },
    });

    if (!user) {
      throw new AuthenticationError('User not found');
    }

    if (!user.isActive) {
      throw new AuthenticationError('User account is inactive');
    }

    // Resolve group memberships — use DB cache unless stale
    const cacheTtlMs = parseInt(process.env.GROUP_MEMBERSHIP_CACHE_TTL_MS ?? String(30 * 60 * 1000), 10);
    const cacheAge = user.groupsLastSyncedAt
      ? Date.now() - user.groupsLastSyncedAt.getTime()
      : Infinity;
    const cacheIsStale = cacheAge >= cacheTtlMs;

    let groupIds: string[] = [];
    if (!cacheIsStale && user.cachedGroups.length > 0) {
      groupIds = user.cachedGroups;
      loggers.auth.debug('Using cached group memberships during token refresh', {
        entraId: redactEntraId(user.entraId),
        groupCount: groupIds.length,
        cacheAgeSeconds: Math.round(cacheAge / 1000),
      });
    } else {
      try {
        const groupsResult = await graphClient
          .api(`/users/${user.entraId}/transitiveMemberOf`)
          .select('id')
          .get();
        groupIds = (groupsResult.value || []).map((g: { id: string }) => g.id);
        // Update cache in DB (best-effort — refresh still succeeds if this fails)
        await prisma.user.update({
          where: { id: user.id },
          data: { cachedGroups: groupIds, groupsLastSyncedAt: new Date() },
        }).catch((err) => {
          loggers.auth.warn('Failed to update group membership cache', { error: err });
        });
        loggers.auth.debug('Refreshed group memberships from Graph', {
          entraId: redactEntraId(user.entraId),
          groupCount: groupIds.length,
        });
      } catch (graphErr) {
        // Fall back to cached groups if Graph is unreachable
        groupIds = user.cachedGroups;
        loggers.auth.warn('Failed to fetch groups from Graph during refresh, using cache', {
          entraId: redactEntraId(user.entraId),
          cachedGroupCount: groupIds.length,
          error: graphErr instanceof Error ? graphErr.message : String(graphErr),
        });
      }
    }

    // Re-derive role from fresh groups in case it changed
    const userSyncService = new UserSyncService(prisma, graphClient);
    const roleMapping = userSyncService.getRoleFromGroups(groupIds);
    const freshRole = roleMapping.role;

    // Update DB role if it changed
    if (freshRole !== user.role) {
      await prisma.user.update({
        where: { id: user.id },
        data: { role: freshRole },
      }).catch((err) => {
        loggers.auth.warn('Failed to update role during refresh', { error: err });
      });
    }

    const tokenPayload: JWTAccessTokenPayload = {
      id: user.id,
      entraId: user.entraId,
      email: user.email,
      name: user.displayName || `${user.firstName} ${user.lastName}`,
      firstName: user.firstName,
      lastName: user.lastName,
      roles: [freshRole],
      role: freshRole,
      groups: groupIds,
    };

    // Create new access token with fresh data
    // Explicitly type options to help TypeScript select correct jwt.sign overload
    const newTokenOptions: SignOptions = {
      expiresIn: (process.env.JWT_EXPIRES_IN || '1h') as SignOptions['expiresIn']
    };
    
    const newToken = jwt.sign(
      tokenPayload,
      process.env.JWT_ACCESS_SECRET!,
      newTokenOptions
    );

    // Set new access token cookie
    res.cookie('access_token', newToken, getCookieConfig('access'));

    // Rotate refresh token — new jti tracked in DB for future revocation (SP-4)
    const newRefreshJti = crypto.randomUUID();
    const newRefreshExpiryStr = process.env.REFRESH_TOKEN_EXPIRES_IN || '7d';
    const newRefreshTokenPayload: JWTRefreshTokenPayload = {
      id: user.id,
      entraId: user.entraId,
      type: 'refresh',
      jti: newRefreshJti,
      // Carried forward unchanged (never reset) so the absolute session cap holds across rotations.
      sessionStart: decoded.sessionStart,
    };

    const newRefreshTokenOptions: SignOptions = {
      expiresIn: newRefreshExpiryStr as SignOptions['expiresIn']
    };

    const newRefreshToken = jwt.sign(
      newRefreshTokenPayload,
      process.env.JWT_REFRESH_SECRET!,
      newRefreshTokenOptions
    );

    // Set new refresh token cookie (token rotation)
    res.cookie('refresh_token', newRefreshToken, getCookieConfig('refresh'));

    await prisma.refreshToken.create({
      data: {
        jti:      newRefreshJti,
        userId:   user.id,
        expiresAt: new Date(Date.now() + parseExpiryMs(newRefreshExpiryStr)),
      },
    });

    res.json({
      success: true,
      message: 'Token refreshed successfully',
    });
  } catch (error) {
    // Clear cookies on refresh failure
    res.clearCookie('access_token', { path: '/api' });
    res.clearCookie('refresh_token', { path: '/api/auth/refresh-token' });

    // Type-safe error handling for different JWT error types
    if (error instanceof jwt.TokenExpiredError) {
      return res.status(401).json({
        error: 'Unauthorized',
        message: 'Refresh token expired',
      });
    }
    
    if (error instanceof jwt.JsonWebTokenError) {
      return res.status(401).json({
        error: 'Unauthorized',
        message: 'Invalid refresh token',
      });
    }

    if (error instanceof AuthenticationError) {
      return res.status(401).json({
        error: 'Unauthorized',
        message: error.message,
      });
    }

    // Unexpected errors
    if (error instanceof Error) {
      loggers.auth.error('Refresh token failed', {
        error: {
          message: error.message,
          name: error.name,
        },
      });
    } else {
      loggers.auth.error('Unknown refresh token error', { error });
    }

    res.status(500).json({
      error: 'Internal Server Error',
      message: 'Could not refresh token',
    });
  }
};

// Logout
export const logout = async (
  req: Request<{}, LogoutResponse | ErrorResponse>,
  res: Response<LogoutResponse | ErrorResponse>
) => {
  // Revoke all active refresh tokens for this user before clearing cookies (SP-4)
  const rawRefreshToken = req.cookies?.refresh_token;
  if (rawRefreshToken) {
    try {
      const decoded = jwt.verify(rawRefreshToken, process.env.JWT_REFRESH_SECRET!);
      if (isRefreshTokenPayload(decoded)) {
        await prisma.refreshToken.updateMany({
          where: { userId: decoded.id, revokedAt: null },
          data:  { revokedAt: new Date() },
        });
      }
    } catch { /* expired or invalid token — nothing to revoke */ }
  }

  // Clear access token cookie
  res.clearCookie('access_token', {
    httpOnly: true,
    secure: process.env.NODE_ENV !== 'development',
    sameSite: 'lax',
    path: '/api',
  });

  // Clear refresh token cookie
  res.clearCookie('refresh_token', {
    httpOnly: true,
    secure: process.env.NODE_ENV !== 'development',
    sameSite: process.env.NODE_ENV === 'development' ? 'lax' : 'strict',
    path: '/api/auth/refresh-token',
  });

  // Clear CSRF token so the old token cannot be reused after the session ends (SP-8).
  // The next request will trigger provideCsrfToken to issue a fresh token.
  clearCsrfToken(res);

  // Build Entra end-session URL so the client can terminate the Entra SSO session.
  // Without this, prompt:none on the next /login visit re-authenticates the user silently.
  const tenantId = process.env.ENTRA_TENANT_ID;
  const appUrl = (process.env.APP_URL ?? '').replace(/\/$/, '');
  const postLogoutRedirectUri = appUrl ? `${appUrl}/login` : undefined;
  const logoutUrl = tenantId && postLogoutRedirectUri
    ? `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/logout?post_logout_redirect_uri=${encodeURIComponent(postLogoutRedirectUri)}`
    : undefined;

  loggers.auth.info('User logged out', { entraLogoutInitiated: Boolean(logoutUrl) });

  res.json({
    success: true,
    message: 'Logged out successfully',
    logoutUrl,
  });
};

// Get current user info — recomputes all permission flags from groups in the JWT
// so that page reloads restore the same rich state as the initial callback response.
export const getMe = async (
  req: AuthRequest,
  res: Response<GetMeResponse | ErrorResponse>
) => {
  if (!req.user) {
    return res.status(401).json({
      error: 'Unauthorized',
      message: 'No user found',
    });
  }

  const groupIds = req.user.groups;

  const permLevels = {
    TECHNOLOGY:   derivePermLevelFromGroups(groupIds, 'TECHNOLOGY'),
    MAINTENANCE:  derivePermLevelFromGroups(groupIds, 'MAINTENANCE'),
    REQUISITIONS: derivePermLevelFromGroups(groupIds, 'REQUISITIONS'),
    FIELD_TRIPS:  derivePermLevelFromGroups(groupIds, 'FIELD_TRIPS'),
    CHECKOUT:     derivePermLevelFromGroups(groupIds, 'CHECKOUT'),
    TRANSPORTATION: derivePermLevelFromGroups(groupIds, 'TRANSPORTATION'),
    WORK_ORDERS:  derivePermLevelFromGroups(groupIds, 'WORK_ORDERS'),
    REPORTS:      derivePermLevelFromGroups(groupIds, 'REPORTS'),
    isFinanceDirectorApprover: !!(process.env.ENTRA_FINANCE_DIRECTOR_GROUP_ID && groupIds.includes(process.env.ENTRA_FINANCE_DIRECTOR_GROUP_ID)),
    isStrictFinanceDirector:   !!(process.env.ENTRA_FINANCE_DIRECTOR_GROUP_ID && groupIds.includes(process.env.ENTRA_FINANCE_DIRECTOR_GROUP_ID)),
    isDosApprover:      !!(process.env.ENTRA_DIRECTOR_OF_SCHOOLS_GROUP_ID && groupIds.includes(process.env.ENTRA_DIRECTOR_OF_SCHOOLS_GROUP_ID)),
    isPoEntryUser:      !!(process.env.ENTRA_FINANCE_PO_ENTRY_GROUP_ID && groupIds.includes(process.env.ENTRA_FINANCE_PO_ENTRY_GROUP_ID)),
    isFoodServiceSupervisor: !!(process.env.ENTRA_FOOD_SERVICES_SUPERVISOR_GROUP_ID && groupIds.includes(process.env.ENTRA_FOOD_SERVICES_SUPERVISOR_GROUP_ID)),
    isFoodServicePoEntry:    !!(process.env.ENTRA_FOOD_SERVICES_PO_ENTRY_GROUP_ID && groupIds.includes(process.env.ENTRA_FOOD_SERVICES_PO_ENTRY_GROUP_ID)),
    isTransportationSecretary: !!(process.env.ENTRA_TRANSPORTATION_SECRETARY_GROUP_ID && groupIds.includes(process.env.ENTRA_TRANSPORTATION_SECRETARY_GROUP_ID)),
    canChangeWorkOrderPriority: canChangeTicketPriority(groupIds),
    defaultWorkOrderDepartment: getDefaultWorkOrderDepartment(groupIds),
  };

  const configuredGroupIds = Object.entries(process.env)
    .filter(([key, val]) => key.startsWith('ENTRA_') && key.endsWith('_GROUP_ID') && val)
    .map(([, val]) => val!);
  const hasBaseAccess = configuredGroupIds.some((gid) => groupIds.includes(gid));

  res.json({
    success: true,
    user: {
      id: req.user.id,
      entraId: req.user.entraId,
      email: req.user.email,
      name: req.user.name,
      firstName: null,
      lastName: null,
      jobTitle: null,
      department: null,
      officeLocation: null,
      roles: req.user.roles,
      groups: groupIds,
      permLevels,
      hasBaseAccess,
      canAccessDeviceManagement: hasDeviceManagementAccess(groupIds),
      canAccessDeviceManagementElevated: hasDeviceManagementElevatedAccess(groupIds),
      canAccessDeviceManagementDashboard: hasDashboardAccess(groupIds),
      canSeeAllLocations: canSeeAllLocations(groupIds),
      isPrincipalOrVP: isPrincipalOrVP(groupIds),
      isTechAssistant: isTechAssistant(groupIds),
      canUseTodo: hasTodoAccess(req.user.roles, groupIds),
      roleLabel: getPrimaryRoleLabel(groupIds),
    },
  });
};

// Sync users from Entra ID
export const syncUsers = async (
  req: AuthRequest,
  res: Response<SyncUsersResponse | ErrorResponse>
) => {
  try {
    // Get all users from Entra ID
    const users = await graphClient
      .api('/users')
      .select('id,displayName,userPrincipalName,mail,givenName,surname,jobTitle,department')
      .top(999)
      .get();

    // Here you would sync these users to your database
    // For now, just return the count

    res.json({
      success: true,
      message: 'Users synced successfully',
      count: users.value.length,
    });
  } catch (error) {
    if (error instanceof Error) {
      loggers.auth.error('User sync failed', {
        error: {
          message: error.message,
          name: error.name,
        },
      });
    } else {
      loggers.auth.error('Unknown sync users error', { error });
    }
    
    res.status(500).json({
      error: 'Sync failed',
      message: 'Could not sync users from Entra ID',
    });
  }
};
