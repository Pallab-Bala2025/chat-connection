import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useId,
  type FormEvent,
} from "react";
import { io, type Socket } from "socket.io-client";
import {
  ArrowUpRight,
  Bell,
  Check,
  CheckCheck,
  ChevronLeft,
  CircleHelp,
  Inbox,
  Leaf,
  LockKeyhole,
  LogOut,
  MessageCircle,
  Moon,
  Plus,
  Radar,
  Search,
  Send,
  Settings2,
  ShieldCheck,
  Sun,
  Trash2,
  UnlockKeyhole,
  Users,
  X,
} from "lucide-react";
import type { Profile } from "../../../packages/contracts/src/auth";
import type { Envelope } from "../../../packages/contracts/src/messages";
import {
  createIdentity,
  destroyIdentity,
  ready,
  b64,
  wrapVault,
  unwrapVault,
  encryptMessage,
  decryptMessage,
  safetyNumber,
  type Identity,
} from "../../../packages/crypto/src";
import {
  localStore,
  type LocalMessage,
  type Pin,
} from "../../../packages/crypto/src/storage";
import { api, getCsrf } from "./api";
import { Brand } from "./Brand";
import { Privacy } from "./Privacy";
import {
  defaults,
  type Conversation,
  type PublicIdentity,
  type Settings,
} from "./types";
import { RoomCodeDiscovery } from "../../../packages/discovery/src";
import { useDirectChannel } from "./useDirectChannel";

const titles = {
  chats: "Conversations",
  discover: "Shared spaces",
  invitations: "Invitations",
  notifications: "Your notifications",
  settings: "Privacy & security",
  privacy: "Privacy at Chat Connection",
};
type Section = keyof typeof titles;
const notificationLabels: Record<string, string> = {
  INVITATION: "A new invitation",
  ACCEPTED: "Invitation accepted",
  DECLINED: "Invitation declined",
  MESSAGE: "New encrypted message",
  UNBLOCKED: "A connection is available",
  IDENTITY_CHANGED: "Verify a changed identity",
};
export function Avatar({
  name,
  small = false,
}: {
  name: string;
  small?: boolean;
}) {
  return (
    <span className={`avatar ${small ? "small" : ""}`}>
      {name
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((s) => s[0])
        .join("")
        .toUpperCase()}
    </span>
  );
}
function envelopeFrom(m: any): Envelope {
  return {
    v: 1,
    id: m.id,
    conversationId: m.conversationId,
    senderId: m.senderId,
    recipientId: m.recipientId,
    senderKeyId: m.senderKeyId,
    recipientKeyId: m.recipientKeyId,
    nonce: m.nonce,
    ciphertext: m.ciphertext,
  };
}

export function Dashboard({
  user,
  onLogout,
  onSessionEnded,
}: {
  user: Profile;
  onLogout: () => Promise<void>;
  onSessionEnded: () => void;
}) {
  const [section, setSection] = useState<Section>("chats");
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selectedId, setSelectedId] = useState<string>();
  const selected = conversations.find((c) => c.id === selectedId);
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;
  const [invitations, setInvitations] = useState<any[]>([]);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [notificationCursor, setNotificationCursor] = useState<string | null>(
    null,
  );
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [settings, setSettings] = useState<Settings>(defaults);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const [blocks, setBlocks] = useState<any[]>([]);
  const [sessions, setSessions] = useState<any[]>([]);
  const [currentSession, setCurrentSession] = useState("");
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [dark, setDark] = useState(
    () => localStorage.getItem("haven-theme") === "dark",
  );
  const [identity, setIdentity] = useState<Identity>();
  const identityRef = useRef(identity);
  identityRef.current = identity;
  const [hasVault, setHasVault] = useState(false);
  const [remoteIdentity, setRemoteIdentity] = useState<PublicIdentity | null>(
    null,
  );
  const [keys, setKeys] = useState<PublicIdentity[]>([]);
  const [pin, setPin] = useState<Pin>();
  const [verifyOpen, setVerifyOpen] = useState(false);
  const [messages, setMessages] = useState<LocalMessage[]>([]);
  const [text, setText] = useState("");
  const [revision, setRevision] = useState(0);
  const [historyLimit, setHistoryLimit] = useState(50);
  const [serverCursor, setServerCursor] = useState<string | null>(null);
  const [historyWarning, setHistoryWarning] = useState("");
  const [room, setRoom] = useState<any>(null);
  const [people, setPeople] = useState<Profile[]>([]);
  const [confirm, setConfirm] = useState<{
    title: string;
    text: string;
    action: () => Promise<void>;
  }>();
  const store = useMemo(() => localStore(user.id), [user.id]);
  const discovery = useMemo(() => new RoomCodeDiscovery(api), []);
  const socketRef = useRef<Socket | null>(null);
  const audioRef = useRef<AudioContext | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const ownKey = keys.find((k) => k.userId === user.id);
  const peerKey = keys.find((k) => k.userId === selected?.peer.id);
  const verified =
    !!identity &&
    !!pin &&
    ownKey?.publicKey === b64(identity.publicKey) &&
    pin.ownKeyId === ownKey.id &&
    pin.peerKeyId === peerKey?.id &&
    pin.peerPublicKey === peerKey.publicKey &&
    pin.ownPublicKey === ownKey.publicKey;
  const pending = invitations.filter(
    (i) => i.recipientId === user.id && i.state === "PENDING",
  ).length;
  const lock = useCallback(() => {
    if (identityRef.current) destroyIdentity(identityRef.current);
    identityRef.current = undefined;
    setIdentity(undefined);
    setMessages([]);
    setPin(undefined);
    setKeys([]);
    setText("");
  }, []);
  const run = async (operation: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await operation();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const load = useCallback(async () => {
    const [c, i, n, s, b, a, k, r] = await Promise.all([
      api("/conversations"),
      api("/invitations"),
      api("/notifications"),
      api("/settings"),
      api("/blocks"),
      api("/auth/sessions"),
      api("/keys/me"),
      api("/discovery/current"),
    ]);
    const visible = await Promise.all(
      c.conversations.map(async (conversation: Conversation) =>
        (await store.isHidden(conversation.id)) ? null : conversation,
      ),
    );
    setConversations(visible.filter(Boolean));
    setInvitations(i.invitations);
    setNotifications(n.notifications);
    setNotificationCursor(n.nextCursor);
    setUnread(n.unread);
    setSettings(s);
    setBlocks(b.blocks);
    setSessions(a.sessions);
    setCurrentSession(a.current);
    setRemoteIdentity(k.key);
    setRoom((old: any) =>
      r.room
        ? {
            ...r.room,
            ...(old?.id === r.room.id && old.code ? { code: old.code } : {}),
          }
        : null,
    );
    setPeople(r.users);
    await Promise.all(
      visible
        .filter((x): x is Conversation => !!x)
        .map((x: Conversation) => store.saveMetadata(x)),
    );
  }, [store]);
  useEffect(() => {
    void store.getVault().then((v) => setHasVault(!!v));
    void ready()
      .then(load)
      .catch((e) => setError(e.message));
  }, [load, store]);
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    localStorage.setItem("haven-theme", dark ? "dark" : "light");
  }, [dark]);
  useEffect(() => {
    const socket = io({
      transports: ["websocket"],
      auth: { csrf: getCsrf() },
      withCredentials: true,
    });
    socketRef.current = socket;
    socket.on("connect", () => {
      setConnected(true);
      void load().catch((e) => setError(e.message));
      setRevision((v) => v + 1);
    });
    socket.on("connect_error", () => setConnected(false));
    socket.on("disconnect", (reason) => {
      setConnected(false);
      if (reason === "io server disconnect") {
        lock();
        onSessionEnded();
      }
    });
    let reloadTimer: ReturnType<typeof setTimeout> | undefined;
    socket.on("refresh", (event: { kind: string }) => {
      if (event.kind !== "messages") {
        clearTimeout(reloadTimer);
        reloadTimer = setTimeout(() => {
          void load().catch((e) => setError(e.message));
        }, 150);
      }
      setRevision((v) => v + 1);
    });
    socket.on("presence", ({ userId, online }) =>
      setConversations((all) =>
        all.map((c) => (c.peer.id === userId ? { ...c, online } : c)),
      ),
    );
    const shown = new Set<string>();
    socket.on("notification", (n: { id: string; text: string }) => {
      if (shown.has(n.id)) return;
      shown.add(n.id);
      if (shown.size > 100) shown.delete(shown.values().next().value!);
      void api("/notifications")
        .then((n) => {
          setNotifications(n.notifications);
          setNotificationCursor(n.nextCursor);
          setUnread(n.unread);
        })
        .catch(() => {});
      if (
        settingsRef.current.notifications.browser &&
        "Notification" in window &&
        Notification.permission === "granted" &&
        document.hidden
      )
        new Notification("Chat Connection", { body: n.text, tag: n.id });
      const audio = audioRef.current;
      if (
        settingsRef.current.notifications.sound &&
        audio?.state === "running"
      ) {
        const oscillator = audio.createOscillator();
        const gain = audio.createGain();
        gain.gain.value = 0.035;
        oscillator.frequency.value = 660;
        oscillator.connect(gain).connect(audio.destination);
        oscillator.start();
        oscillator.stop(audio.currentTime + 0.1);
      }
    });
    return () => {
      clearTimeout(reloadTimer);
      socket.removeAllListeners();
      socket.close();
      socketRef.current = null;
    };
  }, [load, lock, onSessionEnded]);
  useEffect(() => {
    if (!identity) return;
    let timer: ReturnType<typeof setTimeout>;
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(lock, 15 * 60_000);
    };
    reset();
    window.addEventListener("pointerdown", reset);
    window.addEventListener("keydown", reset);
    window.addEventListener("pagehide", lock);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pointerdown", reset);
      window.removeEventListener("keydown", reset);
      window.removeEventListener("pagehide", lock);
    };
  }, [identity, lock]);
  useEffect(() => {
    setHistoryLimit(50);
    setServerCursor(null);
    setMessages([]);
    setHistoryWarning("");
    setVerifyOpen(false);
    setKeys([]);
    setPin(undefined);
  }, [selectedId]);
  useEffect(() => {
    let cancelled = false;
    if (!selected || selected.unavailable || !identity) {
      setKeys([]);
      setPin(undefined);
      return;
    }
    Promise.all([
      api(`/keys/conversation/${selected.id}`),
      store.getPin(identity, selected.id),
    ])
      .then(([r, p]) => {
        if (!cancelled) {
          setKeys(r.keys);
          setPin(p);
        }
      })
      .catch((e) => {
        if (!cancelled) setError(e.message);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId, selected?.unavailable, identity, revision, store]);
  const syncMessages = useCallback(
    async (cursor?: string) => {
      if (!identity || !selected || !pin || !verified) return;
      const result = await api(
        `/conversations/${selected.id}/messages${cursor ? `?cursor=${cursor}` : ""}`,
      );
      for (const m of result.messages) {
        if (
          identityRef.current !== identity ||
          selectedRef.current !== selected.id
        )
          return;
        const e = envelopeFrom(m);
        const own = e.senderId === user.id;
        if (
          e.senderKeyId !== (own ? pin.ownKeyId : pin.peerKeyId) ||
          e.recipientKeyId !== (own ? pin.peerKeyId : pin.ownKeyId)
        ) {
          setHistoryWarning(
            "Some server history belongs to an older identity. Previously saved local messages remain available.",
          );
          continue;
        }
        try {
          const content = decryptMessage(identity, pin.peerPublicKey, e);
          const status = own
            ? m.receipts.some((r: any) => r.readAt)
              ? "read"
              : m.receipts.length
                ? "delivered"
                : "sent"
            : "received";
          await store.saveMessage(identity, e, content, status);
          if (own) await store.setStatus(identity, e.id, status);
          else if (
            !m.receipts.length ||
            (settingsRef.current.privacy.readReceipts &&
              !m.receipts[0].readAt &&
              !document.hidden &&
              section === "chats")
          )
            await api(`/conversations/${selected.id}/receipts`, "POST", {
              messageId: e.id,
              read: !document.hidden && section === "chats",
            });
        } catch {
          setHistoryWarning(
            "A message could not be authenticated and was not displayed.",
          );
        }
      }
      if (
        identityRef.current !== identity ||
        selectedRef.current !== selected.id
      )
        return;
      setServerCursor(result.nextCursor);
      setMessages(
        await store.history(identity, selected.id, undefined, historyLimit),
      );
    },
    [identity, selected, pin, verified, user.id, store, historyLimit, section],
  );
  const direct = useDirectChannel({
    enabled:
      verified && settings.privacy.directConnection && !selected?.unavailable,
    connected,
    socket: socketRef,
    conversationId: selectedId,
    ownId: user.id,
    peerId: selected?.peer.id,
    ownKeyId: ownKey?.id,
    peerKeyId: peerKey?.id,
    receive: async (envelope) => {
      if (
        !identity ||
        !selected ||
        !pin ||
        identityRef.current !== identity ||
        selectedRef.current !== envelope.conversationId
      )
        return;
      const content = decryptMessage(identity, pin.peerPublicKey, envelope);
      await store.saveMessage(identity, envelope, content, "received");
      if (
        identityRef.current === identity &&
        selectedRef.current === envelope.conversationId
      )
        setMessages(
          await store.history(identity, selected.id, undefined, historyLimit),
        );
      await api(`/conversations/${selected.id}/receipts`, "POST", {
        messageId: envelope.id,
        read: !document.hidden && section === "chats",
      });
    },
  });
  // Refresh history only when verification state or a server event changes, not on every render.
  useEffect(() => {
    if (!identity || !selected) return;
    let cancelled = false;
    void store
      .history(identity, selected.id, undefined, historyLimit)
      .then((m) => {
        if (!cancelled && identityRef.current === identity) setMessages(m);
      })
      .catch((e) => {
        if (!cancelled) setError(e.message);
      });
    return () => {
      cancelled = true;
    };
  }, [identity, selectedId, historyLimit, store]);
  useEffect(() => {
    if (verified) void syncMessages().catch((e) => setError(e.message));
  }, [verified, selectedId, revision]);
  useEffect(() => {
    if (historyLimit === 50) endRef.current?.scrollIntoView({ block: "end" });
  }, [messages.length, historyLimit]);
  async function vaultSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const passphrase = String(f.get("passphrase"));
    const accountPassword = String(f.get("accountPassword") ?? "");
    await run(async () => {
      const existing = await store.getVault();
      let opened: Identity;
      if (existing) opened = await unwrapVault(user.id, passphrase, existing);
      else {
        if (passphrase !== f.get("confirmPassphrase"))
          throw new Error("Vault passphrases do not match");
        if (remoteIdentity && f.get("replace") !== "on")
          throw new Error("Confirm messaging identity replacement");
        opened = await createIdentity(user.id);
        const wrapped = await wrapVault(opened, passphrase);
        await store.saveVault(wrapped);
        try {
          await api("/keys", "POST", {
            publicKey: b64(opened.publicKey),
            replace: !!remoteIdentity,
            ...(remoteIdentity ? { password: accountPassword } : {}),
          });
        } catch (error) {
          await store.deleteVault();
          destroyIdentity(opened);
          throw error;
        }
      }
      const current = (await api("/keys/me")).key;
      if (current && current.publicKey !== b64(opened.publicKey)) {
        destroyIdentity(opened);
        throw new Error(
          "This device identity was replaced. Its vault cannot send new messages.",
        );
      }
      if (!current)
        await api("/keys", "POST", { publicKey: b64(opened.publicKey) });
      setHasVault(true);
      setIdentity(opened);
      identityRef.current = opened;
      await load();
      setRevision((v) => v + 1);
    });
  }
  async function verify(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!identity || !selected || !ownKey || !peerKey) return;
    await run(async () => {
      const value = {
        ownPublicKey: ownKey.publicKey,
        peerPublicKey: peerKey.publicKey,
        ownKeyId: ownKey.id,
        peerKeyId: peerKey.id,
        safety: safetyNumber(
          { id: user.id, publicKey: ownKey.publicKey },
          { id: selected.peer.id, publicKey: peerKey.publicKey },
        ),
      };
      await store.pin(identity, selected.id, value);
      setPin(value);
      setVerifyOpen(false);
      setRevision((v) => v + 1);
    });
  }
  async function transmit(envelope: Envelope) {
    if (!identity || !selected || !pin || !verified)
      throw new Error("Unlock and verify this conversation first");
    await api(`/conversations/${selected.id}/messages`, "POST", envelope);
    if (identityRef.current !== identity) return;
    direct.send(envelope);
    await store.setStatus(identity, envelope.id, "sent");
  }
  async function send(e: FormEvent) {
    e.preventDefault();
    if (!identity || !selected || !pin || !verified || !text.trim()) return;
    await run(async () => {
      if (new TextEncoder().encode(text.trim()).length > 8000)
        throw new Error("Please keep the message within 8,000 UTF-8 bytes.");
      const envelope = encryptMessage(
        identity,
        pin.peerPublicKey,
        {
          v: 1,
          id: crypto.randomUUID(),
          conversationId: selected.id,
          senderId: user.id,
          recipientId: selected.peer.id,
          senderKeyId: pin.ownKeyId,
          recipientKeyId: pin.peerKeyId,
        },
        text.trim(),
      );
      const content = decryptMessage(identity, pin.peerPublicKey, envelope);
      await store.saveMessage(identity, envelope, content, "pending");
      if (identityRef.current !== identity) return;
      setText("");
      const pendingHistory = await store.history(
        identity,
        selected.id,
        undefined,
        historyLimit,
      );
      if (
        selectedRef.current === selected.id &&
        identityRef.current === identity
      )
        setMessages(pendingHistory);
      try {
        await transmit(envelope);
      } catch (error) {
        if (identityRef.current === identity)
          await store.setStatus(identity, envelope.id, "failed");
        throw error;
      } finally {
        if (identityRef.current !== identity) return;
        const latest = await store.history(
          identity,
          selected.id,
          undefined,
          historyLimit,
        );
        if (
          selectedRef.current === selected.id &&
          identityRef.current === identity
        )
          setMessages(latest);
      }
    });
  }
  async function updateSettings(
    group: keyof Settings,
    name: string,
    value: boolean,
  ) {
    await run(async () => {
      if (name === "browser" && value) {
        if (
          !("Notification" in window) ||
          (await Notification.requestPermission()) !== "granted"
        )
          throw new Error(
            "Browser notifications are unavailable or permission was not granted",
          );
      }
      if (name === "sound" && value) {
        audioRef.current ??= new AudioContext();
        await audioRef.current.resume();
      }
      await api("/settings", "PATCH", { [group]: { [name]: value } });
      await load();
      if (name === "discoverable" && !value) {
        setRoom(null);
        setPeople([]);
      }
    });
  }
  async function enterRoom(e?: FormEvent<HTMLFormElement>) {
    e?.preventDefault();
    const code = e
      ? String(new FormData(e.currentTarget).get("code"))
      : undefined;
    await run(async () => {
      const result = code
        ? await discovery.join(code)
        : await discovery.create();
      setRoom(result.room);
      setPeople(result.users);
      await load();
    });
  }
  useEffect(() => {
    if (!room) return;
    const timer = setInterval(() => {
      void discovery
        .list(room.id)
        .then((r) => setPeople(r.users))
        .catch(() => {
          setRoom(null);
          setPeople([]);
        });
    }, 15_000);
    return () => clearInterval(timer);
  }, [room?.id]);
  const nav = (id: Section) => {
    setSection(id);
    setError("");
  };
  return (
    <div className={`workspace section-${section}`}>
      <nav className="rail" aria-label="Main navigation">
        <a className="rail-logo" href="/" aria-label="Chat Connection home">
          <Leaf size={26} />
        </a>
        <div className="rail-links">
          {(
            [
              { id: "chats", icon: MessageCircle, label: "Conversations" },
              { id: "discover", icon: Radar, label: "Shared spaces" },
              {
                id: "invitations",
                icon: Inbox,
                label: "Invitations",
                count: pending,
              },
              {
                id: "notifications",
                icon: Bell,
                label: "Notifications",
                count: unread,
              },
            ] as const
          ).map((n) => (
            <button
              key={n.id}
              className={section === n.id ? "active" : ""}
              aria-label={n.label}
              title={n.label}
              onClick={() => nav(n.id)}
            >
              <n.icon size={21} />
              {"count" in n && !!n.count && (
                <span className="nav-count">{n.count}</span>
              )}
            </button>
          ))}
        </div>
        <div className="rail-bottom">
          <button
            aria-label="Privacy and security"
            title="Privacy and security"
            className={section === "settings" ? "active" : ""}
            onClick={() => nav("settings")}
          >
            <Settings2 size={21} />
          </button>
          <button
            title="Privacy information"
            aria-label="Privacy information"
            onClick={() => nav("privacy")}
          >
            <CircleHelp size={20} />
          </button>
          <button
            aria-label="Sign out"
            title="Sign out"
            onClick={() =>
              void run(async () => {
                lock();
                await onLogout();
              })
            }
          >
            <LogOut size={20} />
          </button>
          <Avatar name={user.displayName} small />
        </div>
      </nav>
      <aside
        className={`conversation-sidebar ${selected && section === "chats" ? "mobile-hidden" : ""}`}
      >
        <Brand />
        <div className="sidebar-title">
          <h2>Your conversations</h2>
          <button
            className="icon-button"
            aria-label="Start a new connection"
            onClick={() => nav("discover")}
          >
            <Plus size={18} />
          </button>
        </div>
        <div className="search-field">
          <Search size={16} />
          <input
            aria-label="Search conversations"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find a conversation"
          />
        </div>
        <div className="list-caption">
          MESSAGES <span>{conversations.length}</span>
        </div>
        <div className="conversation-list">
          {conversations
            .filter((c) =>
              `${c.peer.displayName} ${c.peer.username}`
                .toLowerCase()
                .includes(query.toLowerCase()),
            )
            .map((c) => (
              <button
                key={c.id}
                className={`conversation-item ${selectedId === c.id ? "selected" : ""}`}
                onClick={() => {
                  setSelectedId(c.id);
                  nav("chats");
                }}
              >
                <span className="avatar-wrap">
                  <Avatar name={c.peer.displayName} />
                  {c.online && <i />}
                </span>
                <span>
                  <strong>{c.peer.displayName}</strong>
                  <small>
                    {c.unavailable
                      ? "Connection unavailable"
                      : "Private conversation"}
                  </small>
                </span>
                <LockKeyhole size={12} />
              </button>
            ))}
          {!conversations.length && (
            <div className="sidebar-empty">
              <MessageCircle size={24} />
              <p>
                A good conversation
                <br />
                starts with hello.
              </p>
              <button onClick={() => nav("discover")}>
                Find your people <ArrowUpRight size={13} />
              </button>
            </div>
          )}
        </div>
        <div className="sidebar-note">
          <ShieldCheck size={20} />
          <div>
            <strong>Your words stay yours.</strong>
            <p>Verified identities. Encrypted messages. No trackers.</p>
          </div>
        </div>
        <div className="sidebar-profile">
          <Avatar name={user.displayName} small />
          <div>
            <strong>{user.displayName}</strong>
            <small>@{user.username}</small>
          </div>
          <span
            className={`tiny-dot ${connected ? "online" : ""}`}
            title={connected ? "Connected" : "Reconnecting"}
          />
        </div>
      </aside>
      <main
        className={`main-panel ${section === "chats" && !selected ? "mobile-welcome" : ""}`}
      >
        <header className="topbar">
          <span className="breadcrumb">
            YOUR PRIVATE CORNER <span>/</span>{" "}
            <strong>{titles[section]}</strong>
          </span>
          <div className="top-actions">
            <span className="connection">
              <i className={connected ? "online" : ""} />
              {connected ? "Connected" : "Reconnecting"}
            </span>
            {identity && (
              <button
                className="icon-button"
                onClick={lock}
                title="Lock encrypted vault"
                aria-label="Lock encrypted vault"
              >
                <UnlockKeyhole size={18} />
              </button>
            )}
            <button
              className="icon-button"
              aria-label={dark ? "Use light mode" : "Use dark mode"}
              onClick={() => setDark((v) => !v)}
            >
              {dark ? <Sun size={18} /> : <Moon size={18} />}
            </button>
          </div>
        </header>
        {error && (
          <div className="error-banner" role="alert">
            <span>{error}</span>
            <button aria-label="Dismiss error" onClick={() => setError("")}>
              <X size={16} />
            </button>
          </div>
        )}
        {section === "chats" && !selected && (
          <div className="welcome">
            <div className="welcome-art" aria-hidden="true">
              <div className="welcome-ring" />
              <div className="welcome-ring second" />
              <div className="leaf-card">
                <Leaf size={54} />
              </div>
              <span className="floating-badge">
                <LockKeyhole size={16} />
              </span>
            </div>
            <span className="eyebrow">LESS NOISE. MORE CONNECTION.</span>
            <h1>
              A space for
              <br />
              <em>just the two of you.</em>
            </h1>
            <p>
              Share a room code with someone you know.
              <br />A simple hello could be the start of something good.
            </p>
            <button className="primary" onClick={() => nav("discover")}>
              Find your people <ArrowUpRight size={17} />
            </button>
            <div className="welcome-features">
              <span>
                <ShieldCheck size={15} /> Verified identities
              </span>
              <span>
                <LockKeyhole size={15} /> End-to-end encryption
              </span>
              <span>
                <Leaf size={15} /> No tracking
              </span>
            </div>
            <p className="quiet-note">
              Compare safety numbers before your first message.
            </p>
          </div>
        )}
        {section === "chats" && selected && (
          <div className="chat">
            <header className="chat-header">
              <button
                className="icon-button back-chat"
                aria-label="Back to conversations"
                onClick={() => setSelectedId(undefined)}
              >
                <ChevronLeft />
              </button>
              <Avatar name={selected.peer.displayName} />
              <div>
                <h2>{selected.peer.displayName}</h2>
                <span>
                  {selected.unavailable
                    ? "Connection unavailable"
                    : selected.online
                      ? "Online"
                      : "Presence unavailable"}
                </span>
              </div>
              <div className="chat-actions">
                <button
                  className="icon-button"
                  aria-label="Block this contact"
                  title="Block contact"
                  disabled={selected.unavailable}
                  onClick={() =>
                    setConfirm({
                      title: `Block ${selected.peer.displayName}?`,
                      text: "This stops new messages and invitations until you explicitly unblock this account.",
                      action: async () => {
                        await api("/blocks", "POST", {
                          userId: selected.peer.id,
                        });
                        await load();
                      },
                    })
                  }
                >
                  <ShieldCheck size={17} />
                </button>
                <button
                  className={`security-chip ${verified ? "verified" : ""}`}
                  onClick={() => setVerifyOpen(true)}
                  disabled={!identity || !ownKey || !peerKey}
                >
                  <ShieldCheck size={14} />
                  {verified ? "Identity verified" : "Verify identity"}
                </button>
                <button
                  className="icon-button"
                  aria-label="Clear local conversation"
                  title="Clear local history"
                  onClick={() =>
                    setConfirm({
                      title: "Delete this local conversation?",
                      text: "This removes messages and hides the conversation on this browser. It does not delete the other person’s copy or server ciphertext. You can restore the conversation list in settings, but deleted messages stay deleted.",
                      action: async () => {
                        await store.clearConversation(selected.id);
                        await store.hideConversation(selected.id);
                        setMessages([]);
                        setSelectedId(undefined);
                        await load();
                      },
                    })
                  }
                >
                  <Trash2 size={17} />
                </button>
              </div>
            </header>
            {!identity ? (
              <div className="vault-container">
                <VaultForm
                  hasVault={hasVault}
                  remoteIdentity={!!remoteIdentity}
                  busy={busy}
                  onSubmit={vaultSubmit}
                />
              </div>
            ) : selected.unavailable ? (
              <Empty
                icon={ShieldCheck}
                title="This connection is unavailable"
                text="New messages are disabled. You can manage your own blocks in Privacy & security."
              />
            ) : (
              <>
                {!verified && (
                  <div className="verify-banner">
                    <ShieldCheck size={20} />
                    <div>
                      <strong>
                        {!peerKey
                          ? "Waiting for their messaging identity"
                          : pin
                            ? "Identity changed. Verify again."
                            : "A little trust before the first hello."}
                      </strong>
                      <p>
                        {!peerKey
                          ? "Your partner needs to set up and unlock their vault."
                          : "Compare your safety number in person or through another trusted channel."}
                      </p>
                    </div>
                    <button
                      className="secondary"
                      disabled={!ownKey || !peerKey}
                      onClick={() => setVerifyOpen(true)}
                    >
                      Verify
                    </button>
                  </div>
                )}
                <div className="message-list" aria-label="Message history">
                  {historyWarning && <p className="notice">{historyWarning}</p>}
                  {(serverCursor || messages.length >= historyLimit) && (
                    <button
                      className="text-button older"
                      onClick={() =>
                        void run(async () => {
                          if (serverCursor) await syncMessages(serverCursor);
                          setHistoryLimit((n) => n + 50);
                        })
                      }
                    >
                      Load older messages
                    </button>
                  )}
                  {!messages.length && (
                    <div className="chat-empty">
                      <LockKeyhole size={28} />
                      <h3>Your conversation starts here.</h3>
                      <p>
                        {verified
                          ? "Only you and your verified partner can read these messages."
                          : "Verify identities to unlock messaging."}
                      </p>
                    </div>
                  )}
                  {messages.map((m) => (
                    <div
                      key={m.id}
                      className={`message-row ${m.content.senderId === user.id ? "outgoing" : "incoming"}`}
                    >
                      <div className="message-bubble">
                        <p>{m.content.text}</p>
                        <div className="message-meta">
                          <time dateTime={m.content.sentAt}>
                            {new Date(m.content.sentAt).toLocaleTimeString([], {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </time>
                          {m.content.senderId === user.id && (
                            <span
                              role="img"
                              title={m.status}
                              aria-label={m.status}
                            >
                              {m.status === "read" ||
                              m.status === "delivered" ? (
                                <CheckCheck
                                  size={14}
                                  className={m.status === "read" ? "read" : ""}
                                />
                              ) : m.status === "sent" ? (
                                <Check size={14} />
                              ) : (
                                m.status
                              )}
                            </span>
                          )}
                          <button
                            aria-label="Delete message locally"
                            onClick={() =>
                              void run(async () => {
                                await store.removeMessage(m.id);
                                setMessages((v) =>
                                  v.filter((x) => x.id !== m.id),
                                );
                              })
                            }
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                        {m.status === "failed" && (
                          <button
                            className="retry"
                            onClick={() =>
                              void run(async () => {
                                await transmit(m.envelope);
                                setMessages(
                                  await store.history(
                                    identity,
                                    selected.id,
                                    undefined,
                                    historyLimit,
                                  ),
                                );
                              })
                            }
                          >
                            Retry sending
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                  <div ref={endRef} />
                </div>
                <form className="composer" onSubmit={send}>
                  <div className="composer-input">
                    <textarea
                      aria-label="Message"
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();
                          e.currentTarget.form?.requestSubmit();
                        }
                      }}
                      maxLength={8000}
                      rows={1}
                      placeholder={
                        verified
                          ? "A thought worth sharing…"
                          : "Verify identities to start chatting"
                      }
                      disabled={!verified}
                    />
                    <button
                      className="send-button"
                      aria-label="Send encrypted message"
                      disabled={busy || !verified || !text.trim()}
                    >
                      <Send size={19} />
                    </button>
                  </div>
                  <div className="composer-caption">
                    <LockKeyhole size={11} />
                    <span>Encrypted on your device before sending</span>
                    <span className="transport-label">
                      {direct.active ? "Peer channel ready" : "Server relay"}
                    </span>
                    <span>Enter to send · Shift + Enter for a new line</span>
                  </div>
                </form>
              </>
            )}
          </div>
        )}
        {section === "discover" && (
          <div className="page-content">
            <PageTitle
              eyebrow="A SHARED PLACE TO SAY HELLO"
              title="Good company starts here."
              text="Create a room and share its code in person. Only people who enter the code can discover one another."
            />
            <div className="info-strip">
              <Radar size={20} />
              <span>
                Room codes work across browsers. They do not measure distance or
                verify that someone is nearby.
              </span>
            </div>
            <div className="discovery-grid">
              <section className="surface">
                <div className="feature-icon">
                  <Plus />
                </div>
                <h3>Make a little space.</h3>
                <p>
                  Create a temporary room, then share the code with someone you
                  want to meet.
                </p>
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() => void enterRoom()}
                >
                  Create a room <ArrowUpRight size={16} />
                </button>
              </section>
              <section className="surface">
                <div className="feature-icon alternate">
                  <Users />
                </div>
                <h3>Have a room code?</h3>
                <p>
                  Join the same room to discover people who have chosen to be
                  visible.
                </p>
                <form className="join-form" onSubmit={enterRoom}>
                  <label>
                    Room code
                    <input
                      name="code"
                      placeholder="Enter shared code"
                      required
                      minLength={8}
                      maxLength={20}
                      autoComplete="off"
                    />
                  </label>
                  <button className="secondary" disabled={busy}>
                    Join room
                  </button>
                </form>
              </section>
            </div>
            <p className="quiet-note">
              Creating or joining a room makes you discoverable there until you
              leave or it expires.
            </p>
            {room && (
              <section className="surface room-panel">
                <div className="section-heading">
                  <div>
                    <span className="eyebrow">YOUR CURRENT ROOM</span>
                    <h3>{room.code ?? "Shared room"}</h3>
                    <p>
                      Expires{" "}
                      {new Date(room.expiresAt).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </p>
                  </div>
                  <button
                    className="secondary"
                    onClick={() =>
                      void run(async () => {
                        await api(`/discovery/rooms/${room.id}`, "DELETE");
                        setRoom(null);
                        setPeople([]);
                      })
                    }
                  >
                    Leave room
                  </button>
                </div>
                {!people.length ? (
                  <p>
                    No one else is discoverable here yet. Share your room code
                    to invite someone.
                  </p>
                ) : (
                  people.map((p) => (
                    <div className="person-row" key={p.id}>
                      <Avatar name={p.displayName} />
                      <div>
                        <strong>{p.displayName}</strong>
                        <small>@{p.username}</small>
                      </div>
                      <button
                        className="secondary"
                        disabled={
                          busy ||
                          invitations.some(
                            (i) =>
                              i.state === "PENDING" &&
                              (i.senderId === p.id || i.recipientId === p.id),
                          ) ||
                          conversations.some((c) => c.peer.id === p.id)
                        }
                        onClick={() =>
                          void run(async () => {
                            await api("/invitations", "POST", {
                              recipientId: p.id,
                            });
                            await load();
                          })
                        }
                      >
                        {conversations.some((c) => c.peer.id === p.id)
                          ? "Connected"
                          : invitations.some(
                                (i) =>
                                  i.state === "PENDING" &&
                                  (i.senderId === p.id ||
                                    i.recipientId === p.id),
                              )
                            ? "Invitation pending"
                            : "Say hello"}
                      </button>
                    </div>
                  ))
                )}
              </section>
            )}
          </div>
        )}
        {section === "invitations" && (
          <div className="page-content">
            <PageTitle
              eyebrow="CONNECTION IS A CHOICE"
              title="An invitation to connect."
              text="Accept a hello when you’re ready. Rejecting an invitation permanently blocks new invitations until you explicitly unblock the sender."
            />
            <h3 className="group-title">
              Received invitations <span>{pending}</span>
            </h3>
            {!invitations.some((i) => i.recipientId === user.id) && (
              <Empty
                icon={Inbox}
                title="No invitations just yet"
                text="Join a shared room to make your first connection."
              />
            )}
            {invitations
              .filter((i) => i.recipientId === user.id)
              .map((i) => (
                <div className="surface person-row" key={i.id}>
                  <Avatar name={i.sender.displayName} />
                  <div>
                    <strong>{i.sender.displayName}</strong>
                    <small>
                      @{i.sender.username} ·{" "}
                      {new Date(i.createdAt).toLocaleDateString()}
                    </small>
                  </div>
                  {i.state === "PENDING" ? (
                    <div className="row-actions">
                      <button
                        className="secondary danger-text"
                        disabled={busy}
                        onClick={() =>
                          setConfirm({
                            title: "Reject and block this invitation?",
                            text: "This person cannot invite or message you again unless you unblock them. The restriction does not expire.",
                            action: async () => {
                              await api(
                                `/invitations/${i.id}/reject`,
                                "POST",
                                {},
                              );
                              await load();
                            },
                          })
                        }
                      >
                        Reject & block
                      </button>
                      <button
                        className="primary"
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            const r = await api(
                              `/invitations/${i.id}/accept`,
                              "POST",
                              {},
                            );
                            await load();
                            setSelectedId(r.conversation.id);
                            nav("chats");
                          })
                        }
                      >
                        Accept <Check size={15} />
                      </button>
                    </div>
                  ) : (
                    <span className="badge">
                      {i.state === "REJECTED_BLOCKED"
                        ? "Blocked"
                        : i.state === "UNBLOCKED"
                          ? "Unblocked · historical"
                          : "Accepted"}
                    </span>
                  )}
                </div>
              ))}
            <h3 className="group-title">Sent invitations</h3>
            {!invitations.some((i) => i.senderId === user.id) && (
              <p className="quiet-note">
                Your sent invitations will appear here.
              </p>
            )}
            {invitations
              .filter((i) => i.senderId === user.id)
              .map((i) => (
                <div className="surface person-row" key={i.id}>
                  <Avatar name={i.recipient.displayName} />
                  <div>
                    <strong>{i.recipient.displayName}</strong>
                    <small>@{i.recipient.username}</small>
                  </div>
                  <span className="badge">
                    {i.state === "PENDING"
                      ? "Awaiting a reply"
                      : i.state === "ACCEPTED"
                        ? "Accepted"
                        : "Declined"}
                  </span>
                </div>
              ))}
          </div>
        )}
        {section === "notifications" && (
          <div className="page-content">
            <PageTitle
              eyebrow="STAY IN THE LOOP"
              title="Only the things that matter."
              text="Invitations, connection updates, and encrypted-message alerts. Your message contents never appear here."
            />
            <div className="section-heading">
              <h3>{unread} unread</h3>
              <button
                className="text-button"
                onClick={() =>
                  void run(async () => {
                    await api("/notifications/read", "POST", {});
                    await load();
                  })
                }
              >
                Mark all as read
              </button>
            </div>
            {!notifications.length && (
              <Empty
                icon={Bell}
                title="All quiet here"
                text="New activity will appear in this private notification history."
              />
            )}
            {notifications.map((n) => (
              <button
                key={n.id}
                className={`surface notification-item ${!n.readAt ? "unread" : ""}`}
                onClick={() =>
                  void run(async () => {
                    await api("/notifications/read", "POST", { id: n.id });
                    await load();
                    if (n.type === "INVITATION") nav("invitations");
                    else if (
                      n.entityId &&
                      conversations.some((c) => c.id === n.entityId)
                    ) {
                      setSelectedId(n.entityId);
                      nav("chats");
                    }
                  })
                }
              >
                <span className="feature-icon">
                  <Bell size={18} />
                </span>
                <span>
                  <strong>
                    {notificationLabels[n.type] ?? "Connection update"}
                  </strong>
                  <small>{new Date(n.createdAt).toLocaleString()}</small>
                </span>
                {!n.readAt && <i className="tiny-dot online" />}
              </button>
            ))}
            {notificationCursor && (
              <button
                className="secondary"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const older = await api(
                      `/notifications?cursor=${notificationCursor}`,
                    );
                    setNotifications((current) => [
                      ...current,
                      ...older.notifications.filter(
                        (n: any) =>
                          !current.some((existing) => existing.id === n.id),
                      ),
                    ]);
                    setNotificationCursor(older.nextCursor);
                  })
                }
              >
                Older notifications
              </button>
            )}
          </div>
        )}
        {section === "settings" && (
          <div className="page-content">
            <PageTitle
              eyebrow="YOU SET THE BOUNDARIES"
              title="Private, on your terms."
              text="Choose how you appear, what you hear, and who can reach you."
            />
            <section className="surface">
              <div className="section-heading">
                <h3>Encrypted vault</h3>
                <span className="badge">
                  {identity ? "Unlocked on this device" : "Locked"}
                </span>
              </div>
              {identity ? (
                <>
                  <p>
                    Keys stay in this browser. Your vault locks after 15 minutes
                    without interaction.
                  </p>
                  <button className="secondary" onClick={lock}>
                    Lock vault <LockKeyhole size={15} />
                  </button>
                </>
              ) : (
                <VaultForm
                  hasVault={hasVault}
                  remoteIdentity={!!remoteIdentity}
                  busy={busy}
                  onSubmit={vaultSubmit}
                />
              )}
            </section>
            <section className="surface">
              <h3>Discoverability & connections</h3>
              <Toggle
                title="Discoverable in shared rooms"
                text="Only other members of rooms you joined can see you."
                checked={settings.privacy.discoverable}
                onChange={(v) => updateSettings("privacy", "discoverable", v)}
              />
              <Toggle
                title="Show online presence"
                text="Share your connection status with accepted, unblocked contacts."
                checked={settings.privacy.presence}
                onChange={(v) => updateSettings("privacy", "presence", v)}
              />
              <Toggle
                title="Send read receipts"
                text="Let your partner know when a message is visible in your chat."
                checked={settings.privacy.readReceipts}
                onChange={(v) => updateSettings("privacy", "readReceipts", v)}
              />
              <Toggle
                title="Allow direct WebRTC connections"
                text="Optional. Your partner may learn your network address. Both people must enable this."
                checked={settings.privacy.directConnection}
                onChange={(v) =>
                  updateSettings("privacy", "directConnection", v)
                }
              />
            </section>
            <section className="surface">
              <h3>Notifications</h3>
              <Toggle
                title="Invitation updates"
                text="New invitations and replies in your notification history."
                checked={settings.notifications.invitations}
                onChange={(v) =>
                  updateSettings("notifications", "invitations", v)
                }
              />
              <Toggle
                title="New message alerts"
                text="A generic alert without message contents."
                checked={settings.notifications.messages}
                onChange={(v) => updateSettings("notifications", "messages", v)}
              />
              <Toggle
                title="Browser notifications"
                text="Ask this browser for permission only when you enable this."
                checked={settings.notifications.browser}
                onChange={(v) => updateSettings("notifications", "browser", v)}
              />
              <Toggle
                title="Notification sound"
                text="A quiet tone for new activity while Chat Connection is open."
                checked={settings.notifications.sound}
                onChange={(v) => updateSettings("notifications", "sound", v)}
              />
              <Toggle
                title="Tell people when I unblock them"
                text="Off by default. This reveals that a connection is available again."
                checked={settings.notifications.notifyUnblock}
                onChange={(v) =>
                  updateSettings("notifications", "notifyUnblock", v)
                }
              />
            </section>
            <section className="surface">
              <h3>Blocked accounts</h3>
              {!blocks.length && <p>You haven’t blocked anyone.</p>}
              {blocks.map((b) => (
                <div className="person-row" key={b.blockedId}>
                  <Avatar name={b.blocked.displayName} />
                  <div>
                    <strong>{b.blocked.displayName}</strong>
                    <small>Blocked until you choose otherwise</small>
                  </div>
                  <button
                    className="secondary"
                    onClick={() =>
                      setConfirm({
                        title: `Unblock ${b.blocked.displayName}?`,
                        text: "They can send a new invitation. Previously rejected invitations stay closed.",
                        action: async () => {
                          await api(`/blocks/${b.blockedId}`, "DELETE");
                          await load();
                        },
                      })
                    }
                  >
                    Unblock
                  </button>
                </div>
              ))}
            </section>
            <section className="surface">
              <div className="section-heading">
                <h3>Active sessions</h3>
                <button
                  className="text-button danger-text"
                  onClick={() =>
                    setConfirm({
                      title: "Sign out everywhere?",
                      text: "All sessions will be revoked. Your encrypted local history stays on this device.",
                      action: async () => {
                        lock();
                        await api("/auth/logout-all", "POST", {});
                        onSessionEnded();
                      },
                    })
                  }
                >
                  Revoke all
                </button>
              </div>
              {sessions.map((s) => (
                <div className="person-row" key={s.id}>
                  <LockKeyhole size={20} />
                  <div>
                    <strong>
                      {s.label}{" "}
                      {s.id === currentSession && (
                        <span className="badge">This session</span>
                      )}
                    </strong>
                    <small>
                      Signed in {new Date(s.createdAt).toLocaleString()}
                    </small>
                  </div>
                  <button
                    className="secondary"
                    onClick={() =>
                      void run(async () => {
                        await api(`/auth/sessions/${s.id}`, "DELETE");
                        if (s.id === currentSession) {
                          lock();
                          onSessionEnded();
                        } else await load();
                      })
                    }
                  >
                    Revoke
                  </button>
                </div>
              ))}
            </section>
            <section className="surface">
              <h3>Local history and account</h3>
              <p className="quiet-note">
                Restore conversations hidden on this browser. Deleted messages
                remain deleted.
              </p>
              <button
                className="secondary"
                onClick={() =>
                  void run(async () => {
                    await store.restoreConversationList();
                    await load();
                  })
                }
              >
                Restore conversation list
              </button>
              <p className="quiet-note">
                Account deletion removes your server account, conversations and
                this browser’s vault. Other people’s local copies and provider
                backups may remain.
              </p>
              <button
                className="text-button danger-text"
                onClick={() => setDeleteOpen(true)}
              >
                Delete my account
              </button>
            </section>
            <button className="text-button" onClick={() => nav("privacy")}>
              Read the privacy information <ArrowUpRight size={15} />
            </button>
          </div>
        )}
        {section === "privacy" && (
          <div className="page-content">
            <Privacy />
          </div>
        )}
      </main>
      {verifyOpen && selected && ownKey && peerKey && (
        <Modal
          title="Verify this conversation"
          close={() => setVerifyOpen(false)}
        >
          <p>
            Compare this exact safety number with {selected.peer.displayName} in
            person or through another trusted channel. Both screens must show
            the same number.
          </p>
          <div className="safety-number">
            {safetyNumber(
              { id: user.id, publicKey: ownKey.publicKey },
              { id: selected.peer.id, publicKey: peerKey.publicKey },
            )}
          </div>
          <form onSubmit={verify}>
            <label className="check-label">
              <input type="checkbox" required />I independently compared the
              full number with my partner.
            </label>
            <button className="primary" disabled={busy}>
              Confirm matching identities <ShieldCheck size={16} />
            </button>
          </form>
          <p className="quiet-note">
            A server-provided name is not identity verification. A changed key
            requires a new comparison.
          </p>
        </Modal>
      )}
      {deleteOpen && (
        <Modal
          title="Permanently delete your account"
          close={() => setDeleteOpen(false)}
        >
          <p>
            This cannot be undone. Your messaging identity, server history and
            this browser’s local vault will be removed.
          </p>
          <form
            className="auth-form"
            onSubmit={(e) => {
              e.preventDefault();
              const values = new FormData(e.currentTarget);
              void run(async () => {
                await api("/auth/account", "DELETE", {
                  username: values.get("username"),
                  password: values.get("password"),
                });
                lock();
                await store.eraseDeviceData();
                onSessionEnded();
              });
            }}
          >
            <label>
              Type your username to confirm
              <input
                name="username"
                required
                autoComplete="username"
                placeholder={user.username}
              />
            </label>
            <label>
              Account password
              <input
                name="password"
                type="password"
                required
                autoComplete="current-password"
                maxLength={128}
              />
            </label>
            <button className="primary" disabled={busy}>
              Permanently delete account
            </button>
          </form>
          {error && <p role="alert">{error}</p>}
        </Modal>
      )}
      {confirm && (
        <Modal title={confirm.title} close={() => setConfirm(undefined)}>
          <p>{confirm.text}</p>
          <div className="row-actions">
            <button className="secondary" onClick={() => setConfirm(undefined)}>
              Cancel
            </button>
            <button
              className="primary"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await confirm.action();
                  setConfirm(undefined);
                })
              }
            >
              Confirm
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
function PageTitle({
  eyebrow,
  title,
  text,
}: {
  eyebrow: string;
  title: string;
  text: string;
}) {
  return (
    <header className="page-title">
      <span className="eyebrow">{eyebrow}</span>
      <h1>{title}</h1>
      <p>{text}</p>
    </header>
  );
}
function Empty({
  icon: Icon,
  title,
  text,
}: {
  icon: typeof Bell;
  title: string;
  text: string;
}) {
  return (
    <div className="empty-state">
      <Icon size={32} />
      <h3>{title}</h3>
      <p>{text}</p>
    </div>
  );
}
function Toggle({
  title,
  text,
  checked,
  onChange,
}: {
  title: string;
  text: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="toggle-row">
      <span>
        <strong>{title}</strong>
        <small>{text}</small>
      </span>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
    </label>
  );
}
function VaultForm({
  hasVault,
  remoteIdentity,
  busy,
  onSubmit,
}: {
  hasVault: boolean;
  remoteIdentity: boolean;
  busy: boolean;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
}) {
  return (
    <div className="vault-form">
      <div className="feature-icon">
        <LockKeyhole />
      </div>
      <h3>
        {hasVault
          ? "Unlock your private space."
          : "Your keys. Your conversation."}
      </h3>
      <p>
        {hasVault
          ? "Enter this device’s vault passphrase to read and send encrypted messages."
          : "Create a separate vault passphrase. It never leaves this device. Losing it or clearing browser storage can permanently lose your history."}
      </p>
      <form onSubmit={onSubmit}>
        <label>
          Vault passphrase
          <input
            name="passphrase"
            type="password"
            required
            minLength={hasVault ? 1 : 16}
            maxLength={256}
            autoComplete="off"
            placeholder={
              hasVault
                ? "Your local vault passphrase"
                : "At least 16 characters"
            }
          />
        </label>
        {!hasVault && (
          <label>
            Confirm vault passphrase
            <input
              name="confirmPassphrase"
              type="password"
              required
              minLength={16}
              maxLength={256}
              autoComplete="off"
            />
          </label>
        )}
        {!hasVault && remoteIdentity && (
          <>
            <p className="notice">
              This account already has a messaging identity. Replacement stops
              the previous device from sending and requires your partners to
              verify again. History does not transfer.
            </p>
            <label className="check-label">
              <input name="replace" type="checkbox" required />I understand and
              want to replace the messaging identity.
            </label>
            <label>
              Account password
              <input
                type="password"
                name="accountPassword"
                required
                autoComplete="current-password"
              />
            </label>
          </>
        )}
        <button className="primary" disabled={busy}>
          {hasVault ? "Unlock vault" : "Create encrypted vault"}
          <LockKeyhole size={15} />
        </button>
      </form>
    </div>
  );
}
function Modal({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    ref.current?.showModal();
    return () => ref.current?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="modal"
      onCancel={close}
      aria-labelledby={titleId}
    >
      <div className="section-heading">
        <h2 id={titleId}>{title}</h2>
        <button
          className="icon-button"
          aria-label="Close dialog"
          onClick={close}
        >
          <X size={20} />
        </button>
      </div>
      {children}
    </dialog>
  );
}
