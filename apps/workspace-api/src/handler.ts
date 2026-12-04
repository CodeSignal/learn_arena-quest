export const API_NAME = 'workspace-api';

export interface JsonResponse {
  status: number;
  body: unknown;
}

export function getVersion(): string {
  return process.env.APP_VERSION ?? '0.1.0';
}

export function route(method: string, pathname: string): JsonResponse {
  if (method === 'GET' && pathname === '/workspace-api/health') {
    return { status: 200, body: { status: 'ok' } };
  }
  if (method === 'GET' && pathname === '/workspace-api/version') {
    return { status: 200, body: { name: API_NAME, version: getVersion() } };
  }
  return { status: 404, body: { error: 'not found' } };
}
