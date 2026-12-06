const encoder = new TextEncoder();
const defaultHeaders = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store"
};

function responseJson(request: Request, body: unknown, status = 200): Response {
  const origin = request.headers.get("origin") || "";
  const allowedOrigins = (Deno.env.get("ALLOWED_ORIGINS") || "")
    .split(",").map((value) => value.trim()).filter(Boolean);
  const allowOrigin = allowedOrigins.includes(origin) ? origin : "null";
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...defaultHeaders,
      "access-control-allow-origin": allowOrigin,
      "access-control-allow-headers": "authorization, apikey, content-type",
      "access-control-allow-methods": "POST, OPTIONS",
      "vary": "origin"
    }
  });
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function hmac(label: string, value: string): Promise<string> {
  const pepper = Deno.env.get("OTP_HMAC_SECRET");
  if (!pepper || pepper.length < 32) throw new Error("OTP_HMAC_SECRET phải có ít nhất 32 ký tự.");
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(pepper),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(label + ":" + value)));
  return "\\x" + hex(signature);
}

function randomHex(bytesLength: number): string {
  const bytes = new Uint8Array(bytesLength);
  crypto.getRandomValues(bytes);
  return hex(bytes);
}

function randomOtp(): string {
  const range = 0x100000000;
  const limit = Math.floor(range / 1000000) * 1000000;
  const sample = new Uint32Array(1);
  do {
    crypto.getRandomValues(sample);
  } while (sample[0] >= limit);
  return String(sample[0] % 1000000).padStart(6, "0");
}

function normalizeIdentifier(input: unknown): { normalized: string; kind: "email" | "phone" } {
  const value = String(input || "").trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    return { normalized: value.toLowerCase(), kind: "email" };
  }
  const digits = value.replace(/\D/g, "").replace(/^84/, "0");
  if (/^[0-9+\s().-]+$/.test(value) && digits.length >= 9 && digits.length <= 11) {
    return { normalized: digits, kind: "phone" };
  }
  throw new Error("Email hoặc số điện thoại chưa đúng định dạng.");
}

async function supabaseRequest(path: string, init: RequestInit = {}): Promise<any> {
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) throw new Error("Thiếu SUPABASE_URL hoặc SUPABASE_SERVICE_ROLE_KEY ở Edge Function.");
  const response = await fetch(url.replace(/\/+$/, "") + path, {
    ...init,
    headers: {
      apikey: serviceKey,
      authorization: "Bearer " + serviceKey,
      "content-type": "application/json",
      ...(init.headers || {})
    }
  });
  const raw = await response.text();
  const data = raw ? JSON.parse(raw) : null;
  if (!response.ok) throw new Error(data?.message || data?.msg || "Lỗi dịch vụ Supabase.");
  return data;
}

async function findProfile(identifier: { normalized: string; kind: "email" | "phone" }): Promise<any | null> {
  const column = identifier.kind === "email" ? "email" : "phone";
  const value = encodeURIComponent(identifier.normalized);
  const rows = await supabaseRequest(
    "/rest/v1/profiles?select=id,email,phone,status&" + column + "=eq." + value
  );
  return Array.isArray(rows) ? rows[0] || null : null;
}

async function rpc(name: string, body: Record<string, unknown>): Promise<any> {
  return supabaseRequest("/rest/v1/rpc/" + name, { method: "POST", body: JSON.stringify(body) });
}

async function sendEmail(email: string, code: string): Promise<void> {
  const apiKey = Deno.env.get("RESEND_API_KEY");
  const from = Deno.env.get("OTP_FROM_EMAIL");
  if (!apiKey || !from) throw new Error("Thiếu RESEND_API_KEY hoặc OTP_FROM_EMAIL để gửi email OTP.");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      authorization: "Bearer " + apiKey,
      "content-type": "application/json"
    },
    body: JSON.stringify({
      from,
      to: [email],
      subject: "Mã đặt lại mật khẩu thư viện",
      text: "Mã xác thực của bạn là " + code + ". Mã có hiệu lực 10 phút và chỉ dùng một lần."
    })
  });
  if (!response.ok) throw new Error("Không gửi được email xác thực. Vui lòng thử lại sau.");
}

async function requestOtp(request: Request, payload: any): Promise<Response> {
  const identifier = normalizeIdentifier(payload.identifier);
  const profile = await findProfile(identifier);
  const activeProfile = profile && profile.status === "Hoạt động" ? profile : null;
  const demoMode = Deno.env.get("OTP_DEMO_MODE") === "true";
  const now = new Date();
  const code = randomOtp();
  const identifierHash = await hmac("identifier", identifier.normalized);
  const otpHash = await hmac("otp", identifier.normalized + ":" + code);
  const issue = await rpc("issue_password_reset_otp", {
    p_identifier_hash: identifierHash,
    p_user_id: activeProfile?.id || null,
    p_otp_hash: otpHash,
    p_now: now.toISOString(),
    p_expires_at: new Date(now.getTime() + 10 * 60 * 1000).toISOString(),
    p_resend_interval_seconds: 60,
    p_max_per_hour: 5,
    p_max_attempts: 5
  });
  if (!issue?.ok) {
    if (issue?.reason === "wait") {
      return responseJson(request, {
        message: "Vui lòng đợi " + issue.wait_seconds + " giây rồi gửi lại mã.",
        wait_seconds: issue.wait_seconds
      }, 429);
    }
    return responseJson(request, { message: "Bạn đã yêu cầu mã quá nhiều lần. Vui lòng thử lại sau 1 giờ." }, 429);
  }

  if (activeProfile && !demoMode) await sendEmail(activeProfile.email, code);
  const body: Record<string, unknown> = {
    msg: "Nếu thông tin tồn tại, mã xác thực đã được gửi.",
    wait_seconds: issue.wait_seconds
  };
  if (activeProfile && demoMode) {
    body.demo = { code, minutes: 10, channel: identifier.kind === "email" ? "email" : "email đã đăng ký" };
  }
  return responseJson(request, body);
}

async function verifyOtp(request: Request, payload: any): Promise<Response> {
  const identifier = normalizeIdentifier(payload.identifier);
  const code = String(payload.code || "").trim();
  if (!/^\d{6}$/.test(code)) throw new Error("Vui lòng nhập mã gồm 6 chữ số.");
  const ticket = randomHex(32);
  const outcome = await rpc("verify_password_reset_otp", {
    p_identifier_hash: await hmac("identifier", identifier.normalized),
    p_otp_hash: await hmac("otp", identifier.normalized + ":" + code),
    p_ticket_hash: await hmac("ticket", ticket),
    p_now: new Date().toISOString()
  });
  if (outcome === "locked") {
    return responseJson(request, { message: "Bạn đã nhập sai quá nhiều lần. Vui lòng yêu cầu mã mới." }, 429);
  }
  if (outcome !== "verified") {
    return responseJson(request, { message: "Mã xác thực không đúng hoặc đã hết hạn." }, 400);
  }
  return responseJson(request, { msg: "Mã xác thực hợp lệ.", ticket });
}

async function resetPassword(request: Request, payload: any): Promise<Response> {
  const ticket = String(payload.ticket || "");
  const password = String(payload.password || "");
  if (!ticket) throw new Error("Phiên xác thực không hợp lệ hoặc đã hết hạn. Vui lòng thực hiện lại từ đầu.");
  if (password.length < 8 || !/[A-Za-zÀ-ỹ]/.test(password) || !/\d/.test(password)) {
    throw new Error("Mật khẩu phải có ít nhất 8 ký tự, gồm cả chữ và số.");
  }

  const userId = await rpc("consume_password_reset_ticket", {
    p_ticket_hash: await hmac("ticket", ticket),
    p_now: new Date().toISOString()
  });
  if (!userId) {
    return responseJson(request, { message: "Phiên xác thực không hợp lệ hoặc đã hết hạn. Vui lòng thực hiện lại từ đầu." }, 400);
  }
  await supabaseRequest("/auth/v1/admin/users/" + encodeURIComponent(userId), {
    method: "PUT",
    body: JSON.stringify({ password })
  });
  return responseJson(request, { msg: "Đã đặt lại mật khẩu. Bạn có thể đăng nhập bằng mật khẩu mới." });
}

Deno.serve(async (request: Request): Promise<Response> => {
  if (request.method === "OPTIONS") return responseJson(request, {});
  if (request.method !== "POST") return responseJson(request, { message: "Phương thức không được hỗ trợ." }, 405);

  try {
    const payload = await request.json();
    if (payload.action === "request") return await requestOtp(request, payload);
    if (payload.action === "verify") return await verifyOtp(request, payload);
    if (payload.action === "reset") return await resetPassword(request, payload);
    return responseJson(request, { message: "Yêu cầu không hợp lệ." }, 400);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Không thể xử lý yêu cầu.";
    const status = /định dạng|6 chữ số|mật khẩu phải|phiên xác thực/i.test(message) ? 400 : 500;
    return responseJson(request, { message }, status);
  }
});
