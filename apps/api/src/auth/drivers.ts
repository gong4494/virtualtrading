import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { jwtVerify, SignJWT } from 'jose';
import {
  AdminCreateUserCommand,
  AdminDeleteUserCommand,
  AdminSetUserPasswordCommand,
  CognitoIdentityProviderClient,
  ConfirmSignUpCommand,
  InitiateAuthCommand,
  ResendConfirmationCodeCommand,
  RevokeTokenCommand,
  SignUpCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import { CognitoJwtVerifier } from 'aws-jwt-verify';
import type { Config } from '../config.js';
import type { Ddb } from '../db/dynamo.js';
import { K, type UserRec } from '../db/model.js';
import { AppError } from '../lib/errors.js';

export interface Tokens {
  accessToken: string;
  refreshToken: string | null;
  expiresIn: number; // seconds
}

/**
 * Identity provider abstraction. Production uses Amazon Cognito; local
 * development and automated tests use an equivalent bcrypt + JWT driver.
 * Our `users` table maps `auth_subject` (the identity's username) to app roles.
 */
export interface AuthDriver {
  readonly name: 'local' | 'cognito';
  registerParent(email: string, password: string): Promise<{ subject: string; needsConfirmation: boolean }>;
  confirmParent(subject: string, code: string): Promise<void>;
  resendConfirmation(subject: string): Promise<void>;
  createChild(password: string): Promise<{ subject: string }>;
  login(subject: string, password: string): Promise<Tokens>;
  refresh(refreshToken: string): Promise<Tokens & { subject: string }>;
  verify(accessToken: string): Promise<{ subject: string }>;
  setPassword(subject: string, password: string): Promise<void>;
  deleteIdentity(subject: string): Promise<void>;
  logout(refreshToken: string | null): Promise<void>;
}

const invalidLogin = () => new AppError(401, 'INVALID_LOGIN', 'That username or password is not right.');

// ------------------------------------------------------------------ local

export class LocalAuthDriver implements AuthDriver {
  readonly name = 'local' as const;
  private key: Uint8Array;

  constructor(private ddb: Ddb, secret: string) {
    this.key = new TextEncoder().encode(secret);
  }

  private async issue(subject: string): Promise<Tokens> {
    const accessToken = await new SignJWT({ typ: 'access' }).setProtectedHeader({ alg: 'HS256' }).setSubject(subject)
      .setIssuedAt().setExpirationTime('1h').sign(this.key);
    const refreshToken = await new SignJWT({ typ: 'refresh' }).setProtectedHeader({ alg: 'HS256' }).setSubject(subject)
      .setIssuedAt().setExpirationTime('30d').setJti(randomUUID()).sign(this.key);
    return { accessToken, refreshToken, expiresIn: 3600 };
  }

  private async hash(password: string) {
    return bcrypt.hash(password, process.env.NODE_ENV === 'test' ? 4 : 11);
  }

  async registerParent(_email: string, password: string) {
    const subject = `local:${randomUUID()}`;
    // Password hash is written by the caller together with the user row.
    pendingHashes.set(subject, await this.hash(password));
    return { subject, needsConfirmation: false };
  }

  async confirmParent() {}
  async resendConfirmation() {}

  async createChild(password: string) {
    const subject = `local:${randomUUID()}`;
    pendingHashes.set(subject, await this.hash(password));
    return { subject };
  }

  async login(subject: string, password: string): Promise<Tokens> {
    const user = await userBySubject(this.ddb, subject);
    if (!user || user.disabled || !user.passwordHash || !(await bcrypt.compare(password, user.passwordHash))) throw invalidLogin();
    return this.issue(subject);
  }

  async refresh(refreshToken: string) {
    try {
      const { payload } = await jwtVerify(refreshToken, this.key, { algorithms: ['HS256'] });
      if (payload.typ !== 'refresh' || !payload.sub) throw new Error('bad token');
      return { ...(await this.issue(payload.sub)), subject: payload.sub };
    } catch {
      throw new AppError(401, 'SESSION_EXPIRED', 'Please sign in again.');
    }
  }

  async verify(accessToken: string) {
    const { payload } = await jwtVerify(accessToken, this.key, { algorithms: ['HS256'] });
    if (payload.typ !== 'access' || !payload.sub) throw new Error('bad token');
    return { subject: payload.sub };
  }

  async setPassword(subject: string, password: string) {
    const user = await userBySubject(this.ddb, subject);
    if (!user) return;
    await this.ddb.update(user.PK, 'META', 'SET passwordHash = :h, updatedAt = :t', { ':h': await this.hash(password), ':t': new Date().toISOString() });
  }

  async deleteIdentity() {}
  async logout() {}
}

/** Hashes produced by the local driver, consumed when the users row is inserted. */
export const pendingHashes = new Map<string, string>();
export function takePendingHash(subject: string): string | null {
  const h = pendingHashes.get(subject) ?? null;
  pendingHashes.delete(subject);
  return h;
}

// ------------------------------------------------------------------ cognito

function mapCognitoError(err: unknown): AppError {
  const name = (err as { name?: string }).name ?? '';
  const msg = (err as Error).message ?? 'Authentication error';
  switch (name) {
    case 'NotAuthorizedException':
    case 'UserNotFoundException':
      return invalidLogin();
    case 'UserNotConfirmedException':
      return new AppError(403, 'CONFIRM_REQUIRED', 'Please confirm your email address with the code we sent you.');
    case 'UsernameExistsException':
      return new AppError(409, 'EMAIL_TAKEN', 'An account with that email already exists.');
    case 'InvalidPasswordException':
      return new AppError(400, 'WEAK_PASSWORD', msg.replace(/^.*?: /, ''));
    case 'CodeMismatchException':
    case 'ExpiredCodeException':
      return new AppError(400, 'BAD_CODE', 'That confirmation code is not valid. Request a new one.');
    case 'LimitExceededException':
    case 'TooManyRequestsException':
    case 'TooManyFailedAttemptsException':
      return new AppError(429, 'TOO_MANY_ATTEMPTS', 'Too many attempts. Please wait a few minutes and try again.');
    default:
      return new AppError(500, 'AUTH_ERROR', 'Authentication service error.');
  }
}

export class CognitoAuthDriver implements AuthDriver {
  readonly name = 'cognito' as const;
  private client: CognitoIdentityProviderClient;
  private verifier;

  constructor(private cfg: Config) {
    this.client = new CognitoIdentityProviderClient({ region: cfg.AWS_REGION });
    this.verifier = CognitoJwtVerifier.create({ userPoolId: cfg.COGNITO_USER_POOL_ID!, tokenUse: 'access', clientId: cfg.COGNITO_CLIENT_ID! });
  }

  private async call<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      throw mapCognitoError(err);
    }
  }

  async registerParent(email: string, password: string) {
    const subject = `p-${randomUUID()}`;
    await this.call(() => this.client.send(new SignUpCommand({
      ClientId: this.cfg.COGNITO_CLIENT_ID, Username: subject, Password: password,
      UserAttributes: [{ Name: 'email', Value: email }],
    })));
    return { subject, needsConfirmation: true };
  }

  async confirmParent(subject: string, code: string) {
    await this.call(() => this.client.send(new ConfirmSignUpCommand({ ClientId: this.cfg.COGNITO_CLIENT_ID, Username: subject, ConfirmationCode: code })));
  }

  async resendConfirmation(subject: string) {
    await this.call(() => this.client.send(new ResendConfirmationCodeCommand({ ClientId: this.cfg.COGNITO_CLIENT_ID, Username: subject })));
  }

  async createChild(password: string) {
    // Children get a Cognito identity with NO email or phone (data minimisation).
    const subject = `k-${randomUUID()}`;
    await this.call(() => this.client.send(new AdminCreateUserCommand({ UserPoolId: this.cfg.COGNITO_USER_POOL_ID, Username: subject, MessageAction: 'SUPPRESS' })));
    await this.setPassword(subject, password);
    return { subject };
  }

  async login(subject: string, password: string): Promise<Tokens> {
    const res = await this.call(() => this.client.send(new InitiateAuthCommand({
      ClientId: this.cfg.COGNITO_CLIENT_ID, AuthFlow: 'USER_PASSWORD_AUTH', AuthParameters: { USERNAME: subject, PASSWORD: password },
    })));
    const r = res.AuthenticationResult;
    if (!r?.AccessToken) throw new AppError(401, 'AUTH_CHALLENGE', 'Additional sign-in steps are required.');
    return { accessToken: r.AccessToken, refreshToken: r.RefreshToken ?? null, expiresIn: r.ExpiresIn ?? 3600 };
  }

  async refresh(refreshToken: string) {
    const res = await this.call(() => this.client.send(new InitiateAuthCommand({
      ClientId: this.cfg.COGNITO_CLIENT_ID, AuthFlow: 'REFRESH_TOKEN_AUTH', AuthParameters: { REFRESH_TOKEN: refreshToken },
    }))).catch(() => {
      throw new AppError(401, 'SESSION_EXPIRED', 'Please sign in again.');
    });
    const r = res.AuthenticationResult!;
    const { subject } = await this.verify(r.AccessToken!);
    return { accessToken: r.AccessToken!, refreshToken: r.RefreshToken ?? refreshToken, expiresIn: r.ExpiresIn ?? 3600, subject };
  }

  async verify(accessToken: string) {
    const payload = await this.verifier.verify(accessToken);
    return { subject: String(payload.username) };
  }

  async setPassword(subject: string, password: string) {
    await this.call(() => this.client.send(new AdminSetUserPasswordCommand({
      UserPoolId: this.cfg.COGNITO_USER_POOL_ID, Username: subject, Password: password, Permanent: true,
    })));
  }

  async deleteIdentity(subject: string) {
    await this.call(() => this.client.send(new AdminDeleteUserCommand({ UserPoolId: this.cfg.COGNITO_USER_POOL_ID, Username: subject })));
  }

  async logout(refreshToken: string | null) {
    if (!refreshToken) return;
    await this.client.send(new RevokeTokenCommand({ ClientId: this.cfg.COGNITO_CLIENT_ID, Token: refreshToken })).catch(() => undefined);
  }
}

export function createAuthDriver(cfg: Config, ddb: Ddb): AuthDriver {
  return cfg.AUTH_DRIVER === 'cognito' ? new CognitoAuthDriver(cfg) : new LocalAuthDriver(ddb, cfg.SESSION_SECRET!);
}

export async function userBySubject(ddb: Ddb, subject: string): Promise<UserRec | null> {
  const ref = await ddb.get<{ userId: string }>(K.uniqSubject(subject).PK, 'META');
  return ref ? ddb.get<UserRec>(K.user(ref.userId).PK, 'META') : null;
}
