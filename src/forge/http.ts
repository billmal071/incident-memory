export interface ProductResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

export async function readJson<T>(response: ProductResponse, what: string): Promise<T> {
  if (response.ok) return (await response.json()) as T;
  throw new Error(`${what} failed: ${response.status} ${await errorText(response)}`.trim());
}

async function errorText(response: ProductResponse): Promise<string> {
  try {
    const body = (await response.json()) as { errorMessages?: string[]; message?: string };
    return body.errorMessages?.join('; ') || body.message || '';
  } catch {
    return '';
  }
}

export function isoOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}
