// Session token is held strictly in JS memory (never localStorage/sessionStorage)
let authToken: string | null = null;
const catalogPaths = new Set(['/datasets', '/documents', '/sql/connections']);
const catalogRequests = new Map<string, {expires: number; result: Promise<unknown>}>();

export function setAuthToken(token: string | null) {
  catalogRequests.clear();
  authToken = token;
}

export function getAuthToken(): string | null {
  return authToken;
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const method = options.method?.toUpperCase() ?? 'GET';
  if (method !== 'GET') {
    catalogRequests.clear();
    try {
      return await request<T>(path, options);
    } finally {
      catalogRequests.clear();
    }
  }

  // Share the catalog across modules. Requests with custom cancellation or
  // headers retain their independent lifetimes.
  if (!catalogPaths.has(path) || Object.keys(options).length > 0) return request<T>(path, options);
  const cached = catalogRequests.get(path);
  if (cached && Date.now() < cached.expires) return cached.result as Promise<T>;
  const result = request<T>(path, options);
  catalogRequests.set(path, {expires: Date.now() + 3000, result});
  try {
    return await result;
  } catch (error) {
    if (catalogRequests.get(path)?.result === result) catalogRequests.delete(path);
    throw error;
  }
}

async function request<T>(
  path: string,
  options: RequestInit
): Promise<T> {
  const headers = new Headers(options.headers);
  if (authToken) {
    headers.set('Authorization', `Bearer ${authToken}`);
  }
  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let response: Response;
  try {
    response = await fetch(`/api${path}`, {...options, headers});
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new Error('The DataMind server could not be reached. Check that the project is running, then retry.');
  }

  const contentType = response.headers.get('content-type') || '';
  if (!response.ok) {
    if (contentType.includes('application/json')) {
      const errJson = await response.json().catch(() => ({}));
      throw new Error(errJson.error || `Request failed (${response.status})`);
    }
    throw new Error(`Request failed (${response.status})`);
  }

  const provider = response.headers.get('X-DataMind-Provider');
  if (provider) window.dispatchEvent(new CustomEvent('datamind:provider',{detail:provider}));
  if (contentType.includes('application/json')) {
    return (await response.json()) as T;
  }
  return (await response.text()) as unknown as T;
}

export async function downloadAuthorizedFile(path: string, filename: string) {
  const headers = new Headers();
  if (authToken) {
    headers.set('Authorization', `Bearer ${authToken}`);
  }
  const response = await fetch(`/api${path}`, { headers });
  if (!response.ok) {
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const errJson = await response.json().catch(() => ({}));
      throw new Error(errJson.error || 'Download failed.');
    }
    throw new Error('Download failed.');
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
