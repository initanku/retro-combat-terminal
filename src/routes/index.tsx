import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Socket } from "socket.io-client";
import api from "@/api/axios";
import { connectSocket } from "@/api/socket";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Retro Terminal Arena — Fight. Win. Earn." },
      {
        name: "description",
        content:
          "Connect to the underground combat network. Turn-based PvP fights, coin bets, daily rewards.",
      },
      { property: "og:title", content: "Retro Terminal Arena" },
      {
        property: "og:description",
        content: "Underground text-based PvP fighting terminal. Fight. Win. Earn.",
      },
    ],
  }),
  component: Index,
});

type Screen = "login" | "lobby" | "fight" | "result";

type OnlinePlayer = { name: string; status: "online" | "idle" };

type LogEntry = { id: number; text: string; kind: "info" | "hit" | "miss" | "system" };

type FightState = {
  fightId?: string;
  _id?: string;
  playerA: string;
  playerB: string;
  healthA: number;
  healthB: number;
  currentTurn: string;
  state: "active" | "finished";
  betAmount: number;
  log: string[];
  winner?: string;
};

type IncomingChallenge = { challengeId: string; from: string; bet: number };

function isMyTurn(fight: FightState | null, username: string) {
  if (!fight || fight.state !== "active") return false;
  return fight.currentTurn === username.toLowerCase();
}

function classifyLog(text: string): LogEntry["kind"] {
  const t = text.toLowerCase();
  if (t.includes("wins") || t.includes("defeated") || t.includes("fled") || t.includes("started")) return "system";
  if (t.includes("miss")) return "miss";
  if (t.includes("damage") || t.includes("punch") || t.includes("kick") || t.includes("hit")) return "hit";
  return "info";
}

function toLogEntries(log: string[]): LogEntry[] {
  return log.map((text, i) => ({ id: i, text, kind: classifyLog(text) }));
}

function Index() {
  const [screen, setScreen] = useState<Screen>("login");
  const [username, setUsername] = useState("");
  const [coins, setCoins] = useState(0);
  const [rewardIn, setRewardIn] = useState(0); // seconds until next claim
  const [challenge, setChallenge] = useState<IncomingChallenge | null>(null);
  const [onlineUsers, setOnlineUsers] = useState<string[]>([]);
  const [socket, setSocket] = useState<Socket | null>(null);
  const [fight, setFight] = useState<FightState | null>(null);
  const [finishedFight, setFinishedFight] = useState<FightState | null>(null);
  const [authError, setAuthError] = useState("");
  const [authLoading, setAuthLoading] = useState(false);

  // Reward countdown tick (approximation between polls)
  useEffect(() => {
    if (rewardIn <= 0) return;
    const t = setInterval(() => setRewardIn((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(t);
  }, [rewardIn]);

  const fetchClaimStatus = useCallback(async () => {
    try {
      const res = await api.get("/claim/status");
      const canClaim: boolean = res.data.canClaim;
      const remainingMs: number = res.data.remainingTime ?? 0;
      setRewardIn(canClaim ? 0 : Math.floor(remainingMs / 1000));
    } catch (err) {
      console.error("claim status failed", err);
    }
  }, []);

  const setupSocketListeners = useCallback(
    (s: Socket, uname: string) => {
      s.on("error_message", ({ message }: { message: string }) => {
        console.error("Server error:", message);
        setAuthError(message);
      });
      s.on("connected", (data: { onlineUsers: string[] }) => {
        setOnlineUsers(data.onlineUsers ?? []);
      });
      s.on("online_users", (users: string[]) => {
        setOnlineUsers(users ?? []);
      });
      s.on(
        "receive_challenge",
        ({ challengeId, fromUser, betAmount }: { challengeId: string; fromUser: string; betAmount: number }) => {
          setChallenge({ challengeId, from: fromUser, bet: betAmount });
        },
      );
      s.on("challenge_accepted", () => {
        /* fight_started will follow */
      });
      s.on("challenge_rejected", () => {
        /* silent — could surface a toast later */
      });
      s.on("fight_started", (data: FightState) => {
        setChallenge(null);
        setFinishedFight(null);
        setFight(data);
        setScreen("fight");
      });
      s.on("fight_update", (data: FightState) => {
        if (data.state === "finished") {
          setFinishedFight(data);
          setFight(null);
          setScreen("result");
          void fetchClaimStatus();
        } else {
          setFight(data);
        }
      });
      s.on("force_disconnect", () => {
        alert("You logged in from another session.");
        s.disconnect();
        localStorage.removeItem("token");
        localStorage.removeItem("username");
        location.reload();
      });
      void uname;
    },
    [fetchClaimStatus],
  );

  // Restore existing session
  useEffect(() => {
    const storedToken = typeof window !== "undefined" ? localStorage.getItem("token") : null;
    const storedUsername = typeof window !== "undefined" ? localStorage.getItem("username") : null;
    if (!storedToken || !storedUsername) return;
    setUsername(storedUsername);
    setScreen("lobby");
    const s = connectSocket(storedToken);
    setSocket(s);
    setupSocketListeners(s, storedUsername);
    void fetchClaimStatus();
    return () => {
      s.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleRegister = async (name: string, password: string) => {
    setAuthError("");
    setAuthLoading(true);
    try {
      await api.post("/auth/register", { username: name, password });
      setAuthError("Registered — you can now log in.");
    } catch (err: any) {
      setAuthError(err?.response?.data?.error || "Registration failed");
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogin = async (name: string, password: string) => {
    setAuthError("");
    setAuthLoading(true);
    try {
      const res = await api.post("/auth/login", { username: name, password });
      const token: string = res.data.token;
      const uname: string = res.data.username;
      if (typeof res.data.coins === "number") setCoins(res.data.coins);
      localStorage.setItem("token", token);
      localStorage.setItem("username", uname);
      setUsername(uname);
      setScreen("lobby");
      const s = connectSocket(token);
      setSocket(s);
      setupSocketListeners(s, uname);
      await fetchClaimStatus();
    } catch (err: any) {
      setAuthError(err?.response?.data?.error || "Login failed");
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogout = () => {
    localStorage.removeItem("token");
    localStorage.removeItem("username");
    socket?.disconnect();
    setSocket(null);
    setFight(null);
    setFinishedFight(null);
    setOnlineUsers([]);
    setUsername("");
    setScreen("login");
  };

  const claimCoins = async () => {
    try {
      const res = await api.post("/claim");
      if (typeof res.data.coins === "number") setCoins(res.data.coins);
      await fetchClaimStatus();
    } catch (err: any) {
      const remaining = err?.response?.data?.remainingTime;
      if (remaining) setRewardIn(Math.floor(remaining / 1000));
    }
  };

  const sendChallenge = (toUser: string, wager: number) => {
    if (!socket || !toUser.trim()) return;
    socket.emit("send_challenge", { toUser: toUser.trim(), betAmount: Number(wager) || 0 });
  };

  const acceptChallenge = () => {
    if (!socket || !challenge) return;
    socket.emit("accept_challenge", { challengeId: challenge.challengeId });
    setChallenge(null);
  };

  const rejectChallenge = () => {
    if (!socket || !challenge) return;
    socket.emit("reject_challenge", { challengeId: challenge.challengeId });
    setChallenge(null);
  };

  const sendFightAction = (action: "PUNCH" | "KICK" | "FLEE") => {
    if (!socket || !fight) return;
    socket.emit("fight_action", { fightId: fight.fightId || fight._id, action });
  };

  // Derive per-fight view values
  const activeView = useMemo(() => {
    if (!fight) return null;
    const iAmA = fight.playerA === username;
    return {
      opponent: iAmA ? fight.playerB : fight.playerA,
      myHp: iAmA ? fight.healthA : fight.healthB,
      oppHp: iAmA ? fight.healthB : fight.healthA,
      myTurn: isMyTurn(fight, username),
      log: toLogEntries(fight.log),
      bet: fight.betAmount,
    };
  }, [fight, username]);

  const resultView = useMemo(() => {
    if (!finishedFight) return null;
    const iAmA = finishedFight.playerA === username;
    return {
      opponent: iAmA ? finishedFight.playerB : finishedFight.playerA,
      myHp: iAmA ? finishedFight.healthA : finishedFight.healthB,
      oppHp: iAmA ? finishedFight.healthB : finishedFight.healthA,
      won: finishedFight.winner === username,
      log: toLogEntries(finishedFight.log),
      bet: finishedFight.betAmount,
    };
  }, [finishedFight, username]);

  return (
    <div className="crt-screen min-h-screen flex flex-col">
      <TopBar
        username={username || "guest"}
        coins={coins}
        rewardIn={rewardIn}
        connected={screen !== "login"}
      />
      <main className="flex-1 w-full max-w-6xl mx-auto px-4 py-6 md:py-10">
        {screen === "login" && (
          <LoginScreen
            onLogin={handleLogin}
            onRegister={handleRegister}
            loading={authLoading}
            error={authError}
          />
        )}
        {screen === "lobby" && (
          <LobbyScreen
            username={username}
            coins={coins}
            rewardIn={rewardIn}
            onClaim={claimCoins}
            challenge={challenge}
            onAcceptChallenge={acceptChallenge}
            onRejectChallenge={rejectChallenge}
            onSendChallenge={sendChallenge}
            onlineUsers={onlineUsers}
            onLogout={handleLogout}
          />
        )}
        {screen === "fight" && activeView && (
          <FightScreen
            username={username || "you"}
            opponent={activeView.opponent}
            bet={activeView.bet}
            playerHp={activeView.myHp}
            oppHp={activeView.oppHp}
            yourTurn={activeView.myTurn}
            fightLog={activeView.log}
            onAction={sendFightAction}
          />
        )}
        {screen === "result" && resultView && (
          <ResultScreen
            outcome={resultView.won ? "win" : "lose"}
            username={username || "you"}
            opponent={resultView.opponent}
            bet={resultView.bet}
            playerHp={resultView.myHp}
            oppHp={resultView.oppHp}
            fightLog={resultView.log}
            onRematch={() => {
              sendChallenge(resultView.opponent, resultView.bet);
              setFinishedFight(null);
              setScreen("lobby");
            }}
            onLobby={() => {
              setFinishedFight(null);
              setScreen("lobby");
            }}
          />
        )}
      </main>
      <footer className="w-full max-w-6xl mx-auto px-4 pb-6 text-center font-crt text-terminal-muted text-lg">
        &gt; connection: <span className="text-terminal-green">SECURE::TOR-NODE-7</span> &nbsp;·&nbsp; latency:{" "}
        <span className="text-terminal-green">42ms</span> &nbsp;·&nbsp; fight. win. earn.
      </footer>
    </div>
  );
}

/* ------------------------------ Top Bar ------------------------------ */
function TopBar({
  username,
  coins,
  rewardIn,
  connected,
}: {
  username: string;
  coins: number;
  rewardIn: number;
  connected: boolean;
}) {
  return (
    <header className="w-full border-b-2 border-terminal-green/40 bg-terminal-panel/80 backdrop-blur-[1px] sticky top-0 z-30">
      <div className="max-w-6xl mx-auto px-4 py-3 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <PixelLogo />
          <div className="hidden sm:block">
            <div className="font-pixel text-terminal-green text-[10px] leading-none">RETRO</div>
            <div className="font-pixel text-terminal-green text-[10px] leading-none mt-1">
              TERMINAL ARENA
            </div>
          </div>
          <div className="sm:hidden font-pixel text-terminal-green text-[8px] leading-tight">
            RTA
          </div>
        </div>
        <div className="flex items-center gap-3 sm:gap-5 font-crt text-lg">
          <span className="hidden sm:inline text-terminal-muted">
            [{connected ? <span className="text-terminal-green">ONLINE</span> : <span className="text-terminal-red">OFFLINE</span>}]
          </span>
          <span className="text-terminal-green">
            <span className="text-terminal-muted">user:</span> {username}
          </span>
          <span className="text-terminal-gold">
            ◆ {coins.toLocaleString()}
          </span>
          <span className="hidden md:inline text-terminal-amber">
            {rewardIn > 0 ? `reward ${formatDuration(rewardIn)}` : "reward READY"}
          </span>
        </div>
      </div>
    </header>
  );
}

function PixelLogo() {
  return (
    <div className="w-8 h-8 grid grid-cols-4 grid-rows-4 gap-[1px] bg-terminal-green/20 p-[2px]">
      {[
        1,1,1,1,
        1,0,0,1,
        1,0,0,1,
        1,1,1,1,
      ].map((v, i) => (
        <div
          key={i}
          className={v ? "bg-terminal-green" : "bg-transparent"}
          style={{ boxShadow: v ? "0 0 4px #00ff66" : undefined }}
        />
      ))}
    </div>
  );
}

function formatDuration(sec: number) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return `${h}h ${m.toString().padStart(2, "0")}m`;
}

/* ------------------------------ Login ------------------------------ */
function LoginScreen({ onLogin }: { onLogin: (name: string) => void }) {
  const [name, setName] = useState("");
  const [pw, setPw] = useState("");
  return (
    <div className="max-w-md mx-auto pixel-panel p-6 md:p-8">
      <div className="font-crt text-terminal-green text-xl mb-6">
        <div>&gt; booting arena_terminal.exe...</div>
        <div>&gt; connection established</div>
        <div className="pixel-cursor">&gt; awaiting credentials</div>
      </div>
      <div className="space-y-4">
        <label className="block">
          <span className="font-pixel text-[10px] text-terminal-green">USERNAME</span>
          <input
            className="pixel-input mt-2"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="enter callsign"
            autoFocus
          />
        </label>
        <label className="block">
          <span className="font-pixel text-[10px] text-terminal-green">PASSWORD</span>
          <input
            className="pixel-input mt-2"
            type="password"
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            placeholder="••••••••"
          />
        </label>
        <div className="flex gap-3 pt-2">
          <button className="pixel-btn flex-1" onClick={() => onLogin(name)}>
            LOGIN
          </button>
          <button className="pixel-btn pixel-btn-amber flex-1" onClick={() => onLogin(name)}>
            REGISTER
          </button>
        </div>
      </div>
      <div className="mt-8 text-center font-pixel text-[10px] text-terminal-green-dim tracking-widest">
        FIGHT. WIN. EARN.
      </div>
    </div>
  );
}

/* ------------------------------ Lobby ------------------------------ */
function LobbyScreen({
  username,
  coins,
  rewardIn,
  onClaim,
  challenge,
  onAcceptChallenge,
  onRejectChallenge,
  onSendChallenge,
}: {
  username: string;
  coins: number;
  rewardIn: number;
  onClaim: () => void;
  challenge: { from: string; bet: number } | null;
  onAcceptChallenge: () => void;
  onRejectChallenge: () => void;
  onSendChallenge: (opp: string, bet: number) => void;
}) {
  const [target, setTarget] = useState("");
  const [wager, setWager] = useState(50);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* LEFT: profile */}
      <section className="lg:col-span-3 pixel-panel p-5">
        <SectionTitle>PROFILE</SectionTitle>
        <div className="font-crt text-lg space-y-1 mt-2">
          <div>
            <span className="text-terminal-muted">user  </span>
            <span className="text-terminal-green">{username || "guest"}</span>
          </div>
          <div>
            <span className="text-terminal-muted">coins </span>
            <span className="text-terminal-gold">◆ {coins.toLocaleString()}</span>
          </div>
          <div>
            <span className="text-terminal-muted">state </span>
            <span className="text-terminal-green">● ONLINE</span>
          </div>
          <div>
            <span className="text-terminal-muted">rank  </span>
            <span className="text-terminal-amber">BRAWLER · 12W/7L</span>
          </div>
        </div>

        <div className="mt-5 border-t-2 border-dashed border-terminal-green/30 pt-4">
          <SectionTitle>DAILY REWARD</SectionTitle>
          {rewardIn > 0 ? (
            <div className="mt-2 font-crt text-lg">
              <div className="text-terminal-muted">available in</div>
              <div className="text-terminal-amber text-2xl">{formatDuration(rewardIn)}</div>
            </div>
          ) : (
            <button className="pixel-btn pixel-btn-amber w-full mt-2" onClick={onClaim}>
              CLAIM +100 ◆
            </button>
          )}
        </div>
      </section>

      {/* CENTER: challenge */}
      <section className="lg:col-span-5 pixel-panel p-5">
        <SectionTitle>CHALLENGE_PLAYER.EXE</SectionTitle>
        <div className="mt-3 space-y-4">
          <label className="block">
            <span className="font-pixel text-[9px] text-terminal-green">TARGET USERNAME</span>
            <input
              className="pixel-input mt-2"
              value={target}
              onChange={(e) => setTarget(e.target.value)}
              placeholder="e.g. ShadowFox"
            />
          </label>
          <label className="block">
            <span className="font-pixel text-[9px] text-terminal-green">BET AMOUNT (◆)</span>
            <input
              className="pixel-input mt-2"
              type="number"
              min={1}
              value={wager}
              onChange={(e) => setWager(Math.max(1, Number(e.target.value) || 0))}
            />
          </label>
          <button
            className="pixel-btn w-full text-sm"
            disabled={!target.trim() || wager < 1 || wager > coins}
            onClick={() => onSendChallenge(target.trim(), wager)}
          >
            ► SEND CHALLENGE
          </button>
          {wager > coins && (
            <div className="font-crt text-terminal-red text-lg">
              &gt; insufficient coin balance
            </div>
          )}
        </div>

        {challenge && (
          <div className="mt-6 pixel-panel-red p-4 relative">
            <div className="flex items-center justify-between font-pixel text-[9px] text-terminal-red mb-3">
              <span>! INCOMING CHALLENGE !</span>
              <span className="text-terminal-red-dim">DOS_ALERT</span>
            </div>
            <div className="font-crt text-xl space-y-1">
              <div>
                <span className="text-terminal-muted">from  </span>
                <span className="text-terminal-green">{challenge.from}</span>
              </div>
              <div>
                <span className="text-terminal-muted">bet   </span>
                <span className="text-terminal-gold">◆ {challenge.bet}</span>
              </div>
            </div>
            <div className="flex gap-3 mt-4">
              <button className="pixel-btn flex-1" onClick={onAcceptChallenge}>
                ACCEPT
              </button>
              <button className="pixel-btn pixel-btn-red flex-1" onClick={onRejectChallenge}>
                REJECT
              </button>
            </div>
          </div>
        )}
      </section>

      {/* RIGHT: online players */}
      <section className="lg:col-span-4 pixel-panel p-5">
        <SectionTitle>ONLINE_PLAYERS [{INITIAL_PLAYERS.length}]</SectionTitle>
        <div className="mt-3 max-h-[420px] overflow-y-auto pr-1 space-y-2">
          {INITIAL_PLAYERS.map((p) => (
            <div
              key={p.name}
              className="flex items-center justify-between border-2 border-terminal-green/30 px-3 py-2 bg-black/60"
            >
              <div className="font-crt text-lg flex items-center gap-2">
                <span
                  className={
                    p.status === "online"
                      ? "text-terminal-green"
                      : "text-terminal-amber"
                  }
                >
                  ●
                </span>
                <span className="text-terminal-green">{p.name}</span>
              </div>
              <button
                className="pixel-btn text-[8px] px-3 py-2"
                style={{ boxShadow: "3px 3px 0 var(--terminal-green-dim)" }}
                onClick={() => onSendChallenge(p.name, wager || 50)}
              >
                FIGHT
              </button>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <div className="font-pixel text-[10px] text-terminal-green tracking-widest border-b-2 border-terminal-green/40 pb-2">
      &gt; {children}
    </div>
  );
}

/* ------------------------------ Fight ------------------------------ */
function FightScreen({
  username,
  opponent,
  bet,
  playerHp,
  oppHp,
  setPlayerHp,
  setOppHp,
  fightLog,
  setFightLog,
  onFinish,
}: {
  username: string;
  opponent: string;
  bet: number;
  playerHp: number;
  oppHp: number;
  setPlayerHp: (fn: (n: number) => number) => void;
  setOppHp: (fn: (n: number) => number) => void;
  fightLog: LogEntry[];
  setFightLog: (fn: (l: LogEntry[]) => LogEntry[]) => void;
  onFinish: (win: boolean, log: LogEntry[]) => void;
}) {
  const [yourTurn, setYourTurn] = useState(true);
  const logRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: "smooth" });
  }, [fightLog]);

  const appendLog = (text: string, kind: LogEntry["kind"] = "info") => {
    setFightLog((l) => [...l, { id: Date.now() + Math.random(), text, kind }]);
  };

  const checkEnd = (pHp: number, oHp: number, extraLog?: LogEntry) => {
    if (pHp <= 0 || oHp <= 0) {
      const win = oHp <= 0;
      const finalLog = (log: LogEntry[]) => {
        const out = extraLog ? [...log, extraLog] : log;
        return [
          ...out,
          {
            id: Date.now() + Math.random(),
            text: win ? `${opponent} defeated. ${username} wins!` : `${username} was defeated.`,
            kind: "system" as const,
          },
        ];
      };
      setFightLog(finalLog);
      // Use current log snapshot via microtask
      setTimeout(() => onFinish(win, finalLog(fightLog)), 400);
      return true;
    }
    return false;
  };

  const opponentTurn = () => {
    setTimeout(() => {
      const roll = Math.random();
      if (roll < 0.12) {
        appendLog(`${opponent} missed.`, "miss");
      } else {
        const dmg = 8 + Math.floor(Math.random() * 22);
        appendLog(`${opponent} ${roll < 0.5 ? "punched" : "kicked"} for ${dmg} damage.`, "hit");
        setPlayerHp((h) => {
          const n = Math.max(0, h - dmg);
          checkEnd(n, oppHp);
          return n;
        });
      }
      setYourTurn(true);
    }, 900);
  };

  const attack = (kind: "PUNCH" | "KICK") => {
    if (!yourTurn) return;
    setYourTurn(false);
    const roll = Math.random();
    if (roll < 0.1) {
      appendLog(`${username} slipped and took 8 damage.`, "miss");
      setPlayerHp((h) => Math.max(0, h - 8));
      opponentTurn();
      return;
    }
    const dmg = kind === "PUNCH" ? 10 + Math.floor(Math.random() * 12) : 14 + Math.floor(Math.random() * 18);
    appendLog(`${username} ${kind.toLowerCase()}ed for ${dmg} damage.`, "hit");
    setOppHp((h) => {
      const n = Math.max(0, h - dmg);
      if (n <= 0) {
        setTimeout(() => onFinish(true, [...fightLog, {
          id: Date.now(), text: `${opponent} defeated. ${username} wins!`, kind: "system"
        }]), 500);
      } else {
        opponentTurn();
      }
      return n;
    });
  };

  const flee = () => {
    appendLog(`${username} fled the arena. ${opponent} wins!`, "system");
    setTimeout(() => onFinish(false, [...fightLog, {
      id: Date.now(), text: `${username} fled. ${opponent} wins!`, kind: "system"
    }]), 400);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="pixel-panel p-5">
        <div className="flex items-center justify-between font-pixel text-[9px] text-terminal-green mb-4">
          <span>&gt; ARENA_04 :: ROUND 1</span>
          <span className="text-terminal-gold">POT ◆ {bet * 2}</span>
        </div>
        <div className="grid grid-cols-3 items-center gap-4">
          <div className="text-left">
            <div className="font-pixel text-[10px] text-terminal-green truncate">{username}</div>
            <div className="font-crt text-terminal-muted text-lg">challenger</div>
          </div>
          <div className="text-center">
            <div className="font-pixel text-terminal-red text-3xl md:text-5xl">VS</div>
            <div
              className={`mt-2 font-pixel text-[10px] ${
                yourTurn ? "text-terminal-green" : "text-terminal-amber"
              }`}
            >
              {yourTurn ? "▶ YOUR TURN" : "…WAITING FOR OPPONENT"}
            </div>
          </div>
          <div className="text-right">
            <div className="font-pixel text-[10px] text-terminal-red truncate">{opponent}</div>
            <div className="font-crt text-terminal-muted text-lg">defender</div>
          </div>
        </div>

        {/* HP bars */}
        <div className="mt-6 space-y-4">
          <HealthBar name={username} hp={playerHp} align="left" />
          <HealthBar name={opponent} hp={oppHp} align="right" />
        </div>
      </div>

      {/* Actions */}
      <div className="pixel-panel p-5">
        <SectionTitle>ACTIONS</SectionTitle>
        <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
          <button className="pixel-btn" disabled={!yourTurn} onClick={() => attack("PUNCH")}>
            👊 PUNCH
          </button>
          <button className="pixel-btn" disabled={!yourTurn} onClick={() => attack("KICK")}>
            🦶 KICK
          </button>
          <button className="pixel-btn pixel-btn-red" disabled={!yourTurn} onClick={flee}>
            ✕ FLEE
          </button>
        </div>
      </div>

      {/* Combat Log */}
      <div className="pixel-panel p-5">
        <SectionTitle>COMBAT_LOG.TXT</SectionTitle>
        <div
          ref={logRef}
          className="mt-3 h-56 overflow-y-auto bg-black/60 border-2 border-terminal-green/30 p-3 font-crt text-lg leading-snug"
        >
          {fightLog.map((l, i) => {
            const isLast = i === fightLog.length - 1;
            const color =
              l.kind === "system"
                ? "text-terminal-amber"
                : l.kind === "miss"
                  ? "text-terminal-muted"
                  : "text-terminal-green";
            return (
              <div
                key={l.id}
                className={`log-entry ${color} ${isLast ? "bg-terminal-green/10 px-1" : ""}`}
              >
                &gt; {l.text}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function HealthBar({
  name,
  hp,
  align,
}: {
  name: string;
  hp: number;
  align: "left" | "right";
}) {
  const color = useMemo(() => {
    if (hp > 60) return "bg-terminal-green";
    if (hp > 30) return "bg-terminal-amber";
    return "bg-terminal-red";
  }, [hp]);
  return (
    <div>
      <div
        className={`flex items-center justify-between font-pixel text-[9px] ${
          align === "right" ? "flex-row-reverse" : ""
        }`}
      >
        <span className="text-terminal-green truncate max-w-[60%]">{name}</span>
        <span className="text-terminal-muted">HP {hp}/100</span>
      </div>
      <div className="mt-2 h-5 border-2 border-terminal-green/60 bg-black relative overflow-hidden">
        <div
          className={`health-bar-fill h-full ${color}`}
          style={{
            width: `${hp}%`,
            marginLeft: align === "right" ? "auto" : 0,
            boxShadow: "0 0 12px currentColor",
          }}
        />
        {/* pixel notches */}
        <div className="absolute inset-0 pointer-events-none flex">
          {Array.from({ length: 20 }).map((_, i) => (
            <div key={i} className="flex-1 border-r border-black/60 last:border-r-0" />
          ))}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------ Result ------------------------------ */
function ResultScreen({
  outcome,
  username,
  opponent,
  bet,
  playerHp,
  oppHp,
  fightLog,
  onRematch,
  onLobby,
}: {
  outcome: "win" | "lose";
  username: string;
  opponent: string;
  bet: number;
  playerHp: number;
  oppHp: number;
  fightLog: LogEntry[];
  onRematch: () => void;
  onLobby: () => void;
}) {
  const win = outcome === "win";
  return (
    <div className={`max-w-3xl mx-auto ${win ? "pixel-panel" : "pixel-panel-red"} p-6 md:p-8`}>
      <div
        className={`font-pixel text-3xl md:text-5xl text-center tracking-widest ${
          win ? "text-terminal-green" : "text-terminal-red"
        }`}
        style={{ textShadow: win ? "0 0 24px #00ff66" : "0 0 24px #ff3b3b" }}
      >
        {win ? "YOU WIN" : "YOU LOST"}
      </div>
      <div className="mt-2 font-crt text-lg text-terminal-muted text-center">
        &gt; match concluded · pot resolved
      </div>

      <div className="mt-6 grid grid-cols-2 md:grid-cols-4 gap-3 font-crt text-lg">
        <Stat label="winner" value={win ? username : opponent} tone={win ? "green" : "red"} />
        <Stat
          label="coins"
          value={`${win ? "+" : "-"}${bet} ◆`}
          tone={win ? "gold" : "red"}
        />
        <Stat label="your hp" value={`${playerHp}/100`} />
        <Stat label="opp hp" value={`${oppHp}/100`} />
      </div>

      <div className="mt-6">
        <SectionTitle>FINAL LOG</SectionTitle>
        <div className="mt-3 max-h-56 overflow-y-auto bg-black/60 border-2 border-terminal-green/30 p-3 font-crt text-lg">
          {fightLog.map((l) => (
            <div
              key={l.id}
              className={
                l.kind === "system"
                  ? "text-terminal-amber"
                  : l.kind === "miss"
                    ? "text-terminal-muted"
                    : "text-terminal-green"
              }
            >
              &gt; {l.text}
            </div>
          ))}
        </div>
      </div>

      <div className="mt-6 flex flex-col sm:flex-row gap-3">
        <button className="pixel-btn flex-1" onClick={onRematch}>
          ↻ REMATCH
        </button>
        <button className="pixel-btn pixel-btn-amber flex-1" onClick={onLobby}>
          ← BACK TO LOBBY
        </button>
      </div>
    </div>
  );
}

function Stat({
  label,
  value,
  tone = "green",
}: {
  label: string;
  value: string;
  tone?: "green" | "red" | "gold";
}) {
  const color =
    tone === "gold"
      ? "text-terminal-gold"
      : tone === "red"
        ? "text-terminal-red"
        : "text-terminal-green";
  return (
    <div className="border-2 border-terminal-green/30 bg-black/50 p-3">
      <div className="font-pixel text-[8px] text-terminal-muted uppercase">{label}</div>
      <div className={`mt-1 ${color}`}>{value}</div>
    </div>
  );
}
