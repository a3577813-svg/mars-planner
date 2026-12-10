"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";

type LoginKind = "student" | "staff" | "admin";

function postLogin(kind: LoginKind, login: string, password: string, signal: AbortSignal) {
  const endpoint = kind === "student" ? "login" : `${kind}-login`;
  const body = kind === "student" ? { studentId: login, password } : { login, password };
  return fetch(`/api/auth/${endpoint}`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
}

async function authenticate(login: string, password: string, signal: AbortSignal) {
  const standardId = /^ID\d+$/i.test(login);
  let kind: LoginKind = standardId ? "student" : login === "admin" ? "admin" : "staff";
  let response = await postLogin(kind, standardId ? login.toUpperCase() : login, password, signal);
  // Administrators can issue student IDs outside the ID + digits format.
  if (kind === "staff" && response.status === 401) {
    kind = "student";
    response = await postLogin(kind, login, password, signal);
  }

  const data = await response.json().catch(() => null);
  if (!response.ok || data?.ok !== true) {
    throw new Error(typeof data?.error === "string" ? data.error : "Не удалось выполнить вход");
  }

  if (kind === "admin") return { role: "admin", path: "/admin", studentId: null };
  if (kind === "staff" && (data.role === "teacher" || data.role === "methodist")) {
    return { role: data.role as "teacher" | "methodist", path: `/${data.role}`, studentId: null };
  }
  if (kind === "student" && typeof data.studentId === "string" && data.studentId &&
      (data.plannerType === "middle" || data.plannerType === "senior")) {
    const senior = data.plannerType === "senior";
    return {
      role: senior ? "student8" : "student7",
      path: senior ? "/senior/cabinet-preview" : "/student",
      studentId: data.studentId as string,
    };
  }
  throw new Error("Сервер не подтвердил данные учётной записи");
}

export default function Home() {
  const [ready, setReady] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const submitting = useRef(false);

  useEffect(() => { setReady(true); }, []);

  async function enter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const fields = new FormData(event.currentTarget);
    const login = String(fields.get("login") ?? "").trim();
    const password = String(fields.get("password") ?? "");
    if (!login || !password) {
      setError("Введите логин и пароль");
      return;
    }

    submitting.current = true;
    setPending(true);
    setError("");
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 20000);
    try {
      const account = await authenticate(login, password, controller.signal);
      try {
        if (account.studentId) localStorage.setItem("mars-student-id", account.studentId);
        else localStorage.removeItem("mars-student-id");
        localStorage.setItem("mars-active-account", account.role);
      } catch {
        setError("Не удалось сохранить данные входа в браузере. Проверьте доступ к локальному хранилищу.");
        return;
      }
      window.location.assign(account.path);
    } catch (cause) {
      if (controller.signal.aborted) setError("Сервер не ответил вовремя. Попробуйте ещё раз.");
      else if (cause instanceof TypeError) setError("Не удалось связаться с сервером. Проверьте соединение и повторите вход.");
      else setError(cause instanceof Error ? cause.message : "Не удалось выполнить вход");
    } finally {
      clearTimeout(timer);
      submitting.current = false;
      setPending(false);
    }
  }

  return (
    <main className="loginScreen">
      <div className="orbit orbitOne" /><div className="orbit orbitTwo" />
      <div className="planet planetOrange" /><div className="planet planetPurple" />
      <section className="loginIntro">
        <img className="marsLogo" src="/mars-logo.svg" alt="МАРС" />
        <p className="loginEyebrow">ПРОЕКТИРУЕМ БУДУЩЕЕ</p>
        <h1>Живая планёрка МАРС</h1>
        <p className="loginTagline">Твой маршрут. Твои открытия. Твоё будущее.</p>
      </section>
      <section className="loginCard">
        <p className="loginWelcome">Добро пожаловать</p>
        <h2>Вход в планёрку</h2>
        <form method="post" onSubmit={enter} aria-busy={pending}>
          <label>Логин или ID ученика
            <input name="login" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} required />
          </label>
          <label>Пароль
            <input name="password" type="password" autoComplete="current-password" required />
          </label>
          {error && <p className="error" role="alert">{error}</p>}
          <button type="submit" className="loginButton" disabled={!ready || pending}>
            {!ready ? "Загрузка формы…" : pending ? "Входим…" : "Войти"}
          </button>
          <noscript>Для входа включите JavaScript в браузере.</noscript>
        </form>
      </section>
    </main>
  );
}
