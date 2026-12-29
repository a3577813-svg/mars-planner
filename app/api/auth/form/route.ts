import { NextResponse } from "next/server";
import { POST as studentLogin } from "../login/route";
import { POST as staffLogin } from "../staff-login/route";
import { POST as adminLogin } from "../admin-login/route";
import { loginDisplayCookie, loginPaths, type LoginRole } from "../../../lib/login-display";

function redirectTo(path: string) {
  return new NextResponse(null, {
    status: 303,
    headers: { Location: path, "Cache-Control": "no-store" },
  });
}

function sameOrigin(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  if (site) return site === "same-origin";
  const source = request.headers.get("origin") || request.headers.get("referer");
  if (!source) return false;
  try {
    const url = new URL(source);
    return url.host === request.headers.get("host") &&
      (url.protocol === "https:" || (process.env.NODE_ENV !== "production" && url.protocol === "http:"));
  } catch {
    return false;
  }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return new Response(null, { status: 403 });
  if (request.headers.get("content-type")?.split(";")[0] !== "application/x-www-form-urlencoded") {
    return new Response(null, { status: 415 });
  }
  const fields = await request.formData().catch(() => null);
  const rawLogin = fields?.get("login");
  const login = typeof rawLogin === "string" ? rawLogin.trim() : "";
  const password = fields?.get("password");
  if (!login || typeof password !== "string" || !password) return redirectTo("/?error=missing");

  // Invoke the same JSON handlers in-process so password validation and session creation stay identical.
  const payload = (body: { login: string } | { studentId: string }) =>
    new Request(request.url, { method: "POST", body: JSON.stringify({ ...body, password }) });
  let auth;
  let kind: "student" | "staff" | "admin";
  if (/^ID\d+$/i.test(login)) {
    kind = "student";
    auth = await studentLogin(payload({ studentId: login.toUpperCase() }));
  } else if (login === "admin") {
    kind = "admin";
    auth = await adminLogin(payload({ login }));
  } else {
    kind = "staff";
    auth = await staffLogin(payload({ login }));
    if (auth.status === 401) {
      kind = "student";
      auth = await studentLogin(payload({ studentId: login }));
    }
  }

  if (auth.status === 401) return redirectTo("/?error=credentials");
  const data = await auth.json();
  if (!auth.ok || data.ok !== true) return redirectTo("/?error=service");

  let role: LoginRole;
  let studentId: string | null = null;
  if (kind === "admin") role = "admin";
  else if (kind === "staff" && (data.role === "teacher" || data.role === "methodist")) role = data.role;
  else if (kind === "student" && typeof data.studentId === "string" && data.studentId &&
           (data.plannerType === "middle" || data.plannerType === "senior")) {
    role = data.plannerType === "senior" ? "student8" : "student7";
    studentId = data.studentId;
  } else {
    return redirectTo("/?error=service");
  }

  const response = redirectTo(loginPaths[role]);
  for (const name of ["mars_session","mars_staff_session","mars_admin_session"]) {
    if (!auth.cookies.get(name)) response.cookies.set(name,"",{path:"/",maxAge:0,httpOnly:true,sameSite:"lax",secure:process.env.NODE_ENV==="production"});
  }
  for (const cookie of auth.cookies.getAll()) response.cookies.set(cookie);
  response.cookies.set(loginDisplayCookie, JSON.stringify({ role, studentId }), {
    path: "/", sameSite: "strict", secure: process.env.NODE_ENV === "production",
  });
  return response;
}
