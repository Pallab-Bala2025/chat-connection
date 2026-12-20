import {
  useCallback,
  useEffect,
  useState,
  lazy,
  Suspense,
  type FormEvent,
} from "react";
import { ShieldCheck, ArrowUpRight, Leaf } from "lucide-react";
import { api, bootstrapCsrf } from "./api";
import type { Profile } from "../../../packages/contracts/src/auth";
import { Brand } from "./Brand";
import { Privacy } from "./Privacy";
const Dashboard = lazy(() =>
  import("./Dashboard").then((module) => ({ default: module.Dashboard })),
);

export function App() {
  const [user, setUser] = useState<Profile | null>(null);
  const [mode, setMode] = useState<"login" | "register">("login");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [username, setUsername] = useState("");
  const endSession = useCallback(() => {
    setUser(null);
    void bootstrapCsrf().catch(() => {});
  }, []);
  useEffect(() => {
    const fragment = new URLSearchParams(location.hash.slice(1));
    if (fragment.has("reset") || fragment.has("verify")) {
      history.replaceState(null, "", location.pathname);
      setNotice(
        "Email verification and reset links are no longer used. Sign in with your username and password.",
      );
    }
    bootstrapCsrf()
      .then(() => api("/auth/me"))
      .then((r) => setUser(r.user))
      .catch(() => {});
  }, []);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setNotice("");
    const f = Object.fromEntries(new FormData(e.currentTarget));
    try {
      const result = await api(
        mode === "register" ? "/auth/register" : "/auth/login",
        "POST",
        f,
      );
      if (result.user) setUser(result.user);
      else {
        setNotice(result.message);
        setMode("login");
      }
    } catch (error) {
      setNotice((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (location.pathname === "/privacy") return <Privacy standalone />;
  if (user)
    return (
      <Suspense
        fallback={
          <main className="auth-layout">
            <p role="status">Opening your private space…</p>
          </main>
        }
      >
        <Dashboard
          user={user}
          onSessionEnded={endSession}
          onLogout={async () => {
            await api("/auth/logout", "POST");
            endSession();
          }}
        />
      </Suspense>
    );
  return (
    <main className="auth-layout">
      <section className="intro">
        <Brand />
        <span className="eyebrow">A SPACE FOR REAL CONNECTION</span>
        <h1>
          A little closer.
          <br />
          <em>A lot more private.</em>
        </h1>
        <p>
          Find your people. Start a conversation.
          <br />
          Keep it between you.
        </p>
        <div className="promise">
          <ShieldCheck size={22} />
          <span>Built around your privacy, from the very first hello.</span>
        </div>
        <div className="orbit-art" aria-hidden="true">
          <div />
          <div />
          <Leaf size={62} />
        </div>
      </section>
      <section className="auth-card">
        <span className="eyebrow">WELCOME TO CHAT CONNECTION</span>
        <h2>
          {mode === "login" ? "Your space awaits." : "Make yourself at home."}
        </h2>
        <p>Just your username and password. No email required.</p>
        <form key={mode} onSubmit={submit}>
          <label>
            Username
            <input
              name="username"
              required
              minLength={3}
              maxLength={24}
              pattern="[a-zA-Z0-9_]+"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              aria-describedby={
                mode === "register" ? "username-help" : undefined
              }
            />
          </label>
          {mode === "register" && (
            <small id="username-help">
              3–24 letters, numbers or underscores. This is also your public
              name.
            </small>
          )}
          <label>
            Password
            <input
              type="password"
              name="password"
              required
              minLength={mode === "login" ? 1 : 12}
              maxLength={128}
              autoComplete={
                mode === "login" ? "current-password" : "new-password"
              }
              placeholder={
                mode === "login" ? "Your password" : "At least 12 characters"
              }
            />
          </label>
          <button className="primary" disabled={busy}>
            {busy
              ? "One moment…"
              : mode === "login"
                ? "Sign in"
                : "Create account"}
            <ArrowUpRight size={18} />
          </button>
        </form>
        {notice && (
          <p className="notice" role="status">
            {notice}
          </p>
        )}
        <div className="auth-links">
          <button
            disabled={busy}
            onClick={() => {
              setMode(mode === "register" ? "login" : "register");
              setNotice("");
            }}
          >
            {mode === "register"
              ? "Already have an account? Sign in"
              : "New here? Create an account"}
          </button>
        </div>
        <p className="fine-print">
          Keep your password safe. Password recovery is unavailable without
          email.
        </p>
        <p className="fine-print">
          No tracking. No ads. No device permissions on arrival.{" "}
          <a href="/privacy">Privacy information</a>
        </p>
      </section>
    </main>
  );
}
