import {
  ArrowRight,
  Award,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  Coins,
  ExternalLink,
  Gavel,
  Paperclip,
  Play,
  Send,
  Shield,
  Smile,
  Swords,
  Users,
  Zap,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  type OnchainStatus,
  type PublicProtocolStats,
  dashboardApi,
} from './api.ts';

interface LandingPageProps {
  onOpenAuth: () => void;
  onchainStatus: OnchainStatus | null;
}

const PROGRAM_ID = '5kyHMCBzPCukLVZ5p6CCbQFAtWNNoj4oY6U74LqB5wwQ';
const USDC_MINT = 'EgFwejZD9YBLkMj74jyL6rNDVLbZortQw3n9BVGAzg69';
const PROGRAM_SOLSCAN = `https://solscan.io/account/${PROGRAM_ID}?cluster=devnet`;
const MINT_SOLSCAN = `https://solscan.io/token/${USDC_MINT}?cluster=devnet`;

interface DemoScene {
  id: string;
  label: string;
  command: string;
  shortDesc: string;
}

const SCENES: DemoScene[] = [
  {
    id: 'start',
    label: '1. /start & Faucet',
    command: '/start',
    shortDesc: 'Instant gasless Solana wallet + 1,000 Test USDC',
  },
  {
    id: 'markets',
    label: '2. /markets & Bet',
    command: '/markets',
    shortDesc: '1-tap H2H betting with atomic 1%+1% fee split',
  },
  {
    id: 'tip',
    label: '3. On-Chain /tip',
    command: '/tip @alex 25',
    shortDesc: 'Send SPL USDC to any @username in chat',
  },
  {
    id: 'battle',
    label: '4. Battle Payout',
    command: '/battle',
    shortDesc: 'Weighted on-chain USDC prizes on Solscan',
  },
];

const FAQ_ITEMS: { q: string; a: string }[] = [
  {
    q: 'Do users need a Solana wallet or SOL for gas to start trading?',
    a: 'No. On your first interaction in Telegram, the protocol creates an AES-256-GCM encrypted Solana wallet automatically and sponsors SOL gas & PDA rent via the platform authority. You can claim free Devnet Test-USDC with /faucet and export your private key to Phantom or Solflare anytime via /export (auto-destructs in 30s).',
  },
  {
    q: 'How do communities and bonded result voters earn revenue?',
    a: 'Every trade executes an atomic on-chain SPL USDC split: 98% goes to the Market Vault PDA (backing winning shares) and 1% goes to the Platform Treasury (sponsoring gasless SOL tx fees). On community markets, the remaining 1% splits 0.5% to the Community Owner (streaming to their configured Solana wallet, or automatically to their generated wallet if left blank) and 0.5% into the Resolution Voter Reward Pool — distributed equally to members who stake a $25 USDC bond and vote on the correct result. Curated global markets (auto-resolved) stream the full 1% to the Community Owner.',
  },
  {
    q: 'How does Bonded Member Result Voting, 50% Slashing, and Arbiter Escalation work?',
    a: 'When a community market outcome is proposed, members must stake a $25 USDC credibility bond (held by the platform on-chain) to vote YES or NO until quorum is reached (default 3 votes). Correct voters get 100% of their $25 bond back plus an equal share of the 0.5% market fee pool. Wrong voters are slashed by 50% ($12.50 refunded, $12.50 kept in the Protocol Treasury). Even after member votes pass quorum, any trader holding a position can still post a USDC dispute bond during the challenge window to freeze payouts and escalate to the independent Protocol Arbiter Council.',
  },
  {
    q: 'How do Cross-Community Battles and prize payouts work?',
    a: 'Community owners join battles from the App, which automatically curates eligible battle markets into their group’s /markets feed. Groups are ranked by share-weighted prediction accuracy (%) on eligible markets (tie-breakers: volume → active traders). Upon settlement, the USDC prize pool is paid on-chain strictly to winning-community members who traded eligible battle markets, weighted by winning shares.',
  },
  {
    q: 'Can every bet, tip, and payout be verified on-chain?',
    a: 'Yes. Every bet, /tip, /faucet mint, withdrawal, resolution proposal, dispute bond, Arbiter ruling, and battle payout returns a clickable Solscan transaction link directly inside Telegram and the Web App.',
  },
  {
    q: 'Is this running on Solana Devnet or Mainnet?',
    a: 'It runs live on Solana Devnet with real Anchor PDAs and SPL Test-USDC so anyone can claim $1,000 Test-USDC via /faucet and test end-to-end with zero risk. Switching to Mainnet only requires updating SOLANA_RPC_URL and SOLANA_USDC_MINT to Circle USDC.',
  },
  {
    q: 'Which chat platforms are supported?',
    a: 'Both Telegram and Discord are live! Connect Telegram groups and Discord servers from the same Community App (using Telegram or Discord login), run identical commands (/markets, /faucet, /tip, /dispute, /portfolio), and use /link to unify your Telegram and Discord accounts under one shared Solana wallet.',
  },
];

export function LandingPage({ onOpenAuth, onchainStatus }: LandingPageProps) {
  const [sceneIdx, setSceneIdx] = useState(1); // Start on the signature /markets betting scene
  const [autoPlay, setAutoPlay] = useState(true);
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [stats, setStats] = useState<PublicProtocolStats | null>(null);

  useEffect(() => {
    dashboardApi
      .getPublicStats()
      .then((s) => setStats(s))
      .catch(() => {});
  }, []);
  const [simYesPct, setSimYesPct] = useState(75);
  const [simBetLog, setSimBetLog] = useState<string | null>(
    '✅ @0xElephant bought 13.3 MOUZ on "Counter-Strike: MOUZ vs Nemiga (BO3)" for $10',
  );
  const [simMarketPage, setSimMarketPage] = useState(0);

  const demoMarkets = [
    {
      shortId: '75600570',
      category: 'ESPORTS',
      question:
        'Who will win: Counter-Strike: MOUZ vs Nemiga (BO3) - PGL Major Singapore Stage 3?',
      yesLabel: 'MOUZ',
      noLabel: 'Nemiga',
      volume: '$14,820',
      resolves: 'Dec 4, 2026, 15:00 UTC',
    },
    {
      shortId: 'SOL250',
      category: 'CRYPTO',
      question: 'Will SOL close above $250 before Dec 31, 2026?',
      yesLabel: 'YES',
      noLabel: 'NO',
      volume: '$84,210',
      resolves: 'Dec 31, 2026, 23:59 UTC',
    },
    {
      shortId: 'B9F2A1',
      category: 'BATTLE',
      question: '⚔️ Battle Market: Will BTC break a new ATH this week?',
      yesLabel: 'YES',
      noLabel: 'NO',
      volume: '$9,450',
      resolves: 'Dec 11, 2026, 18:00 UTC',
    },
  ];

  useEffect(() => {
    if (!autoPlay) return;
    const timer = setInterval(() => {
      setSceneIdx((prev) => (prev + 1) % SCENES.length);
    }, 5500);
    return () => clearInterval(timer);
  }, [autoPlay]);

  const activeMarket = demoMarkets[simMarketPage];
  const simNoPct = 100 - simYesPct;

  const handleSimBet = (side: 'yes' | 'no') => {
    setAutoPlay(false);
    const label = side === 'yes' ? activeMarket.yesLabel : activeMarket.noLabel;
    const price = side === 'yes' ? simYesPct / 100 : simNoPct / 100;
    const shares = (9.8 / Math.max(0.05, price)).toFixed(1);
    setSimYesPct((prev) =>
      side === 'yes' ? Math.min(92, prev + 2) : Math.max(8, prev - 2),
    );
    setSimBetLog(
      `✅ @0xElephant bought ${shares} ${label} on "${activeMarket.question.replace(/^Who will win:\s*/i, '').slice(0, 42)}${activeMarket.question.length > 52 ? '…' : ''}" for $10`,
    );
  };

  const programUrl = onchainStatus?.programExplorerUrl || PROGRAM_SOLSCAN;
  const mintUrl = onchainStatus?.mintExplorerUrl || MINT_SOLSCAN;

  return (
    <div className="landing-shell">
      {/* Top Navbar */}
      <header className="landing-nav">
        <div className="landing-nav-inner">
          <div className="brand" style={{ padding: 0 }}>
            <div className="brand-mark">
              <img src="/logo.png" alt="Social Prediction Protocol" />
            </div>
            <div>
              <div className="brand-title">Social Prediction Protocol</div>
              <div className="brand-sub">Solana Devnet · Live</div>
            </div>
          </div>

          <nav className="landing-nav-links">
            <a href="#demo">Live Demo</a>
            <a href="#how-it-works">How It Works</a>
            <a href="#economics">Fee Split</a>
            <a href="#onchain">On-Chain</a>
            <a href="#faq">FAQ</a>
          </nav>

          <div className="controls">
            <button className="btn btn-primary" onClick={onOpenAuth}>
              Launch App <ArrowRight size={13} />
            </button>
          </div>
        </div>
      </header>

      {/* Hero + Interactive Telegram Simulator */}
      <section className="landing-hero" id="demo">
        <div className="landing-hero-copy">
          <div className="badge-row">
            <span className="badge badge-yes">
              <span className="live-dot" /> LIVE ON SOLANA DEVNET
            </span>
            <span className="badge">TELEGRAM &amp; DISCORD NATIVE</span>
          </div>

          <h1 className="landing-h1">
            Prediction markets inside the chats your community already lives in.
          </h1>

          <p className="landing-lead">
            Turn any Telegram group or Discord server into a gasless Solana
            prediction arena. Trade live H2H prediction markets and custom
            community markets with 1-tap buttons, tip friends on-chain with{' '}
            <code>/tip</code>, and earn <strong>1% of all group volume</strong>{' '}
            automatically.
          </p>

          <div className="controls" style={{ gap: 10 }}>
            <a
              href="https://t.me/socialprediction_bot"
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-telegram"
              style={{ padding: '11px 18px', fontSize: 13.5 }}
            >
              <Send size={14} /> Try Telegram Bot <ExternalLink size={12} />
            </a>
            {onchainStatus?.discordClientId ? (
              <a
                href={`https://discord.com/oauth2/authorize?client_id=${encodeURIComponent(onchainStatus.discordClientId)}&permissions=277025459200&scope=bot%20applications.commands`}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-discord"
                style={{ padding: '11px 16px', fontSize: 13.5, textDecoration: 'none' }}
              >
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994.021-.041.001-.09-.041-.106a13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" />
                </svg>
                Invite Discord Bot <ExternalLink size={12} />
              </a>
            ) : (
              <a
                href="#how-it-works"
                className="btn"
                style={{ padding: '11px 16px', fontSize: 13.5, textDecoration: 'none' }}
              >
                How It Works <ArrowRight size={13} />
              </a>
            )}
          </div>

          <div className="landing-metrics">
            <div className="landing-metric">
              <strong>0 SOL</strong>
              <span>Gas needed by users</span>
            </div>
            <div className="landing-metric">
              <strong>0.5% + 0.5%</strong>
              <span>Owner + Correct Voters fee split</span>
            </div>
            <div className="landing-metric">
              <strong>100%</strong>
              <span>Verifiable Solscan tx links</span>
            </div>
          </div>
        </div>

        {/* Interactive Animated Telegram Phone / Chat Simulator */}
        <div className="tg-sim-wrap">
          <div className="tg-scene-tabs">
            {SCENES.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                className={`tg-scene-pill ${sceneIdx === idx ? 'active' : ''}`}
                onClick={() => {
                  setAutoPlay(false);
                  setSceneIdx(idx);
                }}
              >
                {s.label}
              </button>
            ))}
          </div>

          <div className="tg-phone">
            <div className="tg-header">
              <div className="tg-avatar">
                <img src="/logo.png" alt="Solana Alpha Traders" />
                <span className="tg-online-dot" />
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="tg-chat-name">Solana Alpha Traders</div>
                <div className="tg-chat-sub">
                  1,248 members, 84 online · @socialprediction_bot
                </div>
              </div>
              <button
                type="button"
                className="tg-play-toggle"
                onClick={() => setAutoPlay((p) => !p)}
                title={autoPlay ? 'Auto-playing scenes' : 'Resume auto-play'}
              >
                <Play size={11} /> {autoPlay ? 'Auto' : 'Paused'}
              </button>
            </div>

            <div className="tg-body" key={SCENES[sceneIdx].id}>
              <div className="tg-date-pill">Today</div>

              {/* Scene 0: /start & Faucet */}
              {sceneIdx === 0 && (
                <>
                  <div className="tg-row">
                    <div className="tg-msg-avatar tg-av-amber">K</div>
                    <div className="tg-msg tg-msg-in tg-msg-chat">
                      <div className="tg-sender tg-sender-amber">kaito.sol</div>
                      <div className="tg-text">
                        wait do I need SOL for gas to bet in here?
                        <span className="tg-inline-time">14:01</span>
                      </div>
                    </div>
                  </div>
                  <div className="tg-row">
                    <div className="tg-msg-avatar tg-av-blue">A</div>
                    <div className="tg-msg tg-msg-in tg-msg-chat">
                      <div className="tg-sender tg-sender-blue">alex</div>
                      <div className="tg-reply-quote">
                        <span className="tg-reply-author">kaito.sol</span>
                        <span>wait do I need SOL for gas to bet in here?</span>
                      </div>
                      <div className="tg-text">
                        nah 0 SOL needed, gas is sponsored. just hit{' '}
                        <code>/start</code> &amp; claim the faucet
                        <span className="tg-inline-time">14:01</span>
                      </div>
                    </div>
                  </div>
                  <div className="tg-msg tg-msg-out">
                    <span>/start</span>
                    <span className="tg-time">
                      14:02 <CheckCheck size={12} className="tg-ticks" />
                    </span>
                  </div>
                  <div className="tg-row tg-anim-in">
                    <div className="tg-msg-avatar tg-av-bot">
                      <img src="/logo.png" alt="Social Prediction Bot" />
                    </div>
                    <div className="tg-bot-stack">
                      <div className="tg-msg tg-msg-in">
                        <div className="tg-bot-name">
                          Social Prediction Bot{' '}
                          <span className="tg-bot-tag">BOT</span>
                        </div>
                        <div className="tg-text">
                          <strong>🪐 Welcome to Social Prediction Protocol</strong>
                          <br />
                          💵 Balance: <strong>$1,000 USDC</strong> · 🔑{' '}
                          <code>7xKX...9pQz</code> ·{' '}
                          <a
                            href={programUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            Solscan
                          </a>
                          <br />
                          <span style={{ color: '#9fb2c5' }}>
                            1️⃣ Claim Test USDC · 2️⃣ Run <code>/markets</code> ·
                            3️⃣ Bet in 1 tap!
                          </span>
                          <span className="tg-inline-time">14:02</span>
                        </div>
                      </div>
                      <div className="tg-kb">
                        <div className="tg-kb-row">
                          <span className="tg-kb-btn tg-kb-btn-hl">
                            💧 Claim 1,000 Test USDC
                          </span>
                          <span className="tg-kb-btn">💳 Deposit USDC</span>
                        </div>
                        <div className="tg-kb-row">
                          <span className="tg-kb-btn">⚙️ Quick Bet ($10)</span>
                          <span className="tg-kb-btn">🔐 Export Key</span>
                        </div>
                      </div>
                    </div>
                  </div>
                  <div className="tg-row tg-anim-in-delay">
                    <div className="tg-msg-avatar tg-av-bot">
                      <img src="/logo.png" alt="Social Prediction Bot" />
                    </div>
                    <div className="tg-msg tg-msg-in tg-msg-chat">
                      <div className="tg-text">
                        ✅ Minted <strong>$1,000 Test USDC</strong>! ·{' '}
                        <a
                          href={mintUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          View on Solscan
                        </a>
                        <span className="tg-inline-time">14:02</span>
                      </div>
                    </div>
                  </div>
                </>
              )}

              {/* Scene 1: Interactive /markets & 1-Tap Bet */}
              {sceneIdx === 1 && (
                <>
                  <div className="tg-row">
                    <div className="tg-msg-avatar tg-av-blue">A</div>
                    <div className="tg-msg tg-msg-in tg-msg-chat">
                      <div className="tg-sender tg-sender-blue">alex</div>
                      <div className="tg-text">
                        MOUZ looked untouchable on Mirage yesterday, no way
                        Nemiga takes this BO3 🔥
                        <span className="tg-inline-time">14:04</span>
                      </div>
                    </div>
                  </div>
                  <div className="tg-row">
                    <div className="tg-msg-avatar tg-av-pink">M</div>
                    <div className="tg-msg tg-msg-in tg-msg-chat">
                      <div className="tg-sender tg-sender-pink">maya</div>
                      <div className="tg-reply-quote">
                        <span className="tg-reply-author">alex</span>
                        <span>MOUZ looked untouchable on Mirage yesterday...</span>
                      </div>
                      <div className="tg-text">
                        idk Nemiga&apos;s Inferno is nasty, put your USDC where
                        your mouth is 😂
                        <span className="tg-inline-time">14:04</span>
                      </div>
                    </div>
                  </div>
                  <div className="tg-msg tg-msg-out">
                    <span>/markets</span>
                    <span className="tg-time">
                      14:05 <CheckCheck size={12} className="tg-ticks" />
                    </span>
                  </div>
                  <div className="tg-row tg-anim-in">
                    <div className="tg-msg-avatar tg-av-bot">
                      <img src="/logo.png" alt="Social Prediction Bot" />
                    </div>
                    <div className="tg-bot-stack">
                      <div className="tg-msg tg-msg-in">
                        <div className="tg-bot-name">
                          Social Prediction Bot{' '}
                          <span className="tg-bot-tag">BOT</span>
                        </div>
                        <div className="tg-text">
                          ⭐ 🪐 <strong>Live Market · {activeMarket.category}</strong>{' '}
                          · <code>#{activeMarket.shortId}</code>
                          <br />
                          <strong>{activeMarket.question}</strong>
                          <div className="tg-sim-bar" style={{ marginTop: 7 }}>
                            <div
                              className="tg-sim-bar-yes"
                              style={{ width: `${simYesPct}%` }}
                            />
                          </div>
                          <div className="tg-sim-odds">
                            <span className="yes-text">
                              🔵 {activeMarket.yesLabel} {simYesPct}% ($
                              {(simYesPct / 100).toFixed(2)})
                            </span>
                            <span className="no-text">
                              🔴 {activeMarket.noLabel} {simNoPct}% ($
                              {(simNoPct / 100).toFixed(2)})
                            </span>
                          </div>
                          <div style={{ marginTop: 5, fontSize: 11, color: '#9fb2c5' }}>
                            💰 Vol: <strong style={{ color: '#eef2f6' }}>{activeMarket.volume}</strong>{' '}
                            · 📅 {activeMarket.resolves}
                            <span className="tg-inline-time">14:05</span>
                          </div>
                        </div>
                      </div>
                      <div className="tg-kb">
                        <div className="tg-kb-row">
                          <button
                            type="button"
                            className="tg-kb-btn tg-kb-btn-hl"
                            onClick={() => handleSimBet('yes')}
                          >
                            {activeMarket.yesLabel} · Quick Bet
                          </button>
                          <button
                            type="button"
                            className="tg-kb-btn"
                            onClick={() => handleSimBet('no')}
                          >
                            {activeMarket.noLabel} · Quick Bet
                          </button>
                        </div>
                        <div className="tg-kb-row">
                          <button
                            type="button"
                            className="tg-kb-btn"
                            onClick={() => {
                              setAutoPlay(false);
                              setSimMarketPage(
                                (p) =>
                                  (p - 1 + demoMarkets.length) %
                                  demoMarkets.length,
                              );
                            }}
                          >
                            ◀️ Prev
                          </button>
                          <span className="tg-kb-btn">
                            {simMarketPage + 1} / 3
                          </span>
                          <button
                            type="button"
                            className="tg-kb-btn"
                            onClick={() => {
                              setAutoPlay(false);
                              setSimMarketPage(
                                (p) => (p + 1) % demoMarkets.length,
                              );
                            }}
                          >
                            Next ▶️
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                  {simBetLog && (
                    <div className="tg-row tg-anim-in-delay">
                      <div className="tg-msg-avatar tg-av-bot">
                        <img src="/logo.png" alt="Social Prediction Bot" />
                      </div>
                      <div className="tg-msg tg-msg-in tg-msg-chat">
                        <div className="tg-text">
                          {simBetLog} ·{' '}
                          <a
                            href={programUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            Solscan
                          </a>
                          <div className="tg-fee-tag">
                            Atomic split: $9.80 Vault · $0.10 Community · $0.10
                            Protocol
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                  <div className="tg-row tg-anim-in-delay">
                    <div className="tg-msg-avatar tg-av-blue">A</div>
                    <div className="tg-msg tg-msg-in tg-msg-chat">
                      <div className="tg-sender tg-sender-blue">alex</div>
                      <div className="tg-text">
                        lfgg just tailed you on {activeMarket.yesLabel} 👀
                        <span className="tg-inline-time">14:05</span>
                      </div>
                    </div>
                  </div>
                </>
              )}

              {/* Scene 2: On-Chain /tip */}
              {sceneIdx === 2 && (
                <>
                  <div className="tg-row">
                    <div className="tg-msg-avatar tg-av-blue">A</div>
                    <div className="tg-msg tg-msg-in tg-msg-chat">
                      <div className="tg-sender tg-sender-blue">alex</div>
                      <div className="tg-text">
                        called that SOL breakout 2 hours ago, you&apos;re
                        welcome everyone 📈
                        <span className="tg-inline-time">14:10</span>
                      </div>
                    </div>
                  </div>
                  <div className="tg-row">
                    <div className="tg-msg-avatar tg-av-pink">M</div>
                    <div className="tg-msg tg-msg-in tg-msg-chat">
                      <div className="tg-sender tg-sender-pink">maya</div>
                      <div className="tg-text">
                        goat call tbh, paid for my dinner 🙌
                        <span className="tg-inline-time">14:10</span>
                      </div>
                    </div>
                  </div>
                  <div className="tg-msg tg-msg-out">
                    <span>/tip @alex 25</span>
                    <span className="tg-time">
                      14:11 <CheckCheck size={12} className="tg-ticks" />
                    </span>
                  </div>
                  <div className="tg-row tg-anim-in">
                    <div className="tg-msg-avatar tg-av-bot">
                      <img src="/logo.png" alt="Social Prediction Bot" />
                    </div>
                    <div className="tg-msg tg-msg-in tg-msg-chat">
                      <div className="tg-bot-name">
                        Social Prediction Bot{' '}
                        <span className="tg-bot-tag">BOT</span>
                      </div>
                      <div className="tg-text">
                        💸 @0xElephant tipped <strong>$25 USDC</strong> to{' '}
                        <strong>@alex</strong> ·{' '}
                        <a
                          href={programUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          View on Solscan
                        </a>
                        <span className="tg-inline-time">14:11</span>
                      </div>
                    </div>
                  </div>
                  <div className="tg-row tg-anim-in-delay">
                    <div className="tg-msg-avatar tg-av-bot">
                      <img src="/logo.png" alt="Social Prediction Bot" />
                    </div>
                    <div className="tg-bot-stack">
                      <div className="tg-msg tg-msg-in">
                        <div className="tg-bot-name">
                          Social Prediction Bot{' '}
                          <span className="tg-bot-tag">BOT</span>
                        </div>
                        <div className="tg-text">
                          ⏳ <strong>RESOLUTION PROPOSED</strong> ·{' '}
                          <code>#C82A14</code>
                          <br />
                          📌 Proposed: <strong>YES</strong> · 🗳️ Votes:{' '}
                          <strong>2/3</strong> ($25 bond)
                          <br />
                          🎁 Correct voters share <strong>0.5% fee pool</strong>{' '}
                          (wrong = 50% slash)
                          <span className="tg-inline-time">14:12</span>
                        </div>
                      </div>
                      <div className="tg-kb">
                        <div className="tg-kb-row">
                          <span className="tg-kb-btn tg-kb-btn-hl">
                            🗳️ Vote YES ($25 bond)
                          </span>
                          <span className="tg-kb-btn">
                            🗳️ Vote NO ($25 bond)
                          </span>
                        </div>
                        <div className="tg-kb-row">
                          <span className="tg-kb-btn">⚠️ Dispute Outcome</span>
                          <span className="tg-kb-btn">✅ Finalize</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </>
              )}

              {/* Scene 3: Cross-Community Battle Payout */}
              {sceneIdx === 3 && (
                <>
                  <div className="tg-row">
                    <div className="tg-msg-avatar tg-av-pink">M</div>
                    <div className="tg-msg tg-msg-in tg-msg-chat">
                      <div className="tg-sender tg-sender-pink">maya</div>
                      <div className="tg-text">
                        did we just beat Degen Sharks in the PGL battle?? 👀
                        <span className="tg-inline-time">18:01</span>
                      </div>
                    </div>
                  </div>
                  <div className="tg-row">
                    <div className="tg-msg-avatar tg-av-blue">A</div>
                    <div className="tg-msg tg-msg-in tg-msg-chat">
                      <div className="tg-sender tg-sender-blue">alex</div>
                      <div className="tg-text">
                        check the bot, prize pool just settled on-chain!!
                        <span className="tg-inline-time">18:01</span>
                      </div>
                    </div>
                  </div>
                  <div className="tg-row tg-anim-in">
                    <div className="tg-msg-avatar tg-av-bot">
                      <img src="/logo.png" alt="Social Prediction Bot" />
                    </div>
                    <div className="tg-msg tg-msg-in">
                      <div className="tg-bot-name">
                        Social Prediction Bot{' '}
                        <span className="tg-bot-tag">BOT</span>
                      </div>
                      <div className="tg-text">
                        🏆 <strong>COMMUNITY BATTLE COMPLETED</strong>
                        <br />
                        <strong>Daily PGL Major Showdown</strong>
                        <br />
                        🥇 Winner: <strong>Solana Alpha Traders</strong> · 💰{' '}
                        <strong>$100 USDC</strong>
                        <br />
                        <br />
                        💸 <strong>Winner Payouts (weighted by shares):</strong>
                        <br />• <strong>@0xElephant</strong> won{' '}
                        <strong>$62.50 USDC</strong> (62.5%)
                        <br />• <strong>@alex</strong> won{' '}
                        <strong>$25.00 USDC</strong> (25.0%)
                        <br />• <strong>@maya</strong> won{' '}
                        <strong>$12.50 USDC</strong> (12.5%)
                        <br />
                        <br />
                        🔗{' '}
                        <a
                          href={programUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Payout Tx
                        </a>{' '}
                        ·{' '}
                        <a
                          href={programUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Settlement on Solscan
                        </a>
                        <span className="tg-inline-time">18:01</span>
                      </div>
                    </div>
                  </div>
                  <div className="tg-row tg-anim-in-delay">
                    <div className="tg-msg-avatar tg-av-amber">K</div>
                    <div className="tg-msg tg-msg-in tg-msg-chat">
                      <div className="tg-sender tg-sender-amber">kaito.sol</div>
                      <div className="tg-text">
                        instant USDC straight to wallet, no claiming needed 🔥
                        <span className="tg-inline-time">18:02</span>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>

            <div className="tg-composer">
              <span className="tg-composer-menu">/</span>
              <Paperclip size={15} className="tg-composer-icon" />
              <span className="tg-composer-placeholder">
                Message Solana Alpha Traders...
              </span>
              <Smile size={15} className="tg-composer-icon" />
              <Send size={15} className="tg-composer-send" />
            </div>

            <div className="tg-footer-hint">
              <Send size={11} />
              <span>
                {SCENES[sceneIdx].shortDesc} — click Quick Bet or Prev/Next
                above!
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Live Protocol Metrics */}
      <section className="landing-stats-strip" id="metrics">
        <div className="landing-stats-head">
          <span className="badge badge-yes">
            <span className="live-dot" /> LIVE PROTOCOL METRICS
          </span>
          <span className="landing-stats-sub">
            Real-time activity settled on Solana Devnet
          </span>
        </div>
        <div className="landing-stats-grid">
          <div className="landing-stat-card">
            <span className="landing-stat-label">Total Volume</span>
            <strong className="landing-stat-value mono">
              {stats
                ? `$${stats.totalVolumeUsdc.toLocaleString('en-US', {
                    maximumFractionDigits: 2,
                  })}`
                : '—'}
            </strong>
            <span className="landing-stat-meta">USDC traded on-chain</span>
          </div>
          <div className="landing-stat-card">
            <span className="landing-stat-label">On-Chain Trades</span>
            <strong className="landing-stat-value mono">
              {stats ? stats.totalTrades.toLocaleString('en-US') : '—'}
            </strong>
            <span className="landing-stat-meta">Gasless Solana fills</span>
          </div>
          <div className="landing-stat-card">
            <span className="landing-stat-label">Communities</span>
            <strong className="landing-stat-value mono">
              {stats ? stats.activeCommunities.toLocaleString('en-US') : '—'}
            </strong>
            <span className="landing-stat-meta">Telegram &amp; Discord groups</span>
          </div>
          <div className="landing-stat-card">
            <span className="landing-stat-label">Traders</span>
            <strong className="landing-stat-value mono">
              {stats ? stats.totalTraders.toLocaleString('en-US') : '—'}
            </strong>
            <span className="landing-stat-meta">Managed Solana wallets</span>
          </div>
          <div className="landing-stat-card">
            <span className="landing-stat-label">Markets & Battles</span>
            <strong className="landing-stat-value mono">
              {stats ? stats.totalMarkets.toLocaleString('en-US') : '—'}
            </strong>
            <span className="landing-stat-meta">
              {stats
                ? `${stats.totalBattles.toLocaleString('en-US')} cross-community battle${stats.totalBattles === 1 ? '' : 's'}`
                : 'Curated & community'}
            </span>
          </div>
        </div>
      </section>

      {/* How It Works */}
      <section className="landing-section" id="how-it-works">
        <div className="landing-section-head">
          <div className="section-label" style={{ padding: 0 }}>
            End-to-End Flow
          </div>
          <h2>From chat group to on-chain prediction arena in 60 seconds</h2>
        </div>

        <div className="landing-steps-grid">
          <div className="card">
            <div className="step-num">01</div>
            <div className="question">Activate Telegram or Discord</div>
            <p className="landing-card-p">
              Sign in with Telegram or Discord, invite the bot in 1 click, and
              run <code>/activate &lt;CODE&gt;</code> in your group or server.
            </p>
          </div>
          <div className="card">
            <div className="step-num">02</div>
            <div className="question">Curate Live or Custom Markets</div>
            <p className="landing-card-p">
              Pin live H2H esports, sports, and crypto markets or launch
              custom community markets with images and vote quorums.
            </p>
          </div>
          <div className="card">
            <div className="step-num">03</div>
            <div className="question">Gasless 1-Tap Betting &amp; Tipping</div>
            <p className="landing-card-p">
              Members browse paginated <code>/markets</code> without disrupting
              each other, bet in 1 tap, and tip friends with{' '}
              <code>/tip @user</code> — all on Solana.
            </p>
          </div>
          <div className="card">
            <div className="step-num">04</div>
            <div className="question">Bonded Voting, Disputes &amp; Battles</div>
            <p className="landing-card-p">
              Members stake a <strong>$25 USDC bond</strong> to verify results
              and share the <strong>0.5% fee pool</strong> (wrong votes slashed
              50%). Any trader can still dispute to the{' '}
              <strong>Protocol Arbiter Council</strong>.
            </p>
          </div>
        </div>
      </section>

      {/* Atomic Fee Split & Economics */}
      <section className="landing-section" id="economics">
        <div className="landing-section-head">
          <div className="section-label" style={{ padding: 0 }}>
            Aligned Incentives
          </div>
          <h2>Atomic on-chain 98% / 0.5% / 0.5% / 1% fee split</h2>
        </div>

        <div className="landing-econ-grid">
          <div className="card">
            <div className="badge-row">
              <span className="badge badge-yes">
                <Coins size={11} /> 98% TO MARKET VAULT
              </span>
            </div>
            <div className="question">Market Liquidity &amp; Payouts</div>
            <p className="landing-card-p">
              98% of every trade enters the market&apos;s on-chain SPL USDC
              Vault PDA to back winning shares and instant claims.
            </p>
          </div>
          <div className="card">
            <div className="badge-row">
              <span className="badge badge-info">
                <Users size={11} /> 0.5% OWNER + 0.5% VOTERS
              </span>
            </div>
            <div className="question">Community &amp; Bonded Voters</div>
            <p className="landing-card-p">
              Community owners earn <strong>0.5% SPL USDC</strong> automatically,
              while members who stake a <strong>$25 USDC bond</strong> to verify
              results share the other <strong>0.5% fee pool</strong> (wrong
              voters are slashed 50% to Protocol Treasury).
            </p>
          </div>
          <div className="card">
            <div className="badge-row">
              <span className="badge badge-warn">
                <Zap size={11} /> 1% TO PROTOCOL TREASURY
              </span>
            </div>
            <div className="question">Gasless UX Sustainability</div>
            <p className="landing-card-p">
              1% funds the platform authority wallet that sponsors SOL gas and
              PDA rent so users never need SOL to bet, tip, or claim.
            </p>
          </div>
        </div>
      </section>

      {/* Live On-Chain Verification Strip */}
      <section className="landing-section" id="onchain">
        <div className="card landing-onchain-card">
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 16,
            }}
          >
            <div>
              <div className="badge-row" style={{ marginBottom: 8 }}>
                <span className="badge badge-yes">
                  <Shield size={11} /> VERIFIED ON SOLANA DEVNET
                </span>
                <span className="badge">
                  <Gavel size={11} /> ANTI-SELF-RULING ARBITER
                </span>
                <span className="badge">
                  <Swords size={11} /> ON-CHAIN BATTLE ESCROWS
                </span>
              </div>
              <h3 style={{ margin: '0 0 6px', fontSize: 18 }}>
                Every action settles on Solana — verify it live on Solscan
              </h3>
              <p className="landing-card-p" style={{ margin: 0 }}>
                Deployed on Devnet so hackathon judges can claim free Test USDC
                via <code>/faucet</code> and inspect every PDA and SPL transfer.
                Mainnet-ready by swapping RPC + Circle USDC mint.
              </p>
            </div>
            <span className="badge badge-yes" style={{ alignSelf: 'flex-start' }}>
              <span className="live-dot" /> SOLANA DEVNET · LIVE
            </span>
          </div>

          <div className="landing-onchain-links">
            <a
              href={programUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="onchain-pill"
            >
              <span>Anchor Program</span>
              <code className="mono">
                {PROGRAM_ID.slice(0, 6)}…{PROGRAM_ID.slice(-6)}
              </code>
              <ExternalLink size={12} />
            </a>
            <a
              href={mintUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="onchain-pill"
            >
              <span>Devnet Test-USDC Mint</span>
              <code className="mono">
                {USDC_MINT.slice(0, 6)}…{USDC_MINT.slice(-6)}
              </code>
              <ExternalLink size={12} />
            </a>
          </div>
        </div>
      </section>

      {/* Frequently Asked Questions */}
      <section className="landing-section" id="faq">
        <div className="landing-section-head">
          <div className="landing-eyebrow">FAQ</div>
          <h2>Frequently Asked Questions</h2>
          <p>
            Everything you need to know about gasless wallets, community fee
            sharing, dispute governance, and Solana Devnet verification.
          </p>
        </div>

        <div className="landing-faq-list">
          {FAQ_ITEMS.map((item, idx) => {
            const isOpen = openFaq === idx;
            return (
              <div
                key={item.q}
                className={`faq-item ${isOpen ? 'open' : ''}`}
              >
                <button
                  type="button"
                  className="faq-trigger"
                  aria-expanded={isOpen}
                  onClick={() => setOpenFaq(isOpen ? null : idx)}
                >
                  <span>{item.q}</span>
                  <ChevronDown
                    size={16}
                    className={`faq-chevron ${isOpen ? 'rotated' : ''}`}
                  />
                </button>
                {isOpen && <div className="faq-answer">{item.a}</div>}
              </div>
            );
          })}
        </div>
      </section>

      <footer className="landing-footer">
        <div className="landing-footer-inner">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <img
              src="/logo.png"
              alt="Social Prediction Protocol"
              style={{ width: 18, height: 18, borderRadius: 4, display: 'block' }}
            />{' '}
            Social Prediction Protocol · Built on Solana
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 12 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <CheckCircle2 size={12} color="var(--yes)" /> Gasless UX
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Award size={12} color="var(--warn)" /> Cross-Community Battles
            </span>
          </span>
        </div>
      </footer>
    </div>
  );
}
