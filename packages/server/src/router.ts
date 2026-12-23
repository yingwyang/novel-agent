/** 极简路由：把 '/api/chapters/:id/save' 这样的模式编译成正则，够用就行。 */
export type Params = Record<string, string>;
export type Handler = (req: RouteRequest) => Promise<RouteResponse>;

export interface RouteRequest {
  method: string;
  path: string;
  params: Params;
  query: URLSearchParams;
  headers: Record<string, string | string[] | undefined>;
  body: string;
  /** 拿去做 SSE / 裸流输出 */
  raw: { req: unknown; res: unknown };
}

export interface RouteResponse {
  status?: number;
  json?: unknown;
  text?: string;
  /** 返回 true 表示 handler 自己接管了响应（SSE 等） */
  handled?: boolean;
}

interface Compiled { method: string; re: RegExp; keys: string[]; handler: Handler; }

export class Router {
  private routes: Compiled[] = [];

  add(method: string, pattern: string, handler: Handler): this {
    const keys: string[] = [];
    const src = pattern.replace(/\//g, '\\/').replace(/:([A-Za-z_]+)/g, (_m, k) => {
      keys.push(k);
      return '([^/]+)';
    });
    this.routes.push({ method, re: new RegExp('^' + src + '$'), keys, handler });
    return this;
  }

  get(p: string, h: Handler) { return this.add('GET', p, h); }
  post(p: string, h: Handler) { return this.add('POST', p, h); }
  put(p: string, h: Handler) { return this.add('PUT', p, h); }
  delete(p: string, h: Handler) { return this.add('DELETE', p, h); }

  match(method: string, path: string): { handler: Handler; params: Params } | null {
    for (const r of this.routes) {
      if (r.method !== method) continue;
      const m = r.re.exec(path);
      if (!m) continue;
      const params: Params = {};
      r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
      return { handler: r.handler, params };
    }
    return null;
  }
}
