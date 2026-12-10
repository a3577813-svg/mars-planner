// Keep the native form readable while external stylesheets are loading.
const css = `
body {
  margin: 0;
}

.loginScreen, .loginScreen * {
  box-sizing: border-box;
}

.loginScreen button, .loginScreen input {
  font: inherit;
}

.loginScreen {
  font-family: Inter, Arial, sans-serif;
  color: #252038;
  min-height: 100vh;
  position: relative;
  overflow: hidden;
  display: grid;
  grid-template-columns: minmax(300px,560px) minmax(340px,460px);
  align-items: center;
  justify-content: center;
  gap: 70px;
  padding: 64px 32px 110px;
  background: radial-gradient(circle at 20% 15%,#fff 0,#fff9f4 38%,#f7f1ff 100%);
}

.loginScreen:before {
  content: "";
  position: absolute;
  left: -8%;
  right: -8%;
  bottom: -130px;
  height: 310px;
  background: linear-gradient(135deg,#381477 0%,#5b22bb 45%,#301064 100%);
  border-radius: 50% 50% 0 0/38% 38% 0 0;
  transform: rotate(-2deg);
  box-shadow: 0 -40px 90px #5b22bb33;
}

.loginScreen .orbit {
  position: absolute;
  border: 2px dashed #7448c84d;
  border-radius: 50%;
  pointer-events: none;
}

.orbitOne {
  width: 880px;
  height: 410px;
  left: -210px;
  top: 95px;
  transform: rotate(-12deg);
}

.orbitTwo {
  width: 760px;
  height: 360px;
  right: -250px;
  top: 180px;
  transform: rotate(18deg);
  border-color: #ff6c4b55;
}

.loginScreen .planet {
  position: absolute;
  border-radius: 50%;
  filter: drop-shadow(0 22px 32px #42207822);
}

.planetOrange {
  width: 170px;
  height: 170px;
  right: -45px;
  top: 120px;
  background: radial-gradient(circle at 35% 30%,#ff7c56,#ff4b32 72%);
}

.planetPurple {
  width: 130px;
  height: 130px;
  left: -52px;
  top: 85px;
  background: radial-gradient(circle at 35% 30%,#7a3be4,#41118f 75%);
}

.loginIntro, .loginCard {
  position: relative;
  z-index: 2;
}

.loginIntro {
  text-align: center;
}

.loginIntro .marsLogo {
  display: block;
  width: min(310px,72vw);
  max-width: 100%;
  height: auto;
  margin: 0 auto 10px;
  filter: drop-shadow(0 18px 28px rgba(75,26,169,.18));
}

.loginEyebrow {
  margin: 0 0 10px;
  color: #6d47b8;
  font-size: 12px;
  font-weight: 900;
  letter-spacing: .16em;
}

.loginIntro h1 {
  margin: 0;
  color: #43209c;
  font-size: clamp(34px,4.5vw,58px);
  line-height: 1.03;
  letter-spacing: -.04em;
}

.loginTagline {
  margin: 18px 0 8px;
  color: #ff5437;
  font-size: clamp(18px,2vw,24px);
  font-weight: 850;
}

.loginCard {
  width: 100%;
  background: #ffffffed;
  backdrop-filter: blur(18px);
  border: 1px solid #fff;
  border-radius: 30px;
  padding: 32px;
  box-shadow: 0 30px 80px #3f176329;
}

.loginWelcome {
  margin: 0;
  text-align: center;
  color: #ff5437;
  font-weight: 850;
}

.loginCard h2 {
  text-align: center;
  margin: 5px 0 22px;
  color: #43209c;
  font-size: 31px;
}

.loginCard form {
  display: grid;
  gap: 15px;
}

.loginCard label {
  display: grid;
  gap: 7px;
  color: #4a3770;
  font-weight: 800;
}

.loginCard input {
  width: 100%;
  border: 1px solid #ddd2ed;
  border-radius: 14px;
  padding: 14px 15px;
  background: #fff;
  color: #30234a;
  outline: none;
}

.loginCard input:focus {
  border-color: #6630cc;
  box-shadow: 0 0 0 4px #6630cc16;
}

.loginButton {
  border: 0;
  border-radius: 15px;
  padding: 15px 18px;
  background: linear-gradient(135deg,#ff633f,#ff482f);
  color: #fff;
  font-weight: 900;
  cursor: pointer;
  box-shadow: 0 13px 28px #ff593a36;
}

.loginCard .error {
  color: #b42c2c;
  margin: 0;
}

@media (max-width:820px) {
  .loginScreen {
    grid-template-columns: 1fr;
    gap: 22px;
    padding: 32px 20px 125px;
  }
}

@media (max-width:540px) {
  .loginScreen {
    padding: 22px 14px 120px;
  }

  .loginIntro h1 {
    font-size: 34px;
  }

  .loginCard {
    padding: 23px;
    border-radius: 24px;
  }
}

@media (max-width:980px) {
  .loginIntro .marsLogo {
    width: min(230px,62vw);
  }
}
`;

export default function LoginStyles() {
  return <style id="mars-login-styles" dangerouslySetInnerHTML={{ __html: css }} />;
}
