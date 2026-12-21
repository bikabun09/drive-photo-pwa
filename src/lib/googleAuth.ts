declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            callback: (response: {
              access_token?: string;
              expires_in?: number;
              error?: string;
              error_description?: string;
            }) => void;
            error_callback?: (err: { type: string; message?: string }) => void;
          }) => {
            requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
          };
          revoke: (token: string, done?: () => void) => void;
        };
      };
    };
  }
}

const TOKEN_STORAGE_KEY = 'iphonedrive_oauth_token';

interface StoredToken {
  accessToken: string;
  expiresAt: number;
}

export function loadCachedToken(): string | null {
  try {
    const raw = sessionStorage.getItem(TOKEN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredToken;
    if (Date.now() < parsed.expiresAt - 60_000) {
      return parsed.accessToken;
    }
    sessionStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
  return null;
}

export function clearCachedToken(): void {
  try {
    sessionStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function requestGoogleAccessToken(
  clientId: string,
  scope: string,
  prompt: '' | 'consent' = ''
): Promise<string> {
  return new Promise((resolve, reject) => {
    const oauth2 = window.google?.accounts?.oauth2;
    if (!oauth2) {
      reject(
        new Error(
          'Google Identity Services の読み込みが完了していません。ページを再読み込みしてください。'
        )
      );
      return;
    }

    const client = oauth2.initTokenClient({
      client_id: clientId,
      scope,
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(new Error(resp.error_description || resp.error || '認証に失敗しました'));
          return;
        }
        const expiresInSec = resp.expires_in ?? 3500;
        const stored: StoredToken = {
          accessToken: resp.access_token,
          expiresAt: Date.now() + expiresInSec * 1000,
        };
        try {
          sessionStorage.setItem(TOKEN_STORAGE_KEY, JSON.stringify(stored));
        } catch {
          // ignore
        }
        resolve(resp.access_token);
      },
      error_callback: (err) => {
        reject(new Error(err.message || `認証ポップアップエラー (${err.type})`));
      },
    });

    client.requestAccessToken({ prompt });
  });
}

export function revokeGoogleToken(accessToken: string): void {
  clearCachedToken();
  window.google?.accounts?.oauth2?.revoke(accessToken);
}
