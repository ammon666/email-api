export function constantTimeEqual(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const aBuf = encoder.encode(a);
  const bBuf = encoder.encode(b);

  if (aBuf.byteLength !== bBuf.byteLength) {
    return false;
  }

  let diff = 0;
  for (let i = 0; i < aBuf.byteLength; i++) {
    diff |= aBuf[i] ^ bBuf[i];
  }
  return diff === 0;
}

export function isAuthorized(request: Request, apiKey: string): boolean {
  // 1. 优先检查原有的 Authorization: Bearer <token> 请求头
  const authHeader = request.headers.get("Authorization");
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const headerToken = authHeader.slice(7).trim();
    if (headerToken && constantTimeEqual(headerToken, apiKey)) {
      return true;
    }
  }

  // 2. 兼容检查 URL 查询参数 (?token=<token> 或 ?key=<token>)
  const url = new URL(request.url);
  const queryToken = url.searchParams.get("token") || url.searchParams.get("key");
  if (queryToken && constantTimeEqual(queryToken.trim(), apiKey)) {
    return true;
  }

  return false;
}
