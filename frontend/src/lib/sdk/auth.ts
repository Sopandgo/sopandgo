import type { RequestEvent } from '@sveltejs/kit';
import type { SerializeOptions } from 'cookie';
import type { Client } from './client';
import { demoCookieOptions, SESSION_SECONDS, sessionCookieOptions, type DemoRole } from '#lib/demo.js';
import type {
    EmailPreference,
    NotificationEvent,
    TwoFactorChallenge,
    TwoFactorMethod,
    TwoFactorSetup,
    TwoFactorStatus,
    User,
    UserSignatureStatus
} from './types';

interface AuthResult {
    access_token: string;
    refresh_token?: string;
}

/** A password sign-in either opens a session or asks for the second factor. */
export type LoginResult =
    | { kind: 'session' }
    | ({ kind: 'two_factor' } & TwoFactorChallenge);

/**
 * Turns a failed 2FA response into an Error whose message is the API's error
 * code in upper case (e.g. INVALID_CODE, WRONG_PASSWORD, REQUIRED_BY_ORG).
 */
async function twoFactorError(res: Response, fallback: string): Promise<Error> {
    if (res.status === 429) return new Error('TOO_MANY_ATTEMPTS');
    try {
        const body = (await res.json()) as { error?: string };
        if (body?.error) return new Error(body.error.toUpperCase());
    } catch {
        /* plain-text error */
    }
    return new Error(fallback);
}

export const auth = (client: Client, event: RequestEvent) => {

    // 1. Helper to ensure consistent cookie options
    // This is crucial: 'delete' must use the exact same options as 'set'
    const getCookieOptions = (): SerializeOptions & { path: string } => {
        const isSecure = event.url.protocol === 'https:';
        return {
            path: '/',
            httpOnly: true,
            secure: isSecure,
            sameSite: 'lax'
        };
    };

    // Access token: 5 minutes. Refresh token: as long as its session (7 days,
    // or 4 hours for a demo session).
    const setSession = (
        result: AuthResult,
        options = sessionCookieOptions(event.url.protocol === 'https:', SESSION_SECONDS)
    ) => {
        event.cookies.set('access_token', result.access_token, options.access);
        if (result.refresh_token) {
            event.cookies.set('refresh_token', result.refresh_token, options.refresh);
        }
    };

    return {
        login: async (email: string, password: string): Promise<LoginResult> => {
            const res = await client.fetch('/auth/login', {
                method: 'POST',
                body: { email, password }
            }, false);

            if (!res.ok) {
                if (res.status === 401) throw new Error('INVALID_CREDENTIALS');
                if (res.status === 403) throw new Error('ACCOUNT_INACTIVE');
                if (res.status === 429) throw new Error('TOO_MANY_ATTEMPTS');
                if (res.status === 503) throw new Error('SECOND_FACTOR_UNAVAILABLE');
                throw new Error('LOGIN_FAILED');
            }

            const result: AuthResult | ({ two_factor_required: true } & TwoFactorChallenge) = await res.json();
            if ('two_factor_required' in result && result.two_factor_required) {
                return {
                    kind: 'two_factor',
                    challenge_token: result.challenge_token,
                    methods: result.methods,
                    email_sent: !!result.email_sent,
                    expires_in: result.expires_in
                };
            }
            setSession(result as AuthResult);
            return { kind: 'session' };
        },

        /** Second sign-in step: opens the session when the code is right. */
        verifyTwoFactor: async (challengeToken: string, method: TwoFactorMethod, code: string): Promise<void> => {
            const res = await client.fetch('/auth/login/two-factor', {
                method: 'POST',
                body: { challenge_token: challengeToken, method, code }
            }, false);
            if (!res.ok) throw await twoFactorError(res, 'LOGIN_FAILED');
            setSession(await res.json());
        },

        /** Mails a one-time sign-in code (only offered when mail is set up). */
        sendTwoFactorEmail: async (challengeToken: string): Promise<void> => {
            const res = await client.fetch('/auth/login/two-factor/email', {
                method: 'POST',
                body: { challenge_token: challengeToken }
            }, false);
            if (!res.ok) throw await twoFactorError(res, 'EMAIL_FAILED');
        },

        getTwoFactorStatus: async (): Promise<TwoFactorStatus> => {
            const res = await client.fetch('/auth/me/two-factor', { method: 'GET' });
            if (!res.ok) throw await twoFactorError(res, 'TWO_FACTOR_STATUS_FAILED');
            return await res.json();
        },

        /** Starts adding an authenticator. The secret is shown once. */
        beginTwoFactorSetup: async (currentPassword: string): Promise<TwoFactorSetup> => {
            const res = await client.fetch('/auth/me/two-factor/setup', {
                method: 'POST',
                body: { current_password: currentPassword }
            });
            if (!res.ok) throw await twoFactorError(res, 'TWO_FACTOR_SETUP_FAILED');
            return await res.json();
        },

        /**
         * Confirms the new authenticator with its first code and signs out every
         * other session. Admins get recovery codes back, once.
         */
        confirmTwoFactorSetup: async (code: string): Promise<string[]> => {
            const res = await client.fetch('/auth/me/two-factor/confirm', {
                method: 'POST',
                body: { code, refresh_token: event.cookies.get('refresh_token') ?? '' }
            });
            if (!res.ok) throw await twoFactorError(res, 'TWO_FACTOR_CONFIRM_FAILED');
            const result: { recovery_codes: string[] | null } = await res.json();
            return result.recovery_codes ?? [];
        },

        disableTwoFactor: async (currentPassword: string): Promise<void> => {
            const res = await client.fetch('/auth/me/two-factor', {
                method: 'DELETE',
                body: { current_password: currentPassword }
            });
            if (!res.ok) throw await twoFactorError(res, 'TWO_FACTOR_DISABLE_FAILED');
        },

        /** Admins only: replaces the recovery codes. */
        regenerateRecoveryCodes: async (currentPassword: string): Promise<string[]> => {
            const res = await client.fetch('/auth/me/two-factor/recovery-codes', {
                method: 'POST',
                body: { current_password: currentPassword }
            });
            if (!res.ok) throw await twoFactorError(res, 'RECOVERY_CODES_FAILED');
            const result: { recovery_codes: string[] } = await res.json();
            return result.recovery_codes;
        },

        /**
         * Demo mode only: signs the visitor in as the fixed demo account for
         * role, for four hours. The API rate-limits it per visitor address,
         * which the client forwards on every call.
         */
        openDemoSession: async (role: DemoRole): Promise<void> => {
            const res = await client.fetch('/demo/session', {
                method: 'POST',
                body: { role }
            }, false);
            if (res.status === 429) throw new Error('TOO_MANY_ATTEMPTS');
            if (!res.ok) throw new Error('DEMO_SESSION_FAILED');
            setSession(await res.json(), demoCookieOptions(event.url.protocol === 'https:'));
        },

        refresh: async (refreshToken: string): Promise<AuthResult> => {
            const res = await client.fetch('/auth/refresh', {
                method: 'POST',
                body: { refresh_token: refreshToken }
            }, false);

            if (!res.ok) throw new Error('REFRESH_FAILED');
            
            const result: AuthResult = await res.json();
            setSession(result);
            return result;
        },

        getMe: async (): Promise<User> => {
            const res = await client.fetch('/auth/me', {
                method: 'GET'
            });
            if (!res.ok) throw new Error('USER_FETCH_FAILED');
            return await res.json();
        },

        getSignatureStatus: async (): Promise<UserSignatureStatus[]> => {
            const res = await client.fetch('/auth/me/signature-status', {
                method: 'GET'
            });
            if (!res.ok) throw new Error('FETCH_SIGNATURE_STATUS_FAILED');
            return await res.json();
        },

        updateLocale: async (locale: string): Promise<void> => {
            const res = await client.fetch('/auth/me/locale', {
                method: 'PATCH',
                body: { locale }
            });
            if (res.status === 400) throw new Error('UNSUPPORTED_LOCALE');
            if (!res.ok) throw new Error('UPDATE_LOCALE_FAILED');
        },

        updateTheme: async (theme: string): Promise<void> => {
            const res = await client.fetch('/auth/me/theme', {
                method: 'PATCH',
                body: { theme }
            });
            if (res.status === 400) throw new Error('UNSUPPORTED_THEME');
            if (!res.ok) throw new Error('UPDATE_THEME_FAILED');
        },

        getNotificationPreferences: async (): Promise<EmailPreference[]> => {
            const res = await client.fetch('/auth/me/notification-preferences', { method: 'GET' });
            if (!res.ok) throw new Error('NOTIFICATION_PREFERENCES_FETCH_FAILED');
            const body = (await res.json()) as { preferences: EmailPreference[] };
            return body.preferences ?? [];
        },

        updateNotificationPreference: async (event: NotificationEvent, enabled: boolean): Promise<void> => {
            const res = await client.fetch('/auth/me/notification-preferences', {
                method: 'PUT',
                body: { event, enabled }
            });
            if (res.status === 400) throw new Error('NOTIFICATION_PREFERENCE_INVALID');
            if (!res.ok) throw new Error('NOTIFICATION_PREFERENCE_SAVE_FAILED');
        },

        updatePassword: async (currentPassword: string, newPassword: string): Promise<void> => {
            const res = await client.fetch('/auth/me/update-password', {
                method: 'PATCH',
                body: { current_password: currentPassword, new_password: newPassword }
            });

            if (!res.ok) {
                // Backend returns 400 if password validation fails (e.g. too short)
                if (res.status === 400) throw new Error('WEAK_PASSWORD');
                if (res.status === 403) throw new Error('WRONG_CURRENT_PASSWORD');
                if (res.status === 429) throw new Error('TOO_MANY_ATTEMPTS');
                throw new Error('UPDATE_PASSWORD_FAILED');
            }
        },

        /** Ends every session of the signed-in user except this one. */
        signOutOtherSessions: async (): Promise<number> => {
            const refreshToken = event.cookies.get('refresh_token');
            if (!refreshToken) throw new Error('NO_SESSION');

            const res = await client.fetch('/auth/me/sessions/sign-out-others', {
                method: 'POST',
                body: { refresh_token: refreshToken }
            });
            if (!res.ok) throw new Error('SIGN_OUT_OTHERS_FAILED');

            const result: { sessions_revoked: number } = await res.json();
            return result.sessions_revoked;
        },

        /** Uploads a new profile picture (multipart field "file"). */
        uploadAvatar: async (file: File | Blob): Promise<User> => {
            const body = new FormData();
            body.append('file', file, file instanceof File ? file.name : 'avatar.jpg');
            const res = await client.fetch('/auth/me/avatar', {
                method: 'POST',
                body
            });
            if (!res.ok) {
                if (res.status === 400) throw new Error('INVALID_AVATAR');
                throw new Error('UPLOAD_AVATAR_FAILED');
            }
            return await res.json();
        },

        /** Removes the profile picture; the UI falls back to initials. */
        removeAvatar: async (): Promise<User> => {
            const res = await client.fetch('/auth/me/avatar', {
                method: 'DELETE'
            });
            if (!res.ok) throw new Error('REMOVE_AVATAR_FAILED');
            // The backend answers 204 if it cannot reload the user; fall back to /auth/me.
            if (res.status === 204) {
                const me = await client.fetch('/auth/me', { method: 'GET' });
                if (!me.ok) throw new Error('USER_FETCH_FAILED');
                return await me.json();
            }
            return await res.json();
        },

        resetPassword: async (token: string, newPassword: string): Promise<void> => {
            const res = await client.fetch('/auth/reset-password', {
                method: 'PATCH',
                body: { token, new_password: newPassword }
            });

            if (!res.ok) {
                const errorMsg = await res.text().catch(() => '');

                if (res.status === 401) {
                    throw new Error('TOKEN_INVALID_OR_EXPIRED'); 
                }

                if (res.status === 400) {
                    throw new Error(errorMsg || 'WEAK_PASSWORD');
                }

                throw new Error('UPDATE_PASSWORD_FAILED');
            }
        },

        logout: async (): Promise<boolean> => {
            const refreshToken = event.cookies.get('refresh_token');

            if (refreshToken) {
                // We use catch() here so that if the backend is down or the token is 
                // already invalid, the frontend still proceeds to clear local cookies.
                await client.fetch('/auth/logout', { 
                    method: 'POST',
                    body: { refresh_token: refreshToken }
                }).catch((err) => console.warn('Logout backend sync failed', err));
            }
            
            // FIX: Retrieve the exact same options used to create the cookies
            const opts = getCookieOptions();
            
            event.cookies.delete('access_token', opts);
            event.cookies.delete('refresh_token', opts);
            
            return true;
        }
    };
};