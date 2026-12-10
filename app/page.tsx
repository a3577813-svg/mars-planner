import LoginStyles from "./components/LoginStyles";

export default function Home({ searchParams }: { searchParams: { error?: string | string[] } }) {
  const error = searchParams.error === "credentials" ? "Неверный логин или пароль"
    : searchParams.error === "missing" ? "Введите логин и пароль"
    : searchParams.error === "service" ? "Не удалось выполнить вход. Попробуйте ещё раз."
    : searchParams.error === "storage" ? "Не удалось сохранить данные входа. Проверьте доступ браузера к локальному хранилищу."
    : "";
  return (
    <main className="loginScreen">
      <LoginStyles />
      <div className="orbit orbitOne" /><div className="orbit orbitTwo" />
      <div className="planet planetOrange" /><div className="planet planetPurple" />
      <section className="loginIntro">
        <img className="marsLogo" src="/mars-logo.svg" width={230} height={185} alt="МАРС" />
        <p className="loginEyebrow">ПРОЕКТИРУЕМ БУДУЩЕЕ</p>
        <h1>Живая планёрка МАРС</h1>
        <p className="loginTagline">Твой маршрут. Твои открытия. Твоё будущее.</p>
      </section>
      <section className="loginCard">
        <p className="loginWelcome">Добро пожаловать</p>
        <h2>Вход в планёрку</h2>
        <form method="post" action="/api/auth/form">
          <label>Логин или ID ученика
            <input name="login" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} required />
          </label>
          <label>Пароль
            <input name="password" type="password" autoComplete="current-password" required />
          </label>
          {error && <p className="error" role="alert">{error}</p>}
          <button type="submit" className="loginButton">Войти</button>
        </form>
      </section>
    </main>
  );
}
