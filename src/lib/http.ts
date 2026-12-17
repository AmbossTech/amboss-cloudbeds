export type HttpClient = (url: string, init?: RequestInit) => Promise<Response>;

const defaultClient: HttpClient = async (url, init) => {
  const timeout = AbortSignal.timeout(12_000);
  const signal = init?.signal ? AbortSignal.any([timeout, init.signal]) : timeout;
  return fetch(url, { ...init, signal, redirect: "error" });
};

let client: HttpClient = defaultClient;

export function setHttpClient(next: HttpClient | null): void {
  client = next ?? defaultClient;
}

export function http(url: string, init?: RequestInit): Promise<Response> {
  return client(url, init);
}
