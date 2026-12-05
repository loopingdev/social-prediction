import type {
  ActorContext,
  BattleView,
  CommunityRevenueView,
  CommunityStatus,
  CommunityView,
  DashboardOwnerView,
  LeaderboardEntry,
  MarketCategory,
  MarketProposalView,
  MarketSummary,
  PlatformRevenueView,
} from '@social-prediction/core';
import {
  AlertCircle,
  Ban,
  Bookmark,
  CheckCircle2,
  Compass,
  Copy,
  ExternalLink,
  Gavel,
  Layers,
  LogOut,
  Megaphone,
  Menu,
  PauseCircle,
  Pin,
  Plus,
  Power,
  RefreshCw,
  Search,
  Send,
  Settings,
  Shield,
  ShieldCheck,
  Swords,
  ThumbsUp,
  Trash2,
  Trophy,
  Users,
  Vote,
  Award,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  type OnchainStatus,
  dashboardApi,
  getStoredToken,
  setStoredToken,
} from './api.ts';
import { LandingPage } from './LandingPage.tsx';

type Tab =
  | 'groups'
  | 'curate'
  | 'feed'
  | 'disputes'
  | 'battles'
  | 'rankings'
  | 'settings'
  | 'admin'
  | 'admin-communities'
  | 'admin-disputes';

const CATEGORIES: Array<{ label: string; value?: MarketCategory }> = [
  { label: 'Trending', value: undefined },
  { label: 'Crypto', value: 'crypto' },
  { label: 'Sports', value: 'sports' },
  { label: 'Politics', value: 'politics' },
  { label: 'Economics', value: 'economics' },
  { label: 'Tech', value: 'tech' },
];

function formatResolutionDate(iso?: string | null): string {
  if (!iso) return 'TBA';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'TBA';
  return (
    d.toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: 'UTC',
    }) + ' UTC'
  );
}

export function App() {
  const [owner, setOwner] = useState<DashboardOwnerView | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [tgLogin, setTgLogin] = useState<{
    code: string;
    botUsername: string;
    deepLinkUrl: string;
  } | null>(null);

  const [tab, setTab] = useState<Tab>('groups');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const selectTab = (next: Tab) => {
    setTab(next);
    setMobileNavOpen(false);
  };
  const [communities, setCommunities] = useState<CommunityView[]>([]);
  const [selectedCommunityId, setSelectedCommunityId] = useState<string>('');
  const [activationPlatform, setActivationPlatform] = useState<
    'telegram' | 'discord'
  >('telegram');
  const [activationCode, setActivationCode] = useState<string | null>(null);
  const [toast, setToast] = useState<{
    msg: string;
    isError?: boolean;
    explorerUrl?: string | null;
  } | null>(null);
  const [onchainStatus, setOnchainStatus] = useState<OnchainStatus | null>(null);

  const [category, setCategory] = useState<MarketCategory | undefined>('crypto');
  const [searchQuery, setSearchQuery] = useState('');
  const [jupiterMarkets, setJupiterMarkets] = useState<MarketSummary[]>([]);
  const [loading, setLoading] = useState(false);

  const [feedMarkets, setFeedMarkets] = useState<MarketSummary[]>([]);
  const [proposals, setProposals] = useState<MarketProposalView[]>([]);
  const [newQuestion, setNewQuestion] = useState('');
  const [newResolutionDate, setNewResolutionDate] = useState('');
  const [newImageUrl, setNewImageUrl] = useState('');

  const [battles, setBattles] = useState<BattleView[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);

  // Platform Admin state
  const [allCommunities, setAllCommunities] = useState<CommunityView[]>([]);
  const [adminDisputes, setAdminDisputes] = useState<MarketSummary[]>([]);
  const [communityRevenue, setCommunityRevenue] =
    useState<CommunityRevenueView | null>(null);
  const [platformRevenue, setPlatformRevenue] =
    useState<PlatformRevenueView | null>(null);
  const [adminCommFilter, setAdminCommFilter] = useState<'all' | 'telegram' | 'discord'>('all');
  const [adminCommSearch, setAdminCommSearch] = useState('');
  const [moderationModal, setModerationModal] = useState<{
    community: CommunityView;
    status: 'suspended' | 'banned';
    reason: string;
  } | null>(null);
  const [deleteCommunityModal, setDeleteCommunityModal] =
    useState<CommunityView | null>(null);
  const [deleteProposalModal, setDeleteProposalModal] = useState<{
    proposal: MarketProposalView;
    reason: string;
  } | null>(null);
  const [battleTitle, setBattleTitle] = useState('');
  const [battleDesc, setBattleDesc] = useState('');
  const [battlePrize, setBattlePrize] = useState('500');
  const [battleDays, setBattleDays] = useState('7');
  const [battleCommunityIds, setBattleCommunityIds] = useState<string[]>([]);
  const [selectedBattleMarkets, setSelectedBattleMarkets] = useState<
    MarketSummary[]
  >([]);
  const [customBattleMarkets, setCustomBattleMarkets] = useState<
    Array<{ question: string; imageUrl?: string }>
  >([]);
  const [newBattleCustomQ, setNewBattleCustomQ] = useState('');
  const [newBattleCustomImg, setNewBattleCustomImg] = useState('');
  const [battleMarketSearch, setBattleMarketSearch] = useState('');
  const [battleMarketCategory, setBattleMarketCategory] = useState<
    MarketCategory | 'all'
  >('all');
  const [battleMarketResults, setBattleMarketResults] = useState<
    MarketSummary[]
  >([]);
  const [battleMarketLoading, setBattleMarketLoading] = useState(false);
  const [addCommByBattle, setAddCommByBattle] = useState<Record<string, string>>(
    {},
  );
  const [winnerByBattle, setWinnerByBattle] = useState<Record<string, string>>(
    {},
  );

  // Per-community settings form state
  const [cfgMinVotes, setCfgMinVotes] = useState('10');
  const [cfgChallengeHours, setCfgChallengeHours] = useState('6');
  const [cfgDisputeBond, setCfgDisputeBond] = useState('25');
  const [cfgResolutionVotes, setCfgResolutionVotes] = useState('3');
  const [cfgVoterBond, setCfgVoterBond] = useState('25');
  const [cfgTreasuryPubkey, setCfgTreasuryPubkey] = useState('');

  const showToast = useCallback(
    (msg: string, isError = false, explorerUrl?: string | null) => {
      setToast({ msg, isError, explorerUrl });
      setTimeout(() => setToast(null), 5000);
    },
    [],
  );

  const refreshSession = useCallback(async () => {
    if (!getStoredToken()) {
      setAuthChecked(true);
      return;
    }
    try {
      const data = await dashboardApi.me();
      setOwner(data.owner);
      if (data.owner.email.endsWith('@discord.local')) {
        setActivationPlatform('discord');
      }
      setCommunities(data.communities);
      if (data.communities.length > 0) {
        setSelectedCommunityId((prev) => prev || data.communities[0].id);
        setTab((prev) => (prev === 'groups' ? 'curate' : prev));
      }
    } catch {
      setStoredToken(null);
      setOwner(null);
    } finally {
      setAuthChecked(true);
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const discordToken = params.get('discord_token');
    const authError = params.get('auth_error');
    if (discordToken) {
      setStoredToken(discordToken);
      window.history.replaceState({}, '', window.location.pathname);
      showToast('Signed in with Discord!');
    } else if (authError) {
      window.history.replaceState({}, '', window.location.pathname);
      showToast(authError, true);
    }
    refreshSession();
    dashboardApi
      .getOnchainStatus()
      .then(setOnchainStatus)
      .catch(() => {});
  }, [refreshSession, showToast]);

  useEffect(() => {
    if (!tgLogin || owner) return;
    const interval = setInterval(async () => {
      try {
        const res = await dashboardApi.checkTelegramLogin(tgLogin.code);
        if (res.status === 'confirmed') {
          clearInterval(interval);
          setStoredToken(res.token);
          setOwner(res.owner);
          setTgLogin(null);
          const list = await dashboardApi.listOwnerCommunities();
          setCommunities(list);
          if (list.length > 0) {
            setSelectedCommunityId(list[0].id);
            setTab('curate');
          } else {
            setTab('groups');
          }
          showToast(`Signed in with Telegram as ${res.owner.displayName}`);
        } else if (res.status === 'expired') {
          clearInterval(interval);
          setTgLogin(null);
          showToast('Telegram login expired. Please try again.', true);
        }
      } catch {
        // ignore transient poll errors
      }
    }, 2000);
    return () => clearInterval(interval);
  }, [tgLogin, owner, showToast]);

  const handleStartTelegramLogin = async () => {
    try {
      const res = await dashboardApi.startTelegramLogin();
      setTgLogin({
        code: res.code,
        botUsername: res.botUsername,
        deepLinkUrl: res.deepLinkUrl,
      });
      window.open(res.deepLinkUrl, '_blank', 'noopener,noreferrer');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Failed to start Telegram login',
        true,
      );
    }
  };

  const selectedCommunity = useMemo(
    () => communities.find((c) => c.id === selectedCommunityId) || communities[0],
    [communities, selectedCommunityId],
  );

  useEffect(() => {
    if (!selectedCommunity) return;
    setCfgMinVotes(String(selectedCommunity.proposalMinVotes ?? 10));
    setCfgChallengeHours(String(selectedCommunity.challengeWindowHours ?? 6));
    setCfgDisputeBond(String(selectedCommunity.disputeBondUsdc ?? 25));
    setCfgResolutionVotes(String(selectedCommunity.resolutionMinVotes ?? 3));
    setCfgVoterBond(String(selectedCommunity.voterBondUsdc ?? 25));
    setCfgTreasuryPubkey(selectedCommunity.treasuryPubkey ?? '');
  }, [selectedCommunity]);

  const selectedCommId = selectedCommunity?.id ?? null;
  const selectedCommPlatform = selectedCommunity?.platform ?? null;
  const selectedCommPlatformId = selectedCommunity?.platformCommunityId ?? null;
  const selectedCommName = selectedCommunity?.name ?? null;
  const ownerId = owner?.id ?? null;
  const ownerEmail = owner?.email ?? '';
  const ownerDisplayName = owner?.displayName ?? '';

  const adminActor: ActorContext | null = useMemo(() => {
    if (
      !ownerId ||
      !selectedCommId ||
      !selectedCommPlatform ||
      !selectedCommPlatformId ||
      !selectedCommName
    ) {
      return null;
    }
    return {
      platform: selectedCommPlatform,
      platformUserId: `owner:${ownerId}`,
      handle: ownerEmail.split('@')[0],
      displayName: ownerDisplayName,
      platformCommunityId: selectedCommPlatformId,
      communityName: selectedCommName,
      isCommunityAdmin: true,
    };
  }, [
    ownerId,
    ownerEmail,
    ownerDisplayName,
    selectedCommId,
    selectedCommPlatform,
    selectedCommPlatformId,
    selectedCommName,
  ]);

  const loadTabData = useCallback(async () => {
    if (!owner) return;
    if (tab === 'groups') {
      try {
        const list = await dashboardApi.listOwnerCommunities();
        setCommunities(list);
        if (list.length > 0 && !selectedCommunityId) {
          setSelectedCommunityId(list[0].id);
        }
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : 'Failed to load communities',
          true,
        );
      }
      return;
    }

    if (
      tab === 'admin' ||
      tab === 'admin-communities' ||
      tab === 'admin-disputes'
    ) {
      setLoading(true);
      try {
        const [allComms, bList, disputeList, platRev, mktList] =
          await Promise.all([
            dashboardApi.listAllCommunities(),
            dashboardApi.listBattles(),
            dashboardApi.adminListDisputes().catch(() => []),
            dashboardApi.adminGetPlatformRevenue().catch(() => null),
            tab === 'admin'
              ? dashboardApi.adminSearchMarkets({ limit: 12 }).catch(() => [])
              : Promise.resolve([]),
          ]);
        setAllCommunities(allComms);
        setBattles(bList);
        setAdminDisputes(disputeList);
        if (platRev) setPlatformRevenue(platRev);
        if (tab === 'admin' && mktList.length > 0) {
          setBattleMarketResults(mktList);
        }
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : 'Failed to load admin data',
          true,
        );
      } finally {
        setLoading(false);
      }
      return;
    }

    if (!adminActor) return;
    setLoading(true);
    try {
      if (tab === 'curate') {
        const list = await dashboardApi.listMarkets(adminActor, {
          category: searchQuery.trim() ? undefined : category,
          filter: 'trending',
          query: searchQuery.trim() || undefined,
          limit: 12,
        });
        setJupiterMarkets(list);
      } else if (tab === 'feed' || tab === 'disputes') {
        const [feed, props] = await Promise.all([
          dashboardApi.listMarkets(adminActor, { filter: 'curated', limit: 20 }),
          dashboardApi.listProposals(adminActor),
        ]);
        setFeedMarkets(feed);
        setProposals(props);
      } else if (tab === 'settings' && selectedCommunity) {
        const rev = await dashboardApi
          .getCommunityRevenue(selectedCommunity.id)
          .catch(() => null);
        setCommunityRevenue(rev);
      } else if (tab === 'battles') {
        const [bList, rev] = await Promise.all([
          dashboardApi.listBattles(),
          selectedCommunity
            ? dashboardApi
                .getCommunityRevenue(selectedCommunity.id)
                .catch(() => null)
            : Promise.resolve(null),
        ]);
        setBattles(bList);
        if (rev) setCommunityRevenue(rev);
      } else if (tab === 'rankings') {
        const lb = await dashboardApi.getLeaderboard(adminActor, 'community');
        setLeaderboard(lb.entries);
      }
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Failed to load data',
        true,
      );
    } finally {
      setLoading(false);
    }
  }, [
    owner,
    tab,
    adminActor,
    category,
    searchQuery,
    selectedCommunityId,
    showToast,
  ]);

  useEffect(() => {
    loadTabData();
  }, [loadTabData]);

  const handleLogout = () => {
    setStoredToken(null);
    setOwner(null);
    setCommunities([]);
    setSelectedCommunityId('');
    setActivationCode(null);
  };

  const handleGenerateCode = async () => {
    try {
      const res = await dashboardApi.createActivationCode(activationPlatform);
      setActivationCode(res.code);
      showToast(
        `${activationPlatform === 'discord' ? 'Discord' : 'Telegram'} activation code ${res.code} generated (valid 30 min)`,
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Failed to generate code',
        true,
      );
    }
  };

  const handleToggleActive = async (c: CommunityView) => {
    try {
      const updated = await dashboardApi.toggleCommunityActive(
        c.id,
        !(c.isActive ?? true),
      );
      setCommunities((prev) =>
        prev.map((item) => (item.id === c.id ? updated : item)),
      );
      showToast(
        `${updated.name} is now ${updated.isActive ? 'Active' : 'Paused'}`,
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Update failed', true);
    }
  };

  const handleDeleteCommunity = async (c: CommunityView) => {
    try {
      await dashboardApi.deleteCommunity(c.id);
      const remaining = communities.filter((item) => item.id !== c.id);
      setCommunities(remaining);
      if (selectedCommunityId === c.id) {
        setSelectedCommunityId(remaining[0]?.id ?? '');
        if (remaining.length === 0) {
          setTab('groups');
        }
      }
      setDeleteCommunityModal(null);
      showToast(`Deleted community "${c.name}"`);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Failed to delete community',
        true,
      );
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCommunity) return;
    try {
      const updated = await dashboardApi.updateCommunitySettings(
        selectedCommunity.id,
        {
          proposalMinVotes: Math.max(1, Math.round(Number(cfgMinVotes) || 10)),
          challengeWindowHours: Math.max(0, Number(cfgChallengeHours) || 0),
          disputeBondUsdc: Math.max(0, Number(cfgDisputeBond) || 0),
          resolutionMinVotes: Math.max(
            0,
            Math.round(Number(cfgResolutionVotes) || 0),
          ),
          voterBondUsdc: Math.max(0, Number(cfgVoterBond) || 0),
          treasuryPubkey: cfgTreasuryPubkey.trim() || null,
        },
      );
      setCommunities((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item)),
      );
      showToast(`Saved governance settings for ${updated.name}`);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Failed to save settings',
        true,
      );
    }
  };

  const handleCurate = async (market: MarketSummary) => {
    if (!adminActor) return;
    try {
      await dashboardApi.curateMarket(adminActor, market.id);
      showToast(`Added #${market.shortId} to ${adminActor.communityName}`);
      setJupiterMarkets((prev) =>
        prev.map((m) => (m.id === market.id ? { ...m, curated: true } : m)),
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to curate', true);
    }
  };

  const handleUncurate = async (market: MarketSummary) => {
    if (!adminActor) return;
    try {
      await dashboardApi.uncurateMarket(adminActor, market.id);
      showToast(`Removed #${market.shortId} from ${adminActor.communityName}`);
      setJupiterMarkets((prev) =>
        prev.map((m) => (m.id === market.id ? { ...m, curated: false } : m)),
      );
      setFeedMarkets((prev) => prev.filter((m) => m.id !== market.id));
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to remove', true);
    }
  };

  const handleBroadcastResult = async (market: MarketSummary) => {
    try {
      const res = await dashboardApi.broadcastMarketResult(market.id);
      showToast(
        `Broadcasted result to ${res.sent} of ${res.targetCount} connected group(s)`,
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Broadcast failed', true);
    }
  };

  const handlePropose = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminActor) return;
    if (newQuestion.trim().length < 10) {
      showToast('Question must be at least 10 characters', true);
      return;
    }
    try {
      let closesInHours: number | undefined;
      if (newResolutionDate) {
        const diffMs = new Date(newResolutionDate).getTime() - Date.now();
        if (diffMs <= 60 * 60 * 1000) {
          showToast(
            'Resolution date must be at least 1 hour in the future',
            true,
          );
          return;
        }
        closesInHours = Math.min(720, Math.max(1, Math.round(diffMs / 3_600_000)));
      }
      const res = await dashboardApi.proposeMarket(
        adminActor,
        newQuestion.trim(),
        closesInHours,
        newImageUrl.trim() || undefined,
      );
      setNewQuestion('');
      setNewResolutionDate('');
      setNewImageUrl('');
      if (res.graduated) {
        showToast(
          'Proposal graduated into an on-chain community market',
          false,
          res.market?.explorerUrl,
        );
      } else {
        showToast(
          `Proposal #${res.proposal.shortId} created (${res.proposal.approvalCount}/${res.proposal.requiredVotes} approvals)`,
        );
      }
      await loadTabData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to propose', true);
    }
  };

  const handleApproveProposal = async (shortId: string) => {
    if (!adminActor) return;
    try {
      const res = await dashboardApi.approveProposal(adminActor, shortId);
      if (res.graduated) {
        showToast(
          'Quorum reached. Market is now live on Solana.',
          false,
          res.market?.explorerUrl,
        );
      } else {
        showToast(
          `Approval recorded (${res.proposal.approvalCount}/${res.proposal.requiredVotes})`,
        );
      }
      await loadTabData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Approval failed', true);
    }
  };

  const handleDeleteProposal = async () => {
    if (!adminActor || !deleteProposalModal) return;
    const reason = deleteProposalModal.reason.trim();
    if (reason.length < 3) {
      showToast('Please enter a reason (min 3 characters)', true);
      return;
    }
    try {
      const res = await dashboardApi.deleteProposal(
        adminActor,
        deleteProposalModal.proposal.shortId,
        reason,
      );
      setProposals((prev) =>
        prev.filter((item) => item.id !== deleteProposalModal.proposal.id),
      );
      setDeleteProposalModal(null);
      showToast(
        res.broadcastSent > 0
          ? `Deleted proposal #${res.proposalShortId} and broadcast reason to group`
          : `Deleted proposal #${res.proposalShortId}`,
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Failed to delete proposal',
        true,
      );
    }
  };

  const handleResolve = async (shortId: string, outcome: 'yes' | 'no') => {
    if (!adminActor) return;
    try {
      const updated = await dashboardApi.resolveMarket(
        adminActor,
        shortId,
        outcome,
      );
      showToast(
        `Proposed ${outcome.toUpperCase()} for #${shortId}`,
        false,
        updated.explorerUrl,
      );
      await loadTabData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Resolution failed', true);
    }
  };

  const handleFinalize = async (shortId: string) => {
    if (!adminActor) return;
    try {
      const updated = await dashboardApi.finalizeMarket(adminActor, shortId);
      await dashboardApi.broadcastMarketResult(shortId).catch(() => null);
      showToast(
        `Finalized #${shortId} on-chain and notified group`,
        false,
        updated.explorerUrl,
      );
      await loadTabData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Finalization failed', true);
    }
  };

  const handleRule = async (
    shortId: string,
    ruling: 'yes' | 'no' | 'cancel',
  ) => {
    if (!adminActor) return;
    try {
      const updated = await dashboardApi.ruleDispute(
        adminActor,
        shortId,
        ruling,
      );
      await dashboardApi.broadcastMarketResult(shortId).catch(() => null);
      showToast(
        `Ruling applied (${ruling.toUpperCase()}) on #${shortId}`,
        false,
        updated.explorerUrl,
      );
      await loadTabData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Ruling failed', true);
    }
  };

  const handleAdminRuleDispute = async (
    shortId: string,
    ruling: 'yes' | 'no' | 'cancel',
  ) => {
    try {
      const updated = await dashboardApi.adminRuleDispute(shortId, ruling);
      showToast(
        `Arbiter ruling recorded (${ruling.toUpperCase()}) & group notified`,
        false,
        updated.explorerUrl,
      );
      await loadTabData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Ruling failed', true);
    }
  };

  const handleJoinBattle = async (battleId: string) => {
    if (!adminActor) return;
    try {
      await dashboardApi.joinBattle(adminActor, battleId);
      showToast(`${adminActor.communityName} joined the battle`);
      await loadTabData();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to join battle', true);
    }
  };

  const runBattleMarketSearch = async (
    queryOverride?: string,
    categoryOverride?: MarketCategory | 'all',
  ) => {
    const q = (queryOverride ?? battleMarketSearch).trim();
    const cat = categoryOverride ?? battleMarketCategory;
    setBattleMarketLoading(true);
    try {
      const list = await dashboardApi.adminSearchMarkets({
        query: q || undefined,
        category: !q && cat !== 'all' ? cat : undefined,
        limit: 12,
      });
      setBattleMarketResults(list);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Failed to search markets',
        true,
      );
    } finally {
      setBattleMarketLoading(false);
    }
  };

  const toggleBattleMarket = (market: MarketSummary) => {
    setSelectedBattleMarkets((prev) =>
      prev.some((m) => m.id === market.id)
        ? prev.filter((m) => m.id !== market.id)
        : [...prev, market],
    );
  };

  const addCustomBattleMarket = () => {
    const q = newBattleCustomQ.trim();
    if (q.length < 10) {
      showToast('Custom market question must be at least 10 characters', true);
      return;
    }
    const img = newBattleCustomImg.trim() || undefined;
    if (img && !img.startsWith('http://') && !img.startsWith('https://')) {
      showToast('Image URL must start with http:// or https://', true);
      return;
    }
    setCustomBattleMarkets((prev) => [...prev, { question: q, imageUrl: img }]);
    setNewBattleCustomQ('');
    setNewBattleCustomImg('');
  };

  const handleAdminCreateBattle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (battleTitle.trim().length < 4) {
      showToast('Battle title must be at least 4 characters', true);
      return;
    }
    if (
      selectedBattleMarkets.length === 0 &&
      customBattleMarkets.length === 0
    ) {
      showToast(
        'Please select at least 1 prediction market or create 1 custom battle market',
        true,
      );
      return;
    }
    try {
      const created = await dashboardApi.adminCreateBattle({
        title: battleTitle.trim(),
        description: battleDesc.trim() || undefined,
        durationDays: Number(battleDays) || 7,
        prizePoolUsdc: Number(battlePrize) || 0,
        communityIds: battleCommunityIds,
        ...(selectedBattleMarkets.length > 0
          ? { jupiterMarketIds: selectedBattleMarkets.map((m) => m.id) }
          : {}),
        ...(customBattleMarkets.length > 0
          ? { customMarkets: customBattleMarkets }
          : {}),
      });
      setBattleTitle('');
      setBattleDesc('');
      setBattleCommunityIds([]);
      setSelectedBattleMarkets([]);
      setCustomBattleMarkets([]);
      showToast(
        created.broadcastSent
          ? `Battle "${created.title}" created & announced to ${created.broadcastSent} community(ies)`
          : `Battle "${created.title}" created`,
        false,
        created.explorerUrl,
      );
      await loadTabData();
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Failed to create battle',
        true,
      );
    }
  };

  const handleAdminAddCommunity = async (battleId: string) => {
    const cid = addCommByBattle[battleId];
    if (!cid) return;
    try {
      await dashboardApi.adminAddCommunityToBattle(battleId, cid);
      showToast('Community added to battle');
      await loadTabData();
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Failed to add community',
        true,
      );
    }
  };

  const handleAdminSettleBattle = async (battleId: string) => {
    try {
      const res = await dashboardApi.adminSettleBattle(
        battleId,
        winnerByBattle[battleId] || undefined,
      );
      showToast(
        `Battle settled. Awarded $${res.battle.prizePoolUsdc} across ${res.rewardedTraders} trader(s) ($${res.perTraderUsdc} each), notified ${res.broadcastSent} group(s).`,
        false,
        res.battle.explorerUrl,
      );
      await loadTabData();
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Failed to settle battle',
        true,
      );
    }
  };

  const executeModeration = async (
    c: CommunityView,
    status: CommunityStatus,
    reason?: string,
  ) => {
    try {
      const updated = await dashboardApi.adminModerateCommunity(
        c.id,
        status,
        reason?.trim() || undefined,
      );
      setAllCommunities((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item)),
      );
      setModerationModal(null);
      showToast(`${updated.name} status updated to ${status.toUpperCase()}`);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Moderation action failed',
        true,
      );
    }
  };

  const handleAdminModerateCommunity = (
    c: CommunityView,
    status: CommunityStatus,
  ) => {
    if (status === 'suspended' || status === 'banned') {
      setModerationModal({ community: c, status, reason: '' });
      return;
    }
    void executeModeration(c, status);
  };

  if (!authChecked) {
    return (
      <div className="auth-shell">
        <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>
          Loading app...
        </div>
      </div>
    );
  }

  if (!owner) {
    return (
      <>
        <LandingPage
          onOpenAuth={() => setShowAuthModal(true)}
          onchainStatus={onchainStatus}
        />

        {showAuthModal && (
          <div
            className="modal-backdrop"
            onClick={() => setShowAuthModal(false)}
          >
            <div
              className="auth-card"
              style={{ position: 'relative' }}
              onClick={(e) => e.stopPropagation()}
            >
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <div className="brand" style={{ padding: 0 }}>
                  <div className="brand-mark">
                    <img src="/logo.png" alt="Social Prediction Protocol" />
                  </div>
                  <div>
                    <div className="brand-title">Social Prediction</div>
                    <div className="brand-sub">Community App</div>
                  </div>
                </div>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setShowAuthModal(false)}
                  aria-label="Close"
                >
                  <X size={16} />
                </button>
              </div>

              <button
                type="button"
                className="btn btn-primary"
                style={{ width: '100%', padding: '10px 12px' }}
                onClick={handleStartTelegramLogin}
              >
                <Send size={14} /> Continue with Telegram
              </button>

              <button
                type="button"
                className="btn btn-discord"
                style={{ width: '100%', padding: '10px 12px' }}
                onClick={() => {
                  window.location.href = '/api/v1/auth/discord/start';
                }}
              >
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994.021-.041.001-.09-.041-.106a13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" />
                </svg>
                Continue with Discord
              </button>

              {tgLogin && (
                <div className="notice-box">
                  <div style={{ color: 'var(--text)', fontWeight: 600 }}>
                    Waiting for Telegram confirmation
                  </div>
                  <div>
                    Open{' '}
                    <a
                      href={tgLogin.deepLinkUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      @{tgLogin.botUsername}
                    </a>{' '}
                    and press Start, or send:
                  </div>
                  <code className="code-box">/start login_{tgLogin.code}</code>
                </div>
              )}

              <div
                style={{
                  fontSize: 12,
                  color: 'var(--text-muted)',
                  textAlign: 'center',
                }}
              >
                Sign in with Telegram or Discord to activate communities, curate
                prediction markets, and manage Cross-Community Battles.
              </div>
            </div>
          </div>
        )}

        {toast && (
          <div className={`toast ${toast.isError ? 'error' : ''}`}>
            {toast.isError ? (
              <AlertCircle size={15} />
            ) : (
              <CheckCircle2 size={15} />
            )}
            <span>{toast.msg}</span>
          </div>
        )}
      </>
    );
  }

  const communityMarkets = feedMarkets.filter((m) => m.source === 'community');

  return (
    <div className="layout">
      {mobileNavOpen && (
        <div
          className="sidebar-backdrop"
          onClick={() => setMobileNavOpen(false)}
          aria-hidden="true"
        />
      )}
      <aside className={`sidebar ${mobileNavOpen ? 'open' : ''}`}>
        <div className="sidebar-brand-row">
          <div className="brand">
            <div className="brand-mark">
              <img src="/logo.png" alt="Social Prediction Protocol" />
            </div>
            <div>
              <div className="brand-title">Social Prediction</div>
              <div className="brand-sub">Community App</div>
            </div>
          </div>
          <button
            type="button"
            className="icon-btn mobile-close-btn"
            onClick={() => setMobileNavOpen(false)}
            aria-label="Close menu"
          >
            <X size={18} />
          </button>
        </div>

        <div>
          <div className="section-label">Workspace</div>
          <nav className="nav">
            <button
              className={`nav-btn ${tab === 'groups' ? 'active' : ''}`}
              onClick={() => selectTab('groups')}
            >
              <Users size={15} /> Communities
            </button>
            <button
              className={`nav-btn ${tab === 'curate' ? 'active' : ''}`}
              onClick={() => selectTab('curate')}
              disabled={!selectedCommunity}
            >
              <Compass size={15} /> Curate Prediction Markets
            </button>
            <button
              className={`nav-btn ${tab === 'feed' ? 'active' : ''}`}
              onClick={() => selectTab('feed')}
              disabled={!selectedCommunity}
            >
              <Layers size={15} /> Feed & Proposals
            </button>
            <button
              className={`nav-btn ${tab === 'disputes' ? 'active' : ''}`}
              onClick={() => selectTab('disputes')}
              disabled={!selectedCommunity}
            >
              <Gavel size={15} /> Resolution & Disputes
            </button>
            <button
              className={`nav-btn ${tab === 'battles' ? 'active' : ''}`}
              onClick={() => selectTab('battles')}
              disabled={!selectedCommunity}
            >
              <Swords size={15} /> Battles
            </button>
            <button
              className={`nav-btn ${tab === 'rankings' ? 'active' : ''}`}
              onClick={() => selectTab('rankings')}
              disabled={!selectedCommunity}
            >
              <Trophy size={15} /> Rankings
            </button>
            <button
              className={`nav-btn ${tab === 'settings' ? 'active' : ''}`}
              onClick={() => selectTab('settings')}
              disabled={!selectedCommunity}
            >
              <Settings size={15} /> Settings
            </button>
          </nav>
        </div>

        {owner.isPlatformAdmin && (
          <div>
            <div className="section-label">Platform Admin</div>
            <nav className="nav">
              <button
                className={`nav-btn ${tab === 'admin-communities' ? 'active' : ''}`}
                onClick={() => selectTab('admin-communities')}
              >
                <Users size={15} /> All Communities
              </button>
              <button
                className={`nav-btn ${tab === 'admin' ? 'active' : ''}`}
                onClick={() => selectTab('admin')}
              >
                <Shield size={15} /> Battle Manager
              </button>
              <button
                className={`nav-btn ${tab === 'admin-disputes' ? 'active' : ''}`}
                onClick={() => selectTab('admin-disputes')}
              >
                <Gavel size={15} /> Dispute Cases
                {adminDisputes.length > 0 && (
                  <span
                    className="badge badge-no"
                    style={{ marginLeft: 'auto', padding: '1px 6px' }}
                  >
                    {adminDisputes.length}
                  </span>
                )}
              </button>
            </nav>
          </div>
        )}

        <div className="sidebar-footer">
          {selectedCommunity && (
            <div
              style={{
                background: 'var(--surface-2)',
                border: '1px solid var(--border)',
                borderRadius: 6,
                padding: '9px 10px',
                display: 'flex',
                flexDirection: 'column',
                gap: 5,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <span className="badge badge-info">
                  {selectedCommunity.platform.toUpperCase()}
                </span>
                <button
                  type="button"
                  onClick={() => setTab('groups')}
                  style={{
                    background: 'transparent',
                    border: 'none',
                    color: 'var(--text-muted)',
                    fontSize: 11,
                    padding: 0,
                    textDecoration: 'underline',
                  }}
                >
                  Switch
                </button>
              </div>
              <div
                style={{
                  fontSize: 13,
                  fontWeight: 600,
                  color: 'var(--text)',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {selectedCommunity.name}
              </div>
            </div>
          )}
          {onchainStatus?.enabled && onchainStatus.programId && (
            <div
              style={{
                background: 'var(--bg-subtle)',
                border: '1px solid var(--border)',
                borderRadius: 6,
                padding: '9px 10px',
                display: 'flex',
                flexDirection: 'column',
                gap: 5,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <span className="badge badge-yes">
                  SOLANA {onchainStatus.cluster.toUpperCase()}
                </span>
                <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                  LIVE
                </span>
              </div>
              {onchainStatus.programExplorerUrl && (
                <a
                  href={onchainStatus.programExplorerUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mono"
                  style={{
                    fontSize: 11,
                    color: 'var(--text-secondary)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    textDecoration: 'none',
                  }}
                >
                  Program: {onchainStatus.programId.slice(0, 4)}...
                  {onchainStatus.programId.slice(-4)}
                  <ExternalLink size={11} />
                </a>
              )}
              {onchainStatus.mintExplorerUrl && onchainStatus.usdcMint && (
                <a
                  href={onchainStatus.mintExplorerUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mono"
                  style={{
                    fontSize: 11,
                    color: 'var(--text-muted)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    textDecoration: 'none',
                  }}
                >
                  USDC Mint: {onchainStatus.usdcMint.slice(0, 4)}...
                  {onchainStatus.usdcMint.slice(-4)}
                  <ExternalLink size={11} />
                </a>
              )}
            </div>
          )}
          <div className="owner-meta">
            <div className="owner-name">{owner.displayName}</div>
            <div className="owner-email">
              {owner.email.endsWith('@telegram.local')
                ? 'Telegram Account'
                : owner.email.endsWith('@discord.local')
                  ? 'Discord Account'
                  : owner.email}
            </div>
          </div>
          <button className="btn" onClick={handleLogout}>
            <LogOut size={13} /> Sign Out
          </button>
        </div>
      </aside>

      <div className="main-wrap">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="icon-btn mobile-menu-btn"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
            >
              <Menu size={18} />
            </button>
            <div style={{ minWidth: 0 }}>
              <h1 className="topbar-title">
              {tab === 'groups' && 'Communities'}
              {tab === 'curate' && 'Curate Prediction Markets'}
              {tab === 'feed' && 'Community Feed & Proposals'}
              {tab === 'disputes' && 'Resolution & Disputes'}
              {tab === 'battles' && 'Cross-Community Battles'}
              {tab === 'rankings' && 'Community Rankings'}
              {tab === 'settings' && 'Community Settings'}
              {tab === 'admin-communities' && 'Platform Admin — All Communities'}
              {tab === 'admin' && 'Platform Admin — Battle Manager'}
              {tab === 'admin-disputes' && 'Arbiter Council — Dispute Cases'}
              </h1>
              <div className="topbar-sub">
                {tab === 'admin-communities'
                  ? 'Inspect and manage every Telegram group and Discord server registered on the platform'
                  : tab === 'admin'
                    ? 'Create cross-community battles, assign communities, and distribute winner rewards'
                    : tab === 'admin-disputes'
                      ? 'Review escalated community market disputes and issue binding on-chain Arbiter rulings'
                      : selectedCommunity
                        ? `${selectedCommunity.name} · ${selectedCommunity.platform.toUpperCase()}`
                        : 'Activate a Telegram group or Discord server to begin'}
              </div>
            </div>
          </div>

          <div className="controls">
            <button
              className="btn"
              onClick={() => loadTabData()}
              disabled={loading}
            >
              <RefreshCw size={13} /> {loading ? 'Syncing' : 'Refresh'}
            </button>
          </div>
        </header>

        <main className="main">
          {tab === 'groups' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
              <div className="card">
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: 10,
                    marginBottom: 4,
                  }}
                >
                  <div className="section-heading" style={{ marginBottom: 0 }}>
                    <ShieldCheck size={14} /> Activate a{' '}
                    {activationPlatform === 'discord'
                      ? 'Discord Server'
                      : 'Telegram Group'}
                  </div>
                  <div className="controls" style={{ gap: 6 }}>
                    <button
                      type="button"
                      className={`btn ${activationPlatform === 'telegram' ? 'btn-telegram' : ''}`}
                      onClick={() => {
                        setActivationPlatform('telegram');
                        setActivationCode(null);
                      }}
                    >
                      Telegram Group
                    </button>
                    <button
                      type="button"
                      className={`btn ${activationPlatform === 'discord' ? 'btn-discord' : ''}`}
                      onClick={() => {
                        setActivationPlatform('discord');
                        setActivationCode(null);
                      }}
                    >
                      Discord Server
                    </button>
                  </div>
                </div>
                {activationPlatform === 'telegram' ? (
                  <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                    1. Generate a one-time activation code below.
                    <br />
                    2. Add <code>@socialprediction_bot</code> to your Telegram
                    group as an administrator.
                    <br />
                    3. Send the activation command inside the group chat.
                    <br />
                    4. Members who want to trade send <code>/start</code> to the
                    bot in DM to provision their Solana wallet.
                  </div>
                ) : (
                  <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                    1. Generate a one-time activation code below.
                    <br />
                    2. Invite the Social Prediction Discord bot to your server
                    with <strong>Send Messages</strong> &amp;{' '}
                    <strong>Embed Links</strong> permissions.
                    <br />
                    3. Run the <code>/activate</code> slash command in your
                    Discord channel (requires Manage Server permission).
                    <br />
                    4. Members run <code>/faucet</code> and <code>/markets</code>{' '}
                    to start trading gaslessly on Solana.
                  </div>
                )}

                <div className="actions-row" style={{ alignItems: 'center' }}>
                  {activationPlatform === 'telegram' ? (
                    <a
                      href={`https://t.me/${onchainStatus?.telegramBotUsername || 'socialprediction_bot'}?startgroup=true&admin=post_messages+delete_messages+pin_messages`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn btn-telegram"
                    >
                      <Send size={13} /> Invite Bot to Telegram Group{' '}
                      <ExternalLink size={12} />
                    </a>
                  ) : onchainStatus?.discordClientId ? (
                    <a
                      href={`https://discord.com/oauth2/authorize?client_id=${encodeURIComponent(onchainStatus.discordClientId)}&permissions=277025459200&scope=bot%20applications.commands`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn btn-discord"
                      style={{ textDecoration: 'none' }}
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
                      Invite Bot to Discord Server <ExternalLink size={12} />
                    </a>
                  ) : null}
                  <button
                    className="btn btn-primary"
                    onClick={handleGenerateCode}
                  >
                    <Plus size={14} /> Generate Activation Code
                  </button>
                  {activationCode && (
                    <>
                      <code className="code-box">
                        {activationPlatform === 'discord'
                          ? `/activate code:${activationCode}`
                          : `/activate ${activationCode}`}
                      </code>
                      <button
                        className="btn"
                        onClick={() => {
                          navigator.clipboard.writeText(
                            activationPlatform === 'discord'
                              ? `/activate code:${activationCode}`
                              : `/activate ${activationCode}`,
                          );
                          showToast('Copied activation command');
                        }}
                      >
                        <Copy size={13} /> Copy
                      </button>
                    </>
                  )}
                </div>
              </div>

              <section>
                <h2 className="section-heading">
                  <Users size={14} /> Connected Communities ({communities.length})
                </h2>
                {communities.length === 0 ? (
                  <div className="empty">
                    No communities activated yet. Generate a code above, run{' '}
                    <code>/activate &lt;CODE&gt;</code> in your Telegram group or
                    Discord server,
                    and click Refresh.
                  </div>
                ) : (
                  <div className="grid">
                    {communities.map((c) => (
                      <div className="card" key={c.id}>
                        <div className="badge-row">
                          <span className="badge badge-info">
                            {c.platform.toUpperCase()}
                          </span>
                          <span
                            className={`badge ${
                              c.isActive !== false ? 'badge-yes' : 'badge-warn'
                            }`}
                          >
                            {c.isActive !== false ? 'Active' : 'Paused'}
                          </span>
                        </div>
                        <div className="question">{c.name}</div>
                        <div className="meta-row">
                          <span className="mono">
                            ID: {c.platformCommunityId}
                          </span>
                        </div>
                        <div className="actions-row">
                          <button
                            className="btn btn-primary"
                            onClick={() => {
                              setSelectedCommunityId(c.id);
                              setTab('curate');
                            }}
                          >
                            <ExternalLink size={13} /> Manage Markets
                          </button>
                          <button
                            className="btn"
                            onClick={() => handleToggleActive(c)}
                          >
                            <Power size={13} />{' '}
                            {c.isActive !== false ? 'Pause' : 'Activate'}
                          </button>
                          <button
                            className="btn btn-danger"
                            onClick={() => setDeleteCommunityModal(c)}
                          >
                            <Trash2 size={13} /> Delete
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}

          {tab === 'curate' && adminActor && (
            <>
              <div className="toolbar">
                <div className="segmented">
                  {CATEGORIES.map((c) => (
                    <button
                      key={c.label}
                      className={`seg-btn ${
                        category === c.value && !searchQuery ? 'active' : ''
                      }`}
                      onClick={() => {
                        setSearchQuery('');
                        setCategory(c.value);
                      }}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
                <div className="controls">
                  <input
                    className="input"
                    placeholder="Search prediction markets..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && loadTabData()}
                  />
                  <button className="btn" onClick={() => loadTabData()}>
                    <Search size={13} /> Search
                  </button>
                </div>
              </div>

              {jupiterMarkets.length === 0 ? (
                <div className="empty">
                  No prediction markets found for this filter.
                </div>
              ) : (
                <div className="grid">
                  {jupiterMarkets.map((m) => (
                    <div className="card" key={m.id}>
                      <div className="card-header">
                        {m.imageUrl && (
                          <img
                            className="thumb"
                            src={m.imageUrl}
                            alt={m.eventTitle}
                          />
                        )}
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div className="badge-row">
                            <span className="badge">
                              {m.category.toUpperCase()}
                            </span>
                            <span className="badge mono">#{m.shortId}</span>
                            {m.curated && (
                              <span className="badge badge-yes">
                                <Bookmark size={11} /> Curated
                              </span>
                            )}
                          </div>
                          <div className="event-label">{m.eventTitle}</div>
                          <div className="question">{m.question}</div>
                        </div>
                      </div>

                      <div className="odds-bar">
                        <div
                          className="odds-fill"
                          style={{ width: `${m.odds.yesPercent}%` }}
                        />
                      </div>
                      <div className="odds-labels">
                        <span className="yes-text">
                          {m.yesLabel || 'YES'} {m.odds.yesPercent}% ($
                          {m.yesPrice.toFixed(2)})
                        </span>
                        <span className="no-text">
                          {m.noLabel || 'NO'} {m.odds.noPercent}% ($
                          {m.noPrice.toFixed(2)})
                        </span>
                      </div>

                      <div className="card-footer-split">
                        <div className="card-footer-meta">
                          <span>
                            Vol{' '}
                            <strong style={{ color: 'var(--text-secondary)' }}>
                              ${m.totalVolume.toLocaleString('en-US')}
                            </strong>
                          </span>
                          <span>
                            Resolves {formatResolutionDate(m.closesAt)}
                          </span>
                        </div>
                        {m.curated ? (
                          <button
                            className="btn btn-danger"
                            style={{ borderRadius: 999, padding: '7px 14px' }}
                            onClick={() => handleUncurate(m)}
                          >
                            <Trash2 size={13} /> Remove
                          </button>
                        ) : (
                          <button
                            className="btn btn-curate"
                            onClick={() => handleCurate(m)}
                          >
                            <Pin size={13} /> Curate to Group
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {tab === 'feed' && adminActor && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
              <form
                onSubmit={handlePropose}
                className="card"
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                }}
              >
                <Vote size={16} color="var(--text-secondary)" />
                <input
                  className="input"
                  style={{ flex: 1, minWidth: 260 }}
                  placeholder="Propose a community market (graduates at 10 member approvals)"
                  value={newQuestion}
                  onChange={(e) => setNewQuestion(e.target.value)}
                />
                <input
                  type="url"
                  className="input"
                  style={{ width: 220 }}
                  placeholder="Image URL (optional, https://...)"
                  value={newImageUrl}
                  onChange={(e) => setNewImageUrl(e.target.value)}
                />
                {newImageUrl.trim().startsWith('http') && (
                  <img
                    src={newImageUrl.trim()}
                    alt="Preview"
                    style={{
                      width: 34,
                      height: 34,
                      borderRadius: 6,
                      objectFit: 'cover',
                      border: '1px solid var(--border)',
                    }}
                    onError={(e) => {
                      (e.currentTarget as HTMLImageElement).style.display = 'none';
                    }}
                  />
                )}
                <input
                  type="datetime-local"
                  className="input"
                  style={{ width: 210 }}
                  title="Resolution Date (optional, defaults to 48h)"
                  value={newResolutionDate}
                  onChange={(e) => setNewResolutionDate(e.target.value)}
                />
                <button type="submit" className="btn btn-primary">
                  <Plus size={14} /> Create Proposal
                </button>
              </form>

              <section>
                <h2 className="section-heading">
                  <Vote size={14} /> Pending Proposals ({proposals.length})
                </h2>
                {proposals.length === 0 ? (
                  <div className="empty">No pending community proposals.</div>
                ) : (
                  <div className="grid">
                    {proposals.map((p) => (
                      <div className="card" key={p.id}>
                        <div
                          style={{
                            display: 'flex',
                            gap: 12,
                            alignItems: 'flex-start',
                          }}
                        >
                          {p.imageUrl && (
                            <img
                              src={p.imageUrl}
                              alt=""
                              style={{
                                width: 48,
                                height: 48,
                                borderRadius: 8,
                                objectFit: 'cover',
                                flexShrink: 0,
                                border: '1px solid var(--border)',
                              }}
                              onError={(e) => {
                                (
                                  e.currentTarget as HTMLImageElement
                                ).style.display = 'none';
                              }}
                            />
                          )}
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div className="badge-row">
                              <span className="badge mono">#{p.shortId}</span>
                              <span className="badge badge-info tabular">
                                {p.approvalCount} / {p.requiredVotes} approvals
                              </span>
                            </div>
                            <div className="question">{p.question}</div>
                          </div>
                        </div>
                        <div className="odds-bar">
                          <div
                            className="odds-fill-info"
                            style={{
                              width: `${Math.min(
                                100,
                                (p.approvalCount / p.requiredVotes) * 100,
                              )}%`,
                            }}
                          />
                        </div>
                        <div className="actions-row">
                          <button
                            className="btn btn-info"
                            onClick={() => handleApproveProposal(p.shortId)}
                          >
                            <ThumbsUp size={13} /> Approve ({p.approvalCount}/
                            {p.requiredVotes})
                          </button>
                          <button
                            className="btn btn-danger"
                            onClick={() =>
                              setDeleteProposalModal({ proposal: p, reason: '' })
                            }
                          >
                            <Trash2 size={13} /> Delete
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section>
                <h2 className="section-heading">
                  <Layers size={14} /> Active Group Feed ({feedMarkets.length})
                </h2>
                {feedMarkets.length === 0 ? (
                  <div className="empty">
                    No curated or approved markets in this community yet.
                  </div>
                ) : (
                  <div className="grid">
                    {feedMarkets.map((m) => (
                      <div className="card" key={m.id}>
                        <div className="card-header">
                          {m.imageUrl && (
                            <img
                              className="thumb"
                              src={m.imageUrl}
                              alt={m.question}
                            />
                          )}
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div className="badge-row">
                              <span
                                className={`badge ${
                                  m.source === 'community'
                                    ? 'badge-yes'
                                    : 'badge-info'
                                }`}
                              >
                                {m.source === 'community'
                                  ? 'Community'
                                  : 'Global'}
                              </span>
                              <span className="badge mono">#{m.shortId}</span>
                              {m.onchainPubkey && m.explorerUrl && (
                                <a
                                  href={m.explorerUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="badge mono"
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 4,
                                    color: 'var(--accent)',
                                    textDecoration: 'none',
                                  }}
                                >
                                  PDA {m.onchainPubkey.slice(0, 4)}...
                                  {m.onchainPubkey.slice(-4)}
                                  <ExternalLink size={10} />
                                </a>
                              )}
                            </div>
                            {m.source === 'jupiter' && m.eventTitle && (
                              <div className="event-label">{m.eventTitle}</div>
                            )}
                            <div className="question">{m.question}</div>
                          </div>
                        </div>
                        <div className="odds-bar">
                          <div
                            className="odds-fill"
                            style={{ width: `${m.odds.yesPercent}%` }}
                          />
                        </div>
                        <div className="odds-labels">
                          <span className="yes-text">
                            {m.yesLabel || 'YES'} {m.odds.yesPercent}%
                          </span>
                          <span className="no-text">
                            {m.noLabel || 'NO'} {m.odds.noPercent}%
                          </span>
                        </div>
                        <div className="meta-row">
                          <span>Vol ${m.totalVolume.toLocaleString('en-US')}</span>
                          <span>Resolves {formatResolutionDate(m.closesAt)}</span>
                        </div>
                        <div className="actions-row">
                          {m.source === 'jupiter' && (
                            <button
                              className="btn btn-danger"
                              onClick={() => handleUncurate(m)}
                            >
                              <Trash2 size={13} /> Remove
                            </button>
                          )}
                          {(m.status === 'resolved' ||
                            m.status === 'cancelled') && (
                            <button
                              className="btn"
                              onClick={() => handleBroadcastResult(m)}
                            >
                              <Megaphone size={13} /> Broadcast Result
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}

          {tab === 'disputes' && adminActor && (
            <div>
              {communityMarkets.length === 0 ? (
                <div className="empty">
                  No graduated community markets yet. Global markets resolve
                  and broadcast automatically; community markets appear here
                  once approved.
                </div>
              ) : (
                <div className="grid">
                  {communityMarkets.map((m) => (
                    <div className="card" key={m.id}>
                      <div className="badge-row">
                        <span className="badge mono">#{m.shortId}</span>
                        <span
                          className={`badge ${
                            m.status === 'disputed'
                              ? 'badge-no'
                              : m.status === 'proposed'
                                ? 'badge-warn'
                                : 'badge-yes'
                          }`}
                        >
                          {m.status.toUpperCase()}
                        </span>
                        {m.onchainPubkey && m.explorerUrl && (
                          <a
                            href={m.explorerUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="badge mono"
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 4,
                              color: 'var(--accent)',
                              textDecoration: 'none',
                            }}
                          >
                            PDA {m.onchainPubkey.slice(0, 4)}...
                            {m.onchainPubkey.slice(-4)}
                            <ExternalLink size={10} />
                          </a>
                        )}
                      </div>
                      <div className="question">{m.question}</div>
                      <div className="meta-row">
                        <span>Vol ${m.totalVolume.toLocaleString('en-US')}</span>
                        <span>Resolves {formatResolutionDate(m.closesAt)}</span>
                      </div>
                      {m.status === 'proposed' && (
                        <div style={{ fontSize: 12, color: 'var(--warn)' }}>
                          Proposed outcome:{' '}
                          <strong>{m.proposedOutcome?.toUpperCase()}</strong>
                          {m.challengeEndsAt && (
                            <> · Challenge ends {formatResolutionDate(m.challengeEndsAt)}</>
                          )}
                        </div>
                      )}
                      {m.status === 'disputed' && (
                        <div style={{ fontSize: 12, color: 'var(--no)' }}>
                          Dispute reason: {m.disputeReason || 'None provided'}
                        </div>
                      )}

                      <div className="actions-row">
                        {m.status === 'open' && (
                          <>
                            <button
                              className="btn btn-yes"
                              onClick={() => handleResolve(m.shortId, 'yes')}
                            >
                              Propose YES
                            </button>
                            <button
                              className="btn btn-danger"
                              onClick={() => handleResolve(m.shortId, 'no')}
                            >
                              Propose NO
                            </button>
                          </>
                        )}
                        {m.status === 'proposed' && (
                          <button
                            className="btn btn-primary"
                            onClick={() => handleFinalize(m.shortId)}
                          >
                            <CheckCircle2 size={13} /> Finalize & Notify
                          </button>
                        )}
                        {m.status === 'disputed' && (
                          <div
                            style={{
                              fontSize: 12,
                              color: 'var(--warn)',
                              background: 'var(--warn-bg)',
                              border: '1px solid var(--warn-border)',
                              borderRadius: 8,
                              padding: '8px 10px',
                              width: '100%',
                              display: 'flex',
                              alignItems: 'center',
                              gap: 8,
                            }}
                          >
                            <Gavel size={14} style={{ flexShrink: 0 }} />
                            <span>
                              Dispute ongoing — payouts are frozen awaiting{' '}
                              <strong>Protocol Arbiter Council</strong>{' '}
                              resolution.
                            </span>
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'battles' && adminActor && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
              <section>
                <h2 className="section-heading">
                  <Swords size={14} /> Cross-Community Battles
                </h2>
                {battles.length === 0 ? (
                  <div className="empty">No active battles.</div>
                ) : (
                  <div className="grid">
                    {battles.map((b) => {
                      const alreadyJoined = Boolean(
                        selectedCommunity &&
                          b.standings.some(
                            (s) => s.communityId === selectedCommunity.id,
                          ),
                      );
                      return (
                        <div className="card" key={b.id}>
                          <div className="badge-row">
                            <span
                              className={`badge ${
                                b.status === 'active' ? 'badge-warn' : 'badge-yes'
                              }`}
                            >
                              {b.status.toUpperCase()}
                            </span>
                            {b.prizePoolUsdc > 0 && (
                              <span className="badge badge-yes tabular">
                                ${b.prizePoolUsdc.toLocaleString('en-US')} USDC Prize
                              </span>
                            )}
                            <span className="badge tabular">
                              {b.marketCount} markets
                            </span>
                          </div>
                          <div className="question">{b.title}</div>
                          {b.description && (
                            <div
                              style={{
                                fontSize: 12,
                                color: 'var(--text-secondary)',
                              }}
                            >
                              {b.description}
                            </div>
                          )}
                          <div
                            style={{
                              fontSize: 12,
                              color: 'var(--text-secondary)',
                              background: 'var(--bg-elevated)',
                              border: '1px solid var(--border)',
                              borderRadius: 6,
                              padding: '8px 10px',
                            }}
                          >
                            <strong>How to Win:</strong>{' '}
                            {b.winCriteria ||
                              'Highest share-weighted prediction accuracy (%) on the battle markets below (tie-breakers: total volume, then active traders).'}
                          </div>
                          {b.markets && b.markets.length > 0 && (
                            <div
                              style={{
                                display: 'flex',
                                flexDirection: 'column',
                                gap: 4,
                              }}
                            >
                              <div
                                style={{
                                  fontSize: 11,
                                  fontWeight: 600,
                                  color: 'var(--text-muted)',
                                  textTransform: 'uppercase',
                                }}
                              >
                                Eligible Battle Markets ({b.markets.length})
                              </div>
                              {b.markets.slice(0, 6).map((m) => (
                                <div
                                  key={m.id}
                                  style={{
                                    fontSize: 12,
                                    color: 'var(--text-primary)',
                                    display: 'flex',
                                    gap: 6,
                                    alignItems: 'baseline',
                                  }}
                                >
                                  <span className="badge mono">
                                    #{m.shortId}
                                  </span>
                                  <span>{m.question}</span>
                                </div>
                              ))}
                            </div>
                          )}
                          <div className="meta-row">
                            <span>Ends {formatResolutionDate(b.endsAt)}</span>
                            <span>
                              {b.standings.length}{' '}
                              {b.standings.length === 1
                                ? 'community'
                                : 'communities'}
                            </span>
                          </div>
                          {b.standings.map((s) => (
                            <div className="meta-row" key={s.communityId}>
                              <span>
                                #{s.rank} <strong>{s.communityName}</strong> (
                                {s.platform.toUpperCase()})
                              </span>
                              <span>
                                {s.accuracyPercent}% · $
                                {s.totalVolume.toLocaleString('en-US')}
                              </span>
                            </div>
                          ))}
                          <div className="actions-row">
                            {b.status === 'completed' ? (
                              <span className="badge badge-yes">
                                <Trophy size={11} /> Completed
                              </span>
                            ) : alreadyJoined ? (
                              <button className="btn" disabled>
                                <CheckCircle2 size={13} /> Joined Battle
                              </button>
                            ) : (
                              <button
                                className="btn btn-primary"
                                onClick={() => handleJoinBattle(b.id)}
                              >
                                <Swords size={13} /> Enter Battle
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          )}

          {tab === 'rankings' && adminActor && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
              <section>
                <h2 className="section-heading">
                  <Trophy size={14} /> Community Trader Leaderboard
                </h2>
                {leaderboard.length === 0 ? (
                  <div className="empty">
                    No trades recorded in this community yet.
                  </div>
                ) : (
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Rank</th>
                        <th>Trader</th>
                        <th>Accuracy</th>
                        <th>Trades</th>
                        <th>Volume</th>
                      </tr>
                    </thead>
                    <tbody>
                      {leaderboard.map((e) => (
                        <tr key={e.userId}>
                          <td className="mono">#{e.rank}</td>
                          <td>{e.displayName}</td>
                          <td className="tabular">{e.accuracyPercent}%</td>
                          <td className="tabular">{e.totalTrades}</td>
                          <td className="tabular">
                            ${e.totalVolume.toLocaleString('en-US')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </section>
            </div>
          )}

          {tab === 'settings' && selectedCommunity && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 20, maxWidth: 640 }}>
              <div className="card">
                <div className="section-heading" style={{ marginBottom: 4 }}>
                  <Award size={14} /> Community Revenue Share (1% of Volume)
                </div>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
                    gap: 12,
                  }}
                >
                  <div className="notice-box" style={{ gap: 2 }}>
                    <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      Community Earned (1%)
                    </span>
                    <strong
                      className="tabular"
                      style={{ fontSize: 20, color: 'var(--yes)' }}
                    >
                      $
                      {(
                        communityRevenue?.communityEarnedUsdc ??
                        selectedCommunity.earnedFeesUsdc ??
                        0
                      ).toLocaleString('en-US', {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}{' '}
                      USDC
                    </strong>
                  </div>
                  <div className="notice-box" style={{ gap: 2 }}>
                    <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      Group Volume
                    </span>
                    <strong className="tabular" style={{ fontSize: 20 }}>
                      $
                      {(communityRevenue?.totalVolumeUsdc ?? 0).toLocaleString(
                        'en-US',
                      )}
                    </strong>
                  </div>
                  <div className="notice-box" style={{ gap: 2 }}>
                    <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      Total Trades
                    </span>
                    <strong className="tabular" style={{ fontSize: 20 }}>
                      {(communityRevenue?.totalTrades ?? 0).toLocaleString(
                        'en-US',
                      )}
                    </strong>
                  </div>
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  Every bet placed in <strong>{selectedCommunity.name}</strong>{' '}
                  routes <strong>1%</strong> directly to your Community Treasury
                  and <strong>1%</strong> to the Protocol Treasury (covering
                  gasless Solana transactions).
                </div>
              </div>

              <form onSubmit={handleSaveSettings} className="card">
                <div className="section-heading" style={{ marginBottom: 4 }}>
                  <Settings size={14} /> Governance, Treasury &amp; Dispute Rules
                </div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                These settings apply only to{' '}
                <strong>{selectedCommunity.name}</strong> and control
                community-proposed markets.
              </div>

              <label
                style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
              >
                <span style={{ fontSize: 12, fontWeight: 600 }}>
                  Proposal Approval Quorum (Minimum Unique Votes)
                </span>
                <input
                  className="input"
                  type="number"
                  min={1}
                  max={1000}
                  value={cfgMinVotes}
                  onChange={(e) => setCfgMinVotes(e.target.value)}
                />
                <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  Number of unique members who must approve a proposal before it
                  launches as a live tradeable market.
                </span>
              </label>

              <label
                style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
              >
                <span style={{ fontSize: 12, fontWeight: 600 }}>
                  Resolution Challenge Window (Hours)
                </span>
                <input
                  className="input"
                  type="number"
                  min={0}
                  max={168}
                  step="0.5"
                  value={cfgChallengeHours}
                  onChange={(e) => setCfgChallengeHours(e.target.value)}
                />
                <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  Time window after a proposed outcome during which traders can
                  file a dispute before payouts unlock. Set to 0 for instant
                  resolution.
                </span>
              </label>

              <label
                style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
              >
                <span style={{ fontSize: 12, fontWeight: 600 }}>
                  Dispute Anti-Spam Bond (USDC)
                </span>
                <input
                  className="input"
                  type="number"
                  min={0}
                  max={10000}
                  step="1"
                  value={cfgDisputeBond}
                  onChange={(e) => setCfgDisputeBond(e.target.value)}
                />
                <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  Refunded if the dispute overturns the proposed outcome or
                  cancels the market.
                </span>
              </label>

              <label
                style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
              >
                <span style={{ fontSize: 12, fontWeight: 600 }}>
                  Result Verification Quorum (Min Bonded Member Votes)
                </span>
                <input
                  className="input"
                  type="number"
                  min={0}
                  max={1000}
                  step="1"
                  value={cfgResolutionVotes}
                  onChange={(e) => setCfgResolutionVotes(e.target.value)}
                />
                <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  Minimum members who must cast a bonded YES/NO vote before a
                  proposed community market result can finalize (default: 3).
                  Even after quorum, any trader can still dispute to the
                  Protocol Arbiter Council.
                </span>
              </label>

              <label
                style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
              >
                <span style={{ fontSize: 12, fontWeight: 600 }}>
                  Result Voter Credibility Bond (USDC)
                </span>
                <input
                  className="input"
                  type="number"
                  min={0}
                  max={10000}
                  step="1"
                  value={cfgVoterBond}
                  onChange={(e) => setCfgVoterBond(e.target.value)}
                />
                <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  Held by the platform until finalization/ruling. Correct voters
                  receive 100% bond back + share of 0.5% market fee pool; wrong
                  voters are slashed 50% to the Protocol Treasury.
                </span>
              </label>

              <label
                style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
              >
                <span style={{ fontSize: 12, fontWeight: 600 }}>
                  Community Treasury Wallet (Solana Address — receives 0.5% on
                  community markets / 1% on curated markets)
                </span>
                <input
                  className="input mono"
                  type="text"
                  placeholder="Optional Solana address (leave blank to stream to your generated wallet)"
                  value={cfgTreasuryPubkey}
                  onChange={(e) => setCfgTreasuryPubkey(e.target.value)}
                />
                <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  When set, your 0.5% (community markets) / 1% (curated markets)
                  SPL USDC trading fee streams automatically to this wallet. If
                  left blank, fees stream directly to your generated Solana
                  wallet (visible in /wallet and /portfolio).
                </span>
              </label>

              <div className="actions-row">
                <button type="submit" className="btn btn-primary">
                  Save Settings
                </button>
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={() => setDeleteCommunityModal(selectedCommunity)}
                >
                  <Trash2 size={13} /> Delete Community
                </button>
              </div>
              </form>
            </div>
          )}

          {tab === 'admin-communities' && owner.isPlatformAdmin && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              {platformRevenue && (
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
                    gap: 12,
                  }}
                >
                  <div className="card" style={{ gap: 4, padding: 14 }}>
                    <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      Protocol Revenue (1% Fee)
                    </span>
                    <strong
                      className="tabular"
                      style={{ fontSize: 22, color: 'var(--yes)' }}
                    >
                      $
                      {platformRevenue.totalPlatformFeesUsdc.toLocaleString(
                        'en-US',
                        { minimumFractionDigits: 2, maximumFractionDigits: 2 },
                      )}{' '}
                      USDC
                    </strong>
                  </div>
                  <div className="card" style={{ gap: 4, padding: 14 }}>
                    <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      Paid to Communities (1% Fee)
                    </span>
                    <strong
                      className="tabular"
                      style={{ fontSize: 22, color: 'var(--info)' }}
                    >
                      $
                      {platformRevenue.totalCommunityFeesUsdc.toLocaleString(
                        'en-US',
                        { minimumFractionDigits: 2, maximumFractionDigits: 2 },
                      )}{' '}
                      USDC
                    </strong>
                  </div>
                  <div className="card" style={{ gap: 4, padding: 14 }}>
                    <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      Total Protocol Volume
                    </span>
                    <strong className="tabular" style={{ fontSize: 22 }}>
                      $
                      {platformRevenue.totalVolumeUsdc.toLocaleString('en-US')}{' '}
                      ({platformRevenue.totalTrades.toLocaleString('en-US')}{' '}
                      trades)
                    </strong>
                  </div>
                </div>
              )}
              <div className="toolbar" style={{ marginBottom: 0 }}>
                <div className="segmented">
                  {(['all', 'telegram', 'discord'] as const).map((plat) => (
                    <button
                      key={plat}
                      className={`seg-btn ${adminCommFilter === plat ? 'active' : ''}`}
                      onClick={() => setAdminCommFilter(plat)}
                    >
                      {plat === 'all'
                        ? `All (${allCommunities.length})`
                        : plat.charAt(0).toUpperCase() + plat.slice(1)}
                    </button>
                  ))}
                </div>
                <input
                  className="input"
                  placeholder="Search communities by name or ID..."
                  value={adminCommSearch}
                  onChange={(e) => setAdminCommSearch(e.target.value)}
                  style={{ minWidth: 260 }}
                />
              </div>

              {(() => {
                const q = adminCommSearch.trim().toLowerCase();
                const filtered = allCommunities.filter((c) => {
                  if (adminCommFilter !== 'all' && c.platform !== adminCommFilter)
                    return false;
                  if (
                    q &&
                    !c.name.toLowerCase().includes(q) &&
                    !c.platformCommunityId.toLowerCase().includes(q)
                  ) {
                    return false;
                  }
                  return true;
                });

                const groupList = filtered.filter(
                  (c) => !c.platformCommunityId.startsWith('dm:'),
                );
                const userList = filtered.filter((c) =>
                  c.platformCommunityId.startsWith('dm:'),
                );

                const renderModerationActions = (c: CommunityView, status: string) => (
                  <div className="controls">
                    {status === 'suspended' || status === 'banned' ? (
                      <button
                        className="btn btn-yes"
                        onClick={() => handleAdminModerateCommunity(c, 'active')}
                      >
                        <CheckCircle2 size={12} /> Reinstate
                      </button>
                    ) : (
                      <>
                        <button
                          className="btn btn-warn"
                          onClick={() =>
                            handleAdminModerateCommunity(c, 'suspended')
                          }
                        >
                          <PauseCircle size={12} /> Suspend
                        </button>
                        <button
                          className="btn btn-danger"
                          onClick={() =>
                            handleAdminModerateCommunity(c, 'banned')
                          }
                        >
                          <Ban size={12} /> Ban
                        </button>
                      </>
                    )}
                  </div>
                );

                return (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
                    <section>
                      <h2 className="section-heading">
                        <Users size={14} /> Groups &amp; Servers ({groupList.length})
                      </h2>
                      {groupList.length === 0 ? (
                        <div className="empty">
                          No groups or servers match the current filter.
                        </div>
                      ) : (
                        <table className="table">
                          <thead>
                            <tr>
                              <th>Group / Server</th>
                              <th>Platform</th>
                              <th>Chat / Guild ID</th>
                              <th>Governance Rules</th>
                              <th>Status</th>
                              <th>Action</th>
                            </tr>
                          </thead>
                          <tbody>
                            {groupList.map((c) => {
                              const status =
                                c.status ??
                                (c.isActive === false ? 'paused' : 'active');
                              const badgeClass =
                                status === 'active'
                                  ? 'badge-yes'
                                  : status === 'banned'
                                    ? 'badge-no'
                                    : 'badge-warn';

                              return (
                                <tr key={c.id}>
                                  <td>
                                    <div style={{ fontWeight: 600 }}>{c.name}</div>
                                    {c.moderationReason && (
                                      <div
                                        style={{
                                          fontSize: 11,
                                          color: 'var(--no)',
                                          marginTop: 2,
                                        }}
                                      >
                                        Reason: {c.moderationReason}
                                      </div>
                                    )}
                                  </td>
                                  <td>
                                    <span className="badge badge-info">
                                      {c.platform.toUpperCase()}
                                    </span>
                                  </td>
                                  <td className="mono">{c.platformCommunityId}</td>
                                  <td
                                    className="tabular"
                                    style={{ color: 'var(--text-secondary)' }}
                                  >
                                    {c.proposalMinVotes ?? 10} votes ·{' '}
                                    {c.challengeWindowHours ?? 6}h window · $
                                    {c.disputeBondUsdc ?? 25} bond
                                  </td>
                                  <td>
                                    <span className={`badge ${badgeClass}`}>
                                      {status.toUpperCase()}
                                    </span>
                                  </td>
                                  <td>{renderModerationActions(c, status)}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      )}
                    </section>

                    <section>
                      <h2 className="section-heading">
                        <Shield size={14} /> Users ({userList.length})
                      </h2>
                      {userList.length === 0 ? (
                        <div className="empty">
                          No users match the current filter.
                        </div>
                      ) : (
                        <table className="table">
                          <thead>
                            <tr>
                              <th>User</th>
                              <th>Platform</th>
                              <th>User ID</th>
                              <th>Status</th>
                              <th>Action</th>
                            </tr>
                          </thead>
                          <tbody>
                            {userList.map((c) => {
                              const status =
                                c.status ??
                                (c.isActive === false ? 'paused' : 'active');
                              const badgeClass =
                                status === 'active'
                                  ? 'badge-yes'
                                  : status === 'banned'
                                    ? 'badge-no'
                                    : 'badge-warn';
                              const cleanName = c.name.replace(/'s Space$/, '');
                              const cleanUserId = c.platformCommunityId.replace(
                                /^dm:/,
                                '',
                              );

                              return (
                                <tr key={c.id}>
                                  <td>
                                    <div style={{ fontWeight: 600 }}>
                                      {cleanName}
                                    </div>
                                    {c.moderationReason && (
                                      <div
                                        style={{
                                          fontSize: 11,
                                          color: 'var(--no)',
                                          marginTop: 2,
                                        }}
                                      >
                                        Reason: {c.moderationReason}
                                      </div>
                                    )}
                                  </td>
                                  <td>
                                    <span className="badge badge-info">
                                      {c.platform.toUpperCase()}
                                    </span>
                                  </td>
                                  <td className="mono">{cleanUserId}</td>
                                  <td>
                                    <span className={`badge ${badgeClass}`}>
                                      {status.toUpperCase()}
                                    </span>
                                  </td>
                                  <td>{renderModerationActions(c, status)}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      )}
                    </section>
                  </div>
                );
              })()}
            </div>
          )}

          {tab === 'admin' && owner.isPlatformAdmin && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
              <form onSubmit={handleAdminCreateBattle} className="card">
                <div className="section-heading" style={{ marginBottom: 4 }}>
                  <Swords size={14} /> Create Cross-Community Battle
                </div>
                <div
                  style={{
                    fontSize: 12,
                    color: 'var(--text-secondary)',
                    background: 'var(--bg-elevated)',
                    border: '1px solid var(--border)',
                    borderRadius: 6,
                    padding: '8px 12px',
                  }}
                >
                  <strong>How Battles Work:</strong> Participating communities
                  compete on the selected battle markets below. Winner is ranked
                  by <strong>highest share-weighted prediction accuracy (%)</strong>{' '}
                  across resolved battle markets (tie-breakers: total volume →
                  active traders). The #1 community splits the USDC prize pool.
                </div>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                    gap: 10,
                  }}
                >
                  <input
                    className="input"
                    placeholder="Battle title (e.g. Weekly Solana Showdown)"
                    value={battleTitle}
                    onChange={(e) => setBattleTitle(e.target.value)}
                    required
                  />
                  <input
                    className="input"
                    type="number"
                    min={0}
                    step="10"
                    placeholder="Prize pool (USDC)"
                    value={battlePrize}
                    onChange={(e) => setBattlePrize(e.target.value)}
                  />
                  <input
                    className="input"
                    type="number"
                    min={1}
                    max={90}
                    placeholder="Duration (days)"
                    value={battleDays}
                    onChange={(e) => setBattleDays(e.target.value)}
                  />
                </div>
                <input
                  className="input"
                  placeholder="Optional description"
                  value={battleDesc}
                  onChange={(e) => setBattleDesc(e.target.value)}
                />

                <div>
                  <div
                    style={{
                      fontSize: 12,
                      color: 'var(--text-muted)',
                      marginBottom: 8,
                    }}
                  >
                    Select participating communities (optional — you can also add
                    them later):
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {allCommunities
                      .filter((c) => !c.platformCommunityId.startsWith('dm:'))
                      .map((c) => {
                        const checked = battleCommunityIds.includes(c.id);
                        return (
                          <button
                            key={c.id}
                            type="button"
                            className={`btn ${checked ? 'btn-primary' : ''}`}
                            onClick={() =>
                              setBattleCommunityIds((prev) =>
                                prev.includes(c.id)
                                  ? prev.filter((id) => id !== c.id)
                                  : [...prev, c.id],
                              )
                            }
                          >
                            [{c.platform.toUpperCase()}] {c.name}
                          </button>
                        );
                      })}
                  </div>
                </div>

                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                    padding: 12,
                    borderRadius: 8,
                    border: '1px solid var(--border)',
                    background: 'var(--bg-elevated)',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      gap: 8,
                    }}
                  >
                    <span style={{ fontSize: 13, fontWeight: 600 }}>
                      Eligible Battle Markets (
                      {selectedBattleMarkets.length + customBattleMarkets.length}{' '}
                      selected)
                    </span>
                    <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      Auto-added to every community&apos;s curated feed when
                      they join this battle
                    </span>
                  </div>

                  {(selectedBattleMarkets.length > 0 ||
                    customBattleMarkets.length > 0) && (
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {customBattleMarkets.map((cm, idx) => (
                        <span
                          key={`custom-${idx}`}
                          className="badge badge-warn"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 6,
                            padding: '4px 8px',
                            fontSize: 12,
                          }}
                        >
                          <span className="mono">CUSTOM</span>
                          <span>
                            {cm.question.slice(0, 48)}
                            {cm.question.length > 48 ? '…' : ''}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setCustomBattleMarkets((prev) =>
                                prev.filter((_, i) => i !== idx),
                              )
                            }
                            style={{
                              background: 'none',
                              border: 'none',
                              color: 'inherit',
                              cursor: 'pointer',
                              padding: 0,
                              display: 'inline-flex',
                            }}
                            title="Remove custom market"
                          >
                            <X size={12} />
                          </button>
                        </span>
                      ))}
                      {selectedBattleMarkets.map((m) => (
                        <span
                          key={m.id}
                          className="badge badge-yes"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 6,
                            padding: '4px 8px',
                            fontSize: 12,
                          }}
                        >
                          <span className="mono">#{m.shortId}</span>
                          <span>
                            {m.question.slice(0, 48)}
                            {m.question.length > 48 ? '…' : ''}
                          </span>
                          <button
                            type="button"
                            onClick={() => toggleBattleMarket(m)}
                            style={{
                              background: 'none',
                              border: 'none',
                              color: 'inherit',
                              cursor: 'pointer',
                              padding: 0,
                              display: 'inline-flex',
                            }}
                            title="Remove market"
                          >
                            <X size={12} />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}

                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {(
                      [
                        ['all', 'Trending'],
                        ['crypto', 'Crypto'],
                        ['esports', 'Esports'],
                        ['sports', 'Sports'],
                        ['politics', 'Politics'],
                        ['economics', 'Economics'],
                        ['tech', 'Tech'],
                        ['culture', 'Culture'],
                      ] as Array<[MarketCategory | 'all', string]>
                    ).map(([catVal, label]) => (
                      <button
                        key={catVal}
                        type="button"
                        className={`btn ${
                          battleMarketCategory === catVal ? 'btn-primary' : ''
                        }`}
                        style={{ fontSize: 11, padding: '4px 9px' }}
                        onClick={() => {
                          setBattleMarketCategory(catVal);
                          setBattleMarketSearch('');
                          void runBattleMarketSearch('', catVal);
                        }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      className="input"
                      style={{ flex: 1 }}
                      placeholder="Search markets by keyword (e.g. BTC, SOL, MOUZ, NBA, Fed)..."
                      value={battleMarketSearch}
                      onChange={(e) => setBattleMarketSearch(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void runBattleMarketSearch();
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="btn"
                      disabled={battleMarketLoading}
                      onClick={() => void runBattleMarketSearch()}
                    >
                      <Search size={13} />{' '}
                      {battleMarketLoading ? 'Searching…' : 'Search'}
                    </button>
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                      maxHeight: 240,
                      overflowY: 'auto',
                    }}
                  >
                    {battleMarketResults.length === 0 ? (
                      <div
                        style={{
                          fontSize: 12,
                          color: 'var(--text-muted)',
                          padding: 8,
                        }}
                      >
                        {battleMarketLoading
                          ? 'Loading markets…'
                          : 'No markets found. Try another keyword or category.'}
                      </div>
                    ) : (
                      battleMarketResults.map((m) => {
                        const isSelected = selectedBattleMarkets.some(
                          (s) => s.id === m.id,
                        );
                        return (
                          <div
                            key={m.id}
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              gap: 10,
                              padding: '8px 10px',
                              borderRadius: 6,
                              border: `1px solid ${
                                isSelected ? 'var(--accent)' : 'var(--border)'
                              }`,
                              background: 'var(--bg-card)',
                            }}
                          >
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div
                                style={{
                                  display: 'flex',
                                  gap: 6,
                                  alignItems: 'center',
                                  marginBottom: 2,
                                }}
                              >
                                <span className="badge mono">#{m.shortId}</span>
                                <span className="badge badge-info">
                                  {m.category.toUpperCase()}
                                </span>
                                <span
                                  style={{
                                    fontSize: 11,
                                    color: 'var(--text-muted)',
                                  }}
                                >
                                  {m.yesLabel || 'YES'} {m.odds.yesPercent}% ·
                                  Vol ${m.totalVolume.toLocaleString('en-US')}
                                </span>
                              </div>
                              <div style={{ fontSize: 13 }}>{m.question}</div>
                            </div>
                            <button
                              type="button"
                              className={`btn ${isSelected ? 'btn-primary' : ''}`}
                              style={{ flexShrink: 0, fontSize: 12 }}
                              onClick={() => toggleBattleMarket(m)}
                            >
                              {isSelected ? (
                                <>
                                  <CheckCircle2 size={12} /> Selected
                                </>
                              ) : (
                                <>
                                  <Plus size={12} /> Add
                                </>
                              )}
                            </button>
                          </div>
                        );
                      })
                    )}
                    <div
                      style={{
                        display: 'flex',
                        gap: 8,
                        flexWrap: 'wrap',
                        paddingTop: 8,
                        borderTop: '1px solid var(--border)',
                      }}
                    >
                      <input
                        className="input"
                        style={{ flex: 2, minWidth: 220 }}
                        placeholder="Or create a custom battle market for all joining servers (min 10 chars)..."
                        value={newBattleCustomQ}
                        onChange={(e) => setNewBattleCustomQ(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            addCustomBattleMarket();
                          }
                        }}
                      />
                      <input
                        type="url"
                        className="input"
                        style={{ flex: 1, minWidth: 160 }}
                        placeholder="Image URL (optional)"
                        value={newBattleCustomImg}
                        onChange={(e) => setNewBattleCustomImg(e.target.value)}
                      />
                      <button
                        type="button"
                        className="btn"
                        onClick={addCustomBattleMarket}
                      >
                        <Plus size={13} /> Add Custom Market
                      </button>
                    </div>
                  </div>
                </div>

                <div className="actions-row">
                  <button type="submit" className="btn btn-primary">
                    <Plus size={14} /> Launch Battle (
                    {selectedBattleMarkets.length + customBattleMarkets.length}{' '}
                    market
                    {selectedBattleMarkets.length +
                      customBattleMarkets.length ===
                    1
                      ? ''
                      : 's'}
                    )
                  </button>
                </div>
              </form>

              <section>
                <h2 className="section-heading">
                  <Award size={14} /> Manage Battles & Reward Winners (
                  {battles.length})
                </h2>
                {battles.length === 0 ? (
                  <div className="empty">No battles created yet.</div>
                ) : (
                  <div className="grid">
                    {battles.map((b) => (
                      <div className="card" key={b.id}>
                        <div className="badge-row">
                          <span
                            className={`badge ${
                              b.status === 'completed'
                                ? 'badge-yes'
                                : 'badge-warn'
                            }`}
                          >
                            {b.status.toUpperCase()}
                          </span>
                          <span className="badge badge-info tabular">
                            Prize: ${b.prizePoolUsdc.toLocaleString('en-US')} USDC
                          </span>
                          <span className="badge tabular">
                            {b.marketCount} markets
                          </span>
                        </div>
                        <div className="question">{b.title}</div>
                        {b.winnerCommunityName && (
                          <div style={{ fontSize: 12, color: 'var(--yes)' }}>
                            Winner: <strong>{b.winnerCommunityName}</strong>
                            {b.rewardDistributedAt
                              ? ` · Rewarded ${new Date(b.rewardDistributedAt).toLocaleDateString()}`
                              : ''}
                          </div>
                        )}
                        {b.standings.length === 0 ? (
                          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                            No communities enrolled yet.
                          </div>
                        ) : (
                          b.standings.map((s) => (
                            <div className="meta-row" key={s.communityId}>
                              <span>
                                #{s.rank} <strong>{s.communityName}</strong> (
                                {s.platform.toUpperCase()})
                              </span>
                              <span>
                                {s.accuracyPercent}% · $
                                {s.totalVolume.toLocaleString('en-US')} ·{' '}
                                {s.activeTraders} traders
                              </span>
                            </div>
                          ))
                        )}

                        {b.status !== 'completed' && (
                          <>
                            <div className="controls">
                              <select
                                className="select"
                                style={{ flex: 1 }}
                                value={addCommByBattle[b.id] || ''}
                                onChange={(e) =>
                                  setAddCommByBattle((prev) => ({
                                    ...prev,
                                    [b.id]: e.target.value,
                                  }))
                                }
                              >
                                <option value="">Add community...</option>
                                {allCommunities
                                  .filter(
                                    (c) =>
                                      !c.platformCommunityId.startsWith('dm:'),
                                  )
                                  .map((c) => (
                                    <option key={c.id} value={c.id}>
                                      [{c.platform.toUpperCase()}] {c.name}
                                    </option>
                                  ))}
                              </select>
                              <button
                                className="btn"
                                onClick={() => handleAdminAddCommunity(b.id)}
                                disabled={!addCommByBattle[b.id]}
                              >
                                Add
                              </button>
                            </div>

                            {b.standings.length > 0 && (
                              <div className="controls">
                                <select
                                  className="select"
                                  style={{ flex: 1 }}
                                  value={
                                    winnerByBattle[b.id] ||
                                    b.standings[0]?.communityId ||
                                    ''
                                  }
                                  onChange={(e) =>
                                    setWinnerByBattle((prev) => ({
                                      ...prev,
                                      [b.id]: e.target.value,
                                    }))
                                  }
                                >
                                  {b.standings.map((s) => (
                                    <option
                                      key={s.communityId}
                                      value={s.communityId}
                                    >
                                      Winner: #{s.rank} {s.communityName}
                                    </option>
                                  ))}
                                </select>
                                <button
                                  className="btn btn-yes"
                                  onClick={() => handleAdminSettleBattle(b.id)}
                                >
                                  <Award size={13} /> Settle & Reward
                                </button>
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {(() => {
                const groups = allCommunities.filter(
                  (c) => !c.platformCommunityId.startsWith('dm:'),
                );
                const dmUsers = allCommunities.filter((c) =>
                  c.platformCommunityId.startsWith('dm:'),
                );
                return (
                  <>
                    <section>
                      <h2 className="section-heading">
                        <Users size={14} /> Platform Groups &amp; Servers (
                        {groups.length})
                      </h2>
                      {groups.length === 0 ? (
                        <div className="empty">No groups or servers yet.</div>
                      ) : (
                        <table className="table">
                          <thead>
                            <tr>
                              <th>Group / Server</th>
                              <th>Platform</th>
                              <th>Chat / Guild ID</th>
                              <th>Status</th>
                            </tr>
                          </thead>
                          <tbody>
                            {groups.map((c) => (
                              <tr key={c.id}>
                                <td>{c.name}</td>
                                <td>{c.platform.toUpperCase()}</td>
                                <td className="mono">{c.platformCommunityId}</td>
                                <td>
                                  <span
                                    className={`badge ${
                                      c.isActive !== false
                                        ? 'badge-yes'
                                        : 'badge-warn'
                                    }`}
                                  >
                                    {c.isActive !== false ? 'Active' : 'Paused'}
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </section>

                    <section>
                      <h2 className="section-heading">
                        <Shield size={14} /> Users ({dmUsers.length})
                      </h2>
                      {dmUsers.length === 0 ? (
                        <div className="empty">No users yet.</div>
                      ) : (
                        <table className="table">
                          <thead>
                            <tr>
                              <th>User</th>
                              <th>Platform</th>
                              <th>User ID</th>
                              <th>Status</th>
                            </tr>
                          </thead>
                          <tbody>
                            {dmUsers.map((c) => (
                              <tr key={c.id}>
                                <td>{c.name.replace(/'s Space$/, '')}</td>
                                <td>{c.platform.toUpperCase()}</td>
                                <td className="mono">
                                  {c.platformCommunityId.replace(/^dm:/, '')}
                                </td>
                                <td>
                                  <span
                                    className={`badge ${
                                      c.isActive !== false
                                        ? 'badge-yes'
                                        : 'badge-warn'
                                    }`}
                                  >
                                    {c.isActive !== false ? 'Active' : 'Paused'}
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </section>
                  </>
                );
              })()}
            </div>
          )}

          {tab === 'admin-disputes' && owner.isPlatformAdmin && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
              <div className="notice-box">
                <div>
                  <strong>Protocol Arbiter Council:</strong> Community owners
                  cannot rule on their own disputed markets. Issue a binding
                  on-chain ruling below — overturning or cancelling
                  automatically refunds the disputer&apos;s bond and broadcasts
                  the final outcome to the community group.
                </div>
              </div>

              {adminDisputes.length === 0 ? (
                <div className="empty">
                  No active dispute cases right now. All community markets are
                  in good standing.
                </div>
              ) : (
                <div className="grid">
                  {adminDisputes.map((m) => (
                    <div className="card" key={m.id}>
                      <div className="badge-row">
                        <span className="badge mono">#{m.shortId}</span>
                        <span className="badge badge-no">DISPUTED</span>
                        {m.communityName && (
                          <span className="badge badge-info">
                            {m.communityName}
                          </span>
                        )}
                        {m.onchainPubkey && m.explorerUrl && (
                          <a
                            href={m.explorerUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="badge mono"
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 4,
                              color: 'var(--accent)',
                              textDecoration: 'none',
                            }}
                          >
                            PDA {m.onchainPubkey.slice(0, 4)}...
                            {m.onchainPubkey.slice(-4)}
                            <ExternalLink size={10} />
                          </a>
                        )}
                      </div>

                      <div className="question">{m.question}</div>

                      <div className="meta-row">
                        <span>Vol ${m.totalVolume.toLocaleString('en-US')}</span>
                        <span>Resolves {formatResolutionDate(m.closesAt)}</span>
                      </div>

                      <div
                        style={{
                          fontSize: 12,
                          color: 'var(--warn)',
                          background: 'var(--warn-bg)',
                          border: '1px solid var(--warn-border)',
                          borderRadius: 8,
                          padding: '8px 10px',
                        }}
                      >
                        Community Admin Proposed:{' '}
                        <strong>
                          {(m.proposedOutcome || 'N/A').toUpperCase()}
                        </strong>
                      </div>

                      <div
                        style={{
                          fontSize: 12,
                          color: 'var(--no)',
                          background: 'var(--no-bg)',
                          border: '1px solid var(--no-border)',
                          borderRadius: 8,
                          padding: '8px 10px',
                        }}
                      >
                        <strong>Dispute Reason:</strong>{' '}
                        {m.disputeReason || 'No reason provided'}
                      </div>

                      <div className="actions-row">
                        <button
                          className="btn btn-yes"
                          onClick={() =>
                            handleAdminRuleDispute(m.shortId, 'yes')
                          }
                        >
                          Rule YES
                        </button>
                        <button
                          className="btn btn-danger"
                          onClick={() =>
                            handleAdminRuleDispute(m.shortId, 'no')
                          }
                        >
                          Rule NO
                        </button>
                        <button
                          className="btn btn-warn"
                          onClick={() =>
                            handleAdminRuleDispute(m.shortId, 'cancel')
                          }
                        >
                          Cancel &amp; Refund
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </main>
      </div>

      {moderationModal && (
        <div
          className="modal-backdrop"
          onClick={() => setModerationModal(null)}
        >
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3 className="modal-title">
                {moderationModal.status === 'banned' ? (
                  <Ban size={16} color="var(--no)" />
                ) : (
                  <PauseCircle size={16} color="var(--warn)" />
                )}
                {moderationModal.status === 'banned'
                  ? 'Ban Community'
                  : 'Suspend Community'}
              </h3>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setModerationModal(null)}
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </div>

            <div className="modal-body">
              <div className="notice-box" style={{ gap: 4 }}>
                <div className="badge-row">
                  <span className="badge badge-info">
                    {moderationModal.community.platform.toUpperCase()}
                  </span>
                  <span className="badge mono">
                    {moderationModal.community.platformCommunityId}
                  </span>
                </div>
                <div
                  style={{
                    color: 'var(--text)',
                    fontWeight: 600,
                    fontSize: 13,
                    marginTop: 2,
                  }}
                >
                  {moderationModal.community.name}
                </div>
              </div>

              <div>
                <div
                  style={{
                    fontSize: 12,
                    fontWeight: 600,
                    marginBottom: 8,
                    color: 'var(--text-secondary)',
                  }}
                >
                  Quick reasons
                </div>
                <div className="controls">
                  {[
                    'Spam or abusive markets',
                    'Dishonest resolution / manipulation',
                    'Terms of service violation',
                  ].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      className="btn"
                      onClick={() =>
                        setModerationModal((prev) =>
                          prev ? { ...prev, reason: preset } : null,
                        )
                      }
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              <label
                style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
              >
                <span
                  style={{
                    fontSize: 12,
                    fontWeight: 600,
                    color: 'var(--text-secondary)',
                  }}
                >
                  Reason (shown to community owner & audit log)
                </span>
                <textarea
                  className="textarea"
                  placeholder="Enter moderation reason (optional)..."
                  value={moderationModal.reason}
                  onChange={(e) =>
                    setModerationModal((prev) =>
                      prev ? { ...prev, reason: e.target.value } : null,
                    )
                  }
                  maxLength={300}
                />
              </label>

              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                Trading, curating, proposals, and result broadcasts for this
                community will be blocked immediately until reinstated by a
                platform admin.
              </div>
            </div>

            <div className="modal-footer">
              <button
                type="button"
                className="btn"
                onClick={() => setModerationModal(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className={`btn ${
                  moderationModal.status === 'banned'
                    ? 'btn-danger'
                    : 'btn-warn'
                }`}
                onClick={() =>
                  executeModeration(
                    moderationModal.community,
                    moderationModal.status,
                    moderationModal.reason,
                  )
                }
              >
                {moderationModal.status === 'banned' ? (
                  <>
                    <Ban size={13} /> Confirm Ban
                  </>
                ) : (
                  <>
                    <PauseCircle size={13} /> Confirm Suspend
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {deleteProposalModal && (
        <div
          className="modal-backdrop"
          onClick={() => setDeleteProposalModal(null)}
        >
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3 className="modal-title">
                <Trash2 size={16} color="var(--no)" /> Delete Pending Proposal
              </h3>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setDeleteProposalModal(null)}
              >
                <X size={16} />
              </button>
            </div>
            <div className="modal-body">
              <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.5 }}>
                Remove{' '}
                <strong className="mono">
                  #{deleteProposalModal.proposal.shortId}
                </strong>
                : <strong>{deleteProposalModal.proposal.question}</strong>
              </p>
              <label
                style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
              >
                <span style={{ fontSize: 12, fontWeight: 600 }}>
                  Reason (broadcasted to your Telegram / Discord group)
                </span>
                <textarea
                  className="textarea"
                  placeholder="e.g. Duplicate question, unclear resolution criteria, or typo in date..."
                  value={deleteProposalModal.reason}
                  onChange={(e) =>
                    setDeleteProposalModal((prev) =>
                      prev ? { ...prev, reason: e.target.value } : null,
                    )
                  }
                />
              </label>
            </div>
            <div className="modal-footer">
              <button
                type="button"
                className="btn"
                onClick={() => setDeleteProposalModal(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={handleDeleteProposal}
              >
                <Trash2 size={13} /> Confirm Delete &amp; Broadcast
              </button>
            </div>
          </div>
        </div>
      )}

      {deleteCommunityModal && (
        <div
          className="modal-backdrop"
          onClick={() => setDeleteCommunityModal(null)}
        >
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3 className="modal-title">
                <Trash2 size={16} color="var(--no)" /> Delete Community
              </h3>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setDeleteCommunityModal(null)}
              >
                <X size={16} />
              </button>
            </div>
            <div className="modal-body">
              <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.5 }}>
                Are you sure you want to delete{' '}
                <strong>{deleteCommunityModal.name}</strong> (
                {deleteCommunityModal.platform.toUpperCase()})?
              </p>
              <p
                style={{
                  margin: 0,
                  fontSize: 12.5,
                  color: 'var(--text-muted)',
                  lineHeight: 1.5,
                }}
              >
                This removes the group from your dashboard, clears its curated
                market pins and pending proposals, and disconnects it from
                active battles. Existing trader positions and on-chain funds
                remain safe.
              </p>
            </div>
            <div className="modal-footer">
              <button
                type="button"
                className="btn"
                onClick={() => setDeleteCommunityModal(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => handleDeleteCommunity(deleteCommunityModal)}
              >
                <Trash2 size={13} /> Confirm Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className={`toast ${toast.isError ? 'error' : ''}`}>
          {toast.isError ? <AlertCircle size={15} /> : <CheckCircle2 size={15} />}
          <span>{toast.msg}</span>
          {toast.explorerUrl && (
            <a
              href={toast.explorerUrl}
              target="_blank"
              rel="noopener noreferrer"
              style={{
                color: 'var(--accent)',
                marginLeft: 8,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                fontSize: 12,
                textDecoration: 'underline',
              }}
            >
              Solscan <ExternalLink size={11} />
            </a>
          )}
        </div>
      )}
    </div>
  );
}
