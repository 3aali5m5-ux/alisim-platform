import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Ban,
  CheckCheck,
  CheckCircle2,
  Headphones,
  ImagePlus,
  Loader2,
  MessageCircle,
  Mic,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Shield,
  ShieldCheck,
  Smile,
  Square,
  Trash2,
  Volume2,
  X,
  Zap,
} from 'lucide-react';
import type {
  AppLanguage,
  ManagedUserAccount,
  SiteCmsConfig,
  SupportChatMessage,
  SupportConversation,
} from '../types';

interface SupportChatWidgetProps {
  lang: AppLanguage;
  isOpen: boolean;
  onClose: () => void;
  onUnreadChange?: (count: number) => void;
  authToken: string | null;
  user: ManagedUserAccount | null;
  cmsConfig: SiteCmsConfig;
  onNewAdminMessage?: (msg: SupportChatMessage) => void;
  onNewCustomerMessage?: (conv: SupportConversation, msg: SupportChatMessage) => void;
}

type AdminFilterTab = 'all' | 'unread' | 'open' | 'resolved' | 'banned';

const EMOJI_CATEGORIES: { id: string; label: string; icon: string; emojis: string[] }[] = [
  {
    id: 'faces',
    label: 'الوجوه',
    icon: '😊',
    emojis: [
      '😀', '😃', '😄', '😁', '😊', '🙂', '😉', '😍',
      '🥰', '😘', '😋', '😎', '🤩', '🥳', '😇', '🤗',
      '😂', '🤣', '😅', '😆', '🤔', '🤨', '😐', '😮',
      '😲', '🥺', '😢', '😭', '😤', '😠', '🤯', '😴',
    ],
  },
  {
    id: 'hands',
    label: 'القلوب والأيدي',
    icon: '❤️',
    emojis: [
      '👍', '👎', '👏', '🙌', '🤝', '🙏', '👌', '✌️',
      '🤞', '💪', '👋', '🫶', '🫡', '✍️', '☝️', '👇',
      '❤️', '🧡', '💛', '💚', '💙', '💜', '🤍', '🖤',
      '💖', '💝', '💔', '💯', '✨', '🔥', '🌟', '🎉',
    ],
  },
  {
    id: 'support',
    label: 'الدعم والمال',
    icon: '💳',
    emojis: [
      '📞', '📱', '💬', '📧', '📩', '📎', '📷', '🎙️',
      '💳', '💰', '💵', '💸', '💎', '🧾', '🎁', '🏆',
      '✅', '☑️', '❌', '⚠️', '❓', '❗', '⏳', '⌛',
      '🔒', '🔓', '🔑', '⚡', '🚀', '🔔', '🛠️', '⚙️',
    ],
  },
  {
    id: 'symbols',
    label: 'رموز وأعلام',
    icon: '🌍',
    emojis: [
      '🌍', '🌐', '📡', '📶', '🛰️', '🛡️', '📌', '📍',
      '📝', '📋', '🔍', '🔎', '⏰', '📅', '🎯', '💡',
      '🇸🇾', '🇹🇷', '🇸🇦', '🇦🇪', '🇪🇬', '🇯🇴', '🇮🇶', '🇱🇧',
      '🇶🇦', '🇰🇼', '🇴🇲', '🇲🇦', '🇺🇸', '🇬🇧', '🇩🇪', '🇫🇷',
    ],
  },
];

const QUICK_REPLIES = [
  {
    id: 'welcome',
    label: 'جاري المتابعة',
    text: 'مرحباً بك، تم استلام رسالتك وجاري مراجعة طلبك فوراً.',
  },
  {
    id: 'topup',
    label: 'تأكيد شحن',
    text: 'تم شحن رصيدك بنجاح وتحديث المحفظة. يمكنك استخدام الرصيد الآن ✓',
  },
  {
    id: 'receipt',
    label: 'طلب إشعار',
    text: 'يرجى إرسال صورة إشعار التحويل أو رقم العملية لمراجعته وتأكيده مباشرة.',
  },
  {
    id: 'resolved',
    label: 'إغلاق بلطف',
    text: 'يسعدنا دائماً خدمتك! في حال احتجت أي مساعدة إضافية لا تتردد بالتواصل معنا.',
  },
];

function dedupeMessages(messages: SupportChatMessage[]): SupportChatMessage[] {
  const byId = new Map<string, SupportChatMessage>();
  for (const m of messages) {
    if (!m?.id) continue;
    byId.set(m.id, m);
  }
  return Array.from(byId.values()).sort(
    (a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0)
  );
}

function mergeMessages(
  baseList: SupportChatMessage[] | undefined,
  extraList: SupportChatMessage[] | undefined
): SupportChatMessage[] {
  return dedupeMessages([...(baseList || []), ...(extraList || [])]);
}

function formatMessageTime(ts: number, lang: AppLanguage): string {
  const locale = lang === 'tr' ? 'tr-TR' : lang === 'en' ? 'en-US' : 'ar-EG';
  return new Date(ts).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
}

function formatShortRelative(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'الآن';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `منذ ${diffMin} د`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `منذ ${diffHr} س`;
  const diffDays = Math.floor(diffHr / 24);
  return `منذ ${diffDays} ي`;
}

function getLastMessagePreview(conv: SupportConversation): string {
  const last = conv.messages[conv.messages.length - 1];
  if (!last) return 'لا توجد رسائل بعد';
  if (last.type === 'image') return '📷 صورة مرفقة';
  if (last.type === 'audio') return '🎙️ رسالة صوتية';
  return last.text || 'رسالة جديدة';
}

export const SupportChatWidget: React.FC<SupportChatWidgetProps> = ({
  lang,
  isOpen,
  onClose,
  onUnreadChange,
  authToken,
  user,
  cmsConfig,
  onNewAdminMessage,
  onNewCustomerMessage,
}) => {
  const isStaff = user?.role === 'ADMIN' || user?.role === 'MODERATOR';
  const isAdmin = user?.role === 'ADMIN';

  // Customer state
  const [conversation, setConversation] = useState<SupportConversation | null>(null);

  // Staff full-control state
  const [adminConversations, setAdminConversations] = useState<SupportConversation[]>([]);
  const [selectedConvId, setSelectedConvId] = useState<string | null>(null);
  const [adminSearch, setAdminSearch] = useState<string>('');
  const [adminFilter, setAdminFilter] = useState<AdminFilterTab>('all');
  const [mobileShowThread, setMobileShowThread] = useState<boolean>(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmBanId, setConfirmBanId] = useState<string | null>(null);
  const [banReasonInput, setBanReasonInput] = useState<string>('');
  const [updatingStatusId, setUpdatingStatusId] = useState<string | null>(null);
  const [updatingBanId, setUpdatingBanId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [showQuickReplies, setShowQuickReplies] = useState<boolean>(false);

  // Shared composer & realtime state
  const [inputText, setInputText] = useState<string>('');
  const [showEmojis, setShowEmojis] = useState<boolean>(false);
  const [activeEmojiCat, setActiveEmojiCat] = useState<string>('faces');
  const [sending, setSending] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(false);
  const [wsConnected, setWsConnected] = useState<boolean>(false);
  const [recording, setRecording] = useState<boolean>(false);
  const [recordSeconds, setRecordSeconds] = useState<number>(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [previewImage, setPreviewImage] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);

  // Refs to avoid stale closures in WS / polling callbacks
  const isOpenRef = useRef<boolean>(isOpen);
  isOpenRef.current = isOpen;
  const selectedConvIdRef = useRef<string | null>(selectedConvId);
  selectedConvIdRef.current = selectedConvId;
  const seenMessageIdsRef = useRef<Set<string>>(new Set());
  const initializedRef = useRef<boolean>(false);
  const onNewAdminMessageRef = useRef(onNewAdminMessage);
  onNewAdminMessageRef.current = onNewAdminMessage;
  const onNewCustomerMessageRef = useRef(onNewCustomerMessage);
  onNewCustomerMessageRef.current = onNewCustomerMessage;

  const activeAdminConv = useMemo(
    () => adminConversations.find((c) => c.id === selectedConvId) || null,
    [adminConversations, selectedConvId]
  );

  // Sync authoritative unread badge to parent header button
  useEffect(() => {
    if (!user) {
      onUnreadChange?.(0);
      return;
    }
    if (isStaff) {
      const total = adminConversations.reduce((sum, c) => sum + Number(c.unreadForAdmin || 0), 0);
      onUnreadChange?.(total);
    } else {
      onUnreadChange?.(Number(conversation?.unreadForUser || 0));
    }
  }, [isStaff, adminConversations, conversation?.unreadForUser, onUnreadChange, user]);

  // Mark customer conversation read on server
  const markCustomerRead = useCallback(async () => {
    if (!authToken || isStaff) return;
    setConversation((prev) => (prev ? { ...prev, unreadForUser: 0 } : prev));
    try {
      await fetch('/api/support/read', {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      });
    } catch {
      // Non-blocking
    }
  }, [authToken, isStaff]);

  // Mark specific conversation read as staff
  const markAdminConvRead = useCallback(
    async (convId: string) => {
      if (!authToken || !isStaff || !convId) return;
      setAdminConversations((prev) =>
        prev.map((c) => (c.id === convId ? { ...c, unreadForAdmin: 0 } : c))
      );
      try {
        await fetch('/api/support/admin/read', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({ conversationId: convId }),
        });
      } catch {
        // Non-blocking
      }
    },
    [authToken, isStaff]
  );

  // Notify helper (deduplicated across WS + fallback poll)
  const triggerIncomingAlert = useCallback(
    (conv: SupportConversation, msg: SupportChatMessage) => {
      if (!msg?.id || seenMessageIdsRef.current.has(msg.id)) return;
      seenMessageIdsRef.current.add(msg.id);
      if (!initializedRef.current) return;
      if (msg.senderId === user?.id) return;

      if (isStaff) {
        if (msg.senderRole !== 'ADMIN' && msg.senderRole !== 'MODERATOR') {
          onNewCustomerMessageRef.current?.(conv, msg);
        }
      } else {
        if (msg.senderRole === 'ADMIN' || msg.senderRole === 'MODERATOR') {
          onNewAdminMessageRef.current?.(msg);
        }
      }
    },
    [isStaff, user?.id]
  );

  // Fetch state from server (used on mount, reconnect, manual refresh, and fallback poll)
  const syncFromServer = useCallback(
    async (options?: { silent?: boolean; markReadIfOpen?: boolean }) => {
      if (!authToken || !user) return;
      if (!options?.silent) setLoading(true);
      try {
        if (isStaff) {
          const res = await fetch('/api/support/admin/conversations', {
            headers: { Authorization: `Bearer ${authToken}` },
          });
          if (!res.ok) return;
          const data = await res.json();
          const list: SupportConversation[] = Array.isArray(data.conversations)
            ? data.conversations.map((c: SupportConversation) => ({
                ...c,
                messages: dedupeMessages(c.messages || []),
              }))
            : [];

          // Detect newly arrived customer messages for polling fallback notifications
          for (const conv of list) {
            for (const m of conv.messages) {
              if (!seenMessageIdsRef.current.has(m.id)) {
                if (initializedRef.current) {
                  triggerIncomingAlert(conv, m);
                } else {
                  seenMessageIdsRef.current.add(m.id);
                }
              }
            }
          }
          initializedRef.current = true;

          setAdminConversations(list);
          if (!selectedConvIdRef.current && list.length > 0) {
            setSelectedConvId(list[0].id);
          } else if (
            selectedConvIdRef.current &&
            !list.some((c) => c.id === selectedConvIdRef.current)
          ) {
            setSelectedConvId(list[0]?.id || null);
          }
        } else {
          const shouldMark = Boolean(options?.markReadIfOpen && isOpenRef.current);
          const res = await fetch(
            `/api/support/my-conversation${shouldMark ? '?markRead=1' : ''}`,
            {
              headers: { Authorization: `Bearer ${authToken}` },
            }
          );
          if (!res.ok) return;
          const data = await res.json();
          if (data.conversation) {
            const nextConv: SupportConversation = {
              ...data.conversation,
              messages: dedupeMessages(data.conversation.messages || []),
            };
            for (const m of nextConv.messages) {
              if (!seenMessageIdsRef.current.has(m.id)) {
                if (initializedRef.current) {
                  triggerIncomingAlert(nextConv, m);
                } else {
                  seenMessageIdsRef.current.add(m.id);
                }
              }
            }
            initializedRef.current = true;
            setConversation(nextConv);
          }
        }
      } catch {
        // Ignore transient network errors
      } finally {
        if (!options?.silent) setLoading(false);
      }
    },
    [authToken, user, isStaff, triggerIncomingAlert]
  );

  // Initial load + reset when user changes
  useEffect(() => {
    seenMessageIdsRef.current.clear();
    initializedRef.current = false;
    setConversation(null);
    setAdminConversations([]);
    setSelectedConvId(null);
    setConfirmDeleteId(null);
    if (authToken && user) {
      void syncFromServer({ silent: false, markReadIfOpen: isOpen });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authToken, user?.id, isStaff]);

  // Mark read immediately when opening drawer or switching selected conversation
  useEffect(() => {
    if (!isOpen || !authToken || !user) return;
    if (isStaff) {
      if (selectedConvId) {
        const target = adminConversations.find((c) => c.id === selectedConvId);
        if (target && target.unreadForAdmin > 0) {
          void markAdminConvRead(selectedConvId);
        }
      }
    } else if (conversation && conversation.unreadForUser > 0) {
      void markCustomerRead();
    }
  }, [
    isOpen,
    authToken,
    user,
    isStaff,
    selectedConvId,
    adminConversations,
    conversation,
    markAdminConvRead,
    markCustomerRead,
  ]);

  // Real-Time WebSocket with auto-reconnect + ping/pong heartbeat + state re-sync
  useEffect(() => {
    if (!authToken || !user) return;
    // On static hosts (e.g., custom domains like alisim.sbs or github.io), WebSocket server is not hosted on the same origin -> use smart fallback polling
    const host =
      typeof window !== 'undefined' ? window.location.hostname.toLowerCase() : '';
    const isExpressBackendHost =
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '[::1]' ||
      host.endsWith('.run.app');
    const isStaticHost = Boolean(host) && !isExpressBackendHost;
    if (isStaticHost) {
      setWsConnected(false);
      return;
    }

    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let heartbeatTimer: number | null = null;
    let closedByCleanup = false;
    let retryAttempt = 0;

    const connect = () => {
      if (closedByCleanup) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws/support?token=${encodeURIComponent(
        authToken
      )}`;

      try {
        ws = new WebSocket(wsUrl);
      } catch {
        setWsConnected(false);
        return;
      }

      ws.onopen = () => {
        retryAttempt = 0;
        setWsConnected(true);
        // Re-sync state upon every (re)connect so zero messages are ever missed
        void syncFromServer({ silent: true, markReadIfOpen: isOpenRef.current });

        if (heartbeatTimer) window.clearInterval(heartbeatTimer);
        heartbeatTimer = window.setInterval(() => {
          if (ws && ws.readyState === WebSocket.OPEN) {
            try {
              ws.send(JSON.stringify({ type: 'ping' }));
            } catch {
              // Ignore
            }
          }
        }, 25000);
      };

      ws.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data);
          if (!payload || payload.type === 'pong' || payload.type === 'ws:ready') return;

          if (payload.type === 'chat:message' && payload.message) {
            const incomingMsg: SupportChatMessage = payload.message;
            const incomingConv: SupportConversation | undefined = payload.conversation;

            if (isStaff) {
              setAdminConversations((prev) => {
                const idx = prev.findIndex((c) => c.id === payload.conversationId);
                const existingLocal = idx >= 0 ? prev[idx] : undefined;
                let updatedConv: SupportConversation;
                if (incomingConv) {
                  updatedConv = {
                    ...incomingConv,
                    messages: mergeMessages(existingLocal?.messages, [
                      ...(incomingConv.messages || []),
                      incomingMsg,
                    ]),
                  };
                } else if (existingLocal) {
                  updatedConv = {
                    ...existingLocal,
                    updatedAt: incomingMsg.createdAt || Date.now(),
                    messages: mergeMessages(existingLocal.messages, [incomingMsg]),
                  };
                } else {
                  return prev;
                }

                // If staff is currently viewing this conversation while drawer is open, keep it read
                const viewingThis =
                  isOpenRef.current && selectedConvIdRef.current === updatedConv.id;
                if (viewingThis && updatedConv.unreadForAdmin > 0) {
                  updatedConv = { ...updatedConv, unreadForAdmin: 0 };
                  void markAdminConvRead(updatedConv.id);
                }

                const next = prev.filter((c) => c.id !== updatedConv.id);
                return [updatedConv, ...next].sort((a, b) => b.updatedAt - a.updatedAt);
              });

              if (incomingConv) {
                triggerIncomingAlert(incomingConv, incomingMsg);
              }
            } else {
              const targetConvId = `conv-${user.id}`;
              if (payload.conversationId !== targetConvId) return;
              const isFromStaff =
                incomingMsg.senderRole === 'ADMIN' || incomingMsg.senderRole === 'MODERATOR';

              setConversation((prev) => {
                const base = incomingConv || prev;
                if (!base) return prev;
                const mergedMessages = mergeMessages(prev?.messages, [
                  ...(incomingConv?.messages || []),
                  incomingMsg,
                ]);
                const nextUnread =
                  isOpenRef.current
                    ? 0
                    : isFromStaff
                    ? Math.max(Number(incomingConv?.unreadForUser || 0), (prev?.unreadForUser || 0) + 1)
                    : Number(incomingConv?.unreadForUser || 0);
                return {
                  ...base,
                  messages: mergedMessages,
                  unreadForUser: nextUnread,
                  updatedAt: incomingMsg.createdAt || Date.now(),
                };
              });

              if (isFromStaff) {
                if (isOpenRef.current) {
                  void markCustomerRead();
                }
                if (incomingConv) {
                  triggerIncomingAlert(incomingConv, incomingMsg);
                }
              }
            }
          } else if (payload.type === 'chat:status' && payload.conversationId) {
            if (isStaff) {
              setAdminConversations((prev) =>
                prev.map((c) =>
                  c.id === payload.conversationId ? { ...c, status: payload.status } : c
                )
              );
            } else {
              setConversation((prev) =>
                prev && prev.id === payload.conversationId
                  ? { ...prev, status: payload.status }
                  : prev
              );
            }
          } else if (payload.type === 'chat:read' && payload.conversationId) {
            if (isStaff) {
              setAdminConversations((prev) =>
                prev.map((c) =>
                  c.id === payload.conversationId
                    ? {
                        ...c,
                        unreadForAdmin:
                          typeof payload.unreadForAdmin === 'number'
                            ? payload.unreadForAdmin
                            : c.unreadForAdmin,
                        unreadForUser:
                          typeof payload.unreadForUser === 'number'
                            ? payload.unreadForUser
                            : c.unreadForUser,
                      }
                    : c
                )
              );
            } else {
              setConversation((prev) =>
                prev && prev.id === payload.conversationId
                  ? {
                      ...prev,
                      unreadForUser:
                        typeof payload.unreadForUser === 'number'
                          ? payload.unreadForUser
                          : prev.unreadForUser,
                    }
                  : prev
              );
            }
          } else if (payload.type === 'chat:ban' && payload.conversationId) {
            if (isStaff) {
              setAdminConversations((prev) =>
                prev.map((c) =>
                  c.id === payload.conversationId
                    ? {
                        ...c,
                        chatBanned: Boolean(payload.chatBanned),
                        chatBanReason: payload.chatBanReason || undefined,
                      }
                    : c
                )
              );
            } else {
              setConversation((prev) =>
                prev && prev.id === payload.conversationId
                  ? {
                      ...prev,
                      chatBanned: Boolean(payload.chatBanned),
                      chatBanReason: payload.chatBanReason || undefined,
                    }
                  : prev
              );
            }
          } else if (payload.type === 'chat:deleted' && payload.conversationId) {
            if (isStaff) {
              setAdminConversations((prev) => prev.filter((c) => c.id !== payload.conversationId));
              if (selectedConvIdRef.current === payload.conversationId) {
                setSelectedConvId(null);
              }
            } else {
              void syncFromServer({ silent: true });
            }
          }
        } catch {
          // Ignore malformed WS payloads
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        if (heartbeatTimer) {
          window.clearInterval(heartbeatTimer);
          heartbeatTimer = null;
        }
        if (closedByCleanup) return;
        const delayMs = Math.min(20000, 1500 * Math.pow(2, retryAttempt));
        retryAttempt += 1;
        reconnectTimer = window.setTimeout(connect, delayMs);
      };

      ws.onerror = () => {
        try {
          ws?.close();
        } catch {
          // Ignore
        }
      };
    };

    connect();

    return () => {
      closedByCleanup = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (heartbeatTimer) window.clearInterval(heartbeatTimer);
      if (ws) {
        try {
          ws.close();
        } catch {
          // Ignore
        }
      }
    };
  }, [authToken, user, isStaff, markAdminConvRead, markCustomerRead, syncFromServer, triggerIncomingAlert]);

  // Resilient Fallback Polling when WebSocket is disconnected (e.g. GitHub Pages -> Supabase Edge)
  useEffect(() => {
    if (!authToken || !user) return;
    if (wsConnected) return;

    const intervalMs = isOpen ? 2800 : 7500;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      void syncFromServer({ silent: true, markReadIfOpen: isOpenRef.current });
    }, intervalMs);

    const onVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        void syncFromServer({ silent: true, markReadIfOpen: isOpenRef.current });
      }
    };
    window.addEventListener('focus', onVisibilityOrFocus);
    document.addEventListener('visibilitychange', onVisibilityOrFocus);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onVisibilityOrFocus);
      document.removeEventListener('visibilitychange', onVisibilityOrFocus);
    };
  }, [authToken, user, wsConnected, isOpen, syncFromServer]);

  // Scroll to newest message when opening or receiving messages
  const activeMessages = isStaff ? activeAdminConv?.messages || [] : conversation?.messages || [];
  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [activeMessages.length, isOpen, selectedConvId]);

  const sendPayload = async (body: {
    type: 'text' | 'image' | 'audio';
    text?: string;
    mediaDataUrl?: string;
    audioDurationSec?: number;
  }) => {
    if (!authToken || sending) return;
    if (isStaff && !selectedConvId) return;

    setSending(true);
    setErrorMsg(null);
    try {
      const payloadBody: Record<string, unknown> = { ...body };
      if (isStaff && selectedConvId) {
        payloadBody.conversationId = selectedConvId;
        if (isAdmin && cmsConfig.supportAdminDisplayName) {
          payloadBody.adminDisplayName = cmsConfig.supportAdminDisplayName;
        }
      }

      const res = await fetch('/api/support/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify(payloadBody),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data?.chatBanned) {
          setConversation((prev) =>
            prev
              ? {
                  ...prev,
                  chatBanned: true,
                  chatBanReason: data.chatBanReason || prev.chatBanReason,
                }
              : prev
          );
        }
        setErrorMsg(data.error || 'تعذر إرسال الرسالة.');
        return;
      }

      if (data.message?.id) {
        seenMessageIdsRef.current.add(data.message.id);
      }

      if (data.conversation) {
        const incomingConv: SupportConversation = data.conversation;
        if (isStaff) {
          setAdminConversations((prev) => {
            const existingLocal = prev.find((c) => c.id === incomingConv.id);
            const mergedConv: SupportConversation = {
              ...incomingConv,
              messages: mergeMessages(existingLocal?.messages, incomingConv.messages),
            };
            return [mergedConv, ...prev.filter((c) => c.id !== mergedConv.id)].sort(
              (a, b) => b.updatedAt - a.updatedAt
            );
          });
        } else {
          setConversation((prev) => ({
            ...incomingConv,
            messages: mergeMessages(prev?.messages, incomingConv.messages),
          }));
        }
      }

      setInputText('');
      setShowEmojis(false);
      setShowQuickReplies(false);
    } catch {
      setErrorMsg('فشل الاتصال بالخادم، حاول مجدداً.');
    } finally {
      setSending(false);
    }
  };

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inputText.trim();
    if (!trimmed) return;
    await sendPayload({ type: 'text', text: trimmed });
  };

  const handleImagePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setErrorMsg('حجم الصورة يجب أن لا يتجاوز 2 ميغابايت.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      if (dataUrl) {
        void sendPayload({ type: 'image', mediaDataUrl: dataUrl });
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const startVoiceRecording = async () => {
    setErrorMsg(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : MediaRecorder.isTypeSupported('audio/mp4')
        ? 'audio/mp4'
        : '';
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      audioChunksRef.current = [];
      let secondsElapsed = 0;
      setRecordSeconds(0);

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };

      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        if (recordTimerRef.current) {
          window.clearInterval(recordTimerRef.current);
          recordTimerRef.current = null;
        }
        const blob = new Blob(audioChunksRef.current, {
          type: recorder.mimeType || 'audio/webm',
        });
        if (blob.size < 400) return;
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = String(reader.result || '');
          if (dataUrl) {
            void sendPayload({
              type: 'audio',
              mediaDataUrl: dataUrl,
              audioDurationSec: Math.max(1, secondsElapsed),
            });
          }
        };
        reader.readAsDataURL(blob);
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      recordTimerRef.current = window.setInterval(() => {
        secondsElapsed += 1;
        setRecordSeconds(secondsElapsed);
        if (secondsElapsed >= 60) {
          recorder.stop();
          setRecording(false);
        }
      }, 1000);
    } catch {
      setErrorMsg('يرجى السماح بصلاحية الميكروفون لإرسال رسالة صوتية.');
    }
  };

  const stopVoiceRecording = () => {
    if (mediaRecorderRef.current && recording) {
      mediaRecorderRef.current.stop();
      setRecording(false);
    }
  };

  const handleToggleConvStatus = async (conv: SupportConversation) => {
    if (!authToken || !isStaff) return;
    const nextStatus = conv.status === 'RESOLVED' ? 'OPEN' : 'RESOLVED';
    setUpdatingStatusId(conv.id);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/support/admin/status', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ conversationId: conv.id, status: nextStatus }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setErrorMsg(d.error || 'تعذر تحديث حالة المحادثة.');
        return;
      }
      setAdminConversations((prev) =>
        prev.map((c) => (c.id === conv.id ? { ...c, status: nextStatus, unreadForAdmin: 0 } : c))
      );
    } catch {
      setErrorMsg('تعذر تحديث حالة المحادثة.');
    } finally {
      setUpdatingStatusId(null);
    }
  };

  const handleDeleteConversation = async (convId: string) => {
    if (!authToken || !isAdmin) return;
    setDeletingId(convId);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/support/admin/${encodeURIComponent(convId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setErrorMsg(d.error || 'تعذر حذف المحادثة.');
        return;
      }
      setAdminConversations((prev) => {
        const remaining = prev.filter((c) => c.id !== convId);
        if (selectedConvId === convId) {
          setSelectedConvId(remaining[0]?.id || null);
          setMobileShowThread(false);
        }
        return remaining;
      });
      setConfirmDeleteId(null);
    } catch {
      setErrorMsg('تعذر حذف المحادثة.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleToggleChatBan = async (
    conv: SupportConversation,
    banned: boolean,
    reason?: string
  ) => {
    if (!authToken || !isAdmin) return;
    setUpdatingBanId(conv.id);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/support/admin/ban', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          conversationId: conv.id,
          userId: conv.userId,
          banned,
          reason: banned ? (reason || '').trim() || undefined : undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data.error || 'تعذر تحديث حالة الحظر.');
        return;
      }
      setAdminConversations((prev) =>
        prev.map((c) =>
          c.id === conv.id
            ? {
                ...c,
                chatBanned: Boolean(data.chatBanned),
                chatBanReason: data.chatBanReason || undefined,
              }
            : c
        )
      );
      setConfirmBanId(null);
      setBanReasonInput('');
    } catch {
      setErrorMsg('تعذر تحديث حالة الحظر.');
    } finally {
      setUpdatingBanId(null);
    }
  };

  // Filtered conversations & counts for Admin Desk
  const adminCounts = useMemo(() => {
    let unread = 0;
    let open = 0;
    let resolved = 0;
    let banned = 0;
    let totalUnreadMsgs = 0;
    for (const c of adminConversations) {
      if (c.unreadForAdmin > 0) unread += 1;
      if (c.status === 'RESOLVED') resolved += 1;
      else open += 1;
      if (c.chatBanned) banned += 1;
      totalUnreadMsgs += Number(c.unreadForAdmin || 0);
    }
    return {
      all: adminConversations.length,
      unread,
      open,
      resolved,
      banned,
      totalUnreadMsgs,
    };
  }, [adminConversations]);

  const filteredAdminConvs = useMemo(() => {
    const q = adminSearch.trim().toLowerCase();
    return adminConversations.filter((c) => {
      if (adminFilter === 'unread' && c.unreadForAdmin <= 0) return false;
      if (adminFilter === 'open' && c.status === 'RESOLVED') return false;
      if (adminFilter === 'resolved' && c.status !== 'RESOLVED') return false;
      if (adminFilter === 'banned' && !c.chatBanned) return false;
      if (!q) return true;
      const hay = [
        c.userName,
        c.userEmail,
        ...c.messages.slice(-5).map((m) => m.text || ''),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [adminConversations, adminFilter, adminSearch]);

  if (!user || !authToken || cmsConfig.supportChatEnabled === false) return null;
  if (!isOpen) return null;

  const renderMessageStream = (messages: SupportChatMessage[], forStaff: boolean) => (
    <div className="support-chat-body flex-1 overflow-y-auto p-3.5 space-y-3 bg-[#060911]">
      {loading && messages.length === 0 ? (
        <div className="h-full flex flex-col items-center justify-center gap-2 text-slate-400">
          <Loader2 className="w-5 h-5 animate-spin text-cyan-400" />
          <span className="text-xs font-semibold">جاري تحميل المحادثة...</span>
        </div>
      ) : messages.length === 0 ? (
        <div className="h-full flex flex-col items-center justify-center gap-2 text-slate-400 text-center px-4">
          <MessageCircle className="w-8 h-8 opacity-40" />
          <p className="text-xs font-bold">لا توجد رسائل في هذه المحادثة بعد</p>
        </div>
      ) : (
        messages.map((msg) => {
          const isMsgFromStaff =
            msg.senderRole === 'ADMIN' || msg.senderRole === 'MODERATOR';
          const isMine = forStaff ? isMsgFromStaff : !isMsgFromStaff;
          const isMsgAdmin = msg.senderRole === 'ADMIN';
          const isMsgMod = msg.senderRole === 'MODERATOR';

          return (
            <div
              key={msg.id}
              className={`flex flex-col ${isMine ? 'items-start' : 'items-end'}`}
            >
              <div className="flex items-center gap-1.5 mb-1 px-1">
                {isMsgAdmin && (
                  <span className="px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/35 text-[9px] font-black text-amber-300">
                    المدير العام
                  </span>
                )}
                {isMsgMod && (
                  <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/35 text-[9px] font-black text-emerald-300">
                    مشرف
                  </span>
                )}
                <span className="text-[10px] font-bold text-slate-400">{msg.senderName}</span>
                <span className="text-[9px] text-slate-500 font-mono tabular-nums">
                  {formatMessageTime(msg.createdAt, lang)}
                </span>
              </div>

              <div
                className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed shadow-xs ${
                  isMine
                    ? 'bg-gradient-to-l from-indigo-600 to-cyan-600 text-white rounded-tr-sm btn-solid-white'
                    : isMsgAdmin
                    ? 'bg-amber-500/10 border border-amber-400/35 text-slate-100 rounded-tl-sm'
                    : isMsgMod
                    ? 'bg-emerald-500/10 border border-emerald-400/35 text-slate-100 rounded-tl-sm'
                    : 'bg-[#0D1322] border border-white/10 text-slate-100 rounded-tl-sm'
                }`}
              >
                {msg.type === 'text' && (
                  <p className="whitespace-pre-wrap break-words">{msg.text}</p>
                )}

                {msg.type === 'image' && msg.mediaDataUrl && (
                  <button
                    type="button"
                    onClick={() => setPreviewImage(msg.mediaDataUrl || null)}
                    className="block rounded-xl overflow-hidden cursor-zoom-in"
                  >
                    <img
                      src={msg.mediaDataUrl}
                      alt="مرفق"
                      className="max-h-52 w-auto rounded-lg object-cover"
                    />
                  </button>
                )}

                {msg.type === 'audio' && msg.mediaDataUrl && (
                  <div className="flex items-center gap-2 min-w-[205px]">
                    <Volume2 className="w-4 h-4 shrink-0" />
                    <audio controls src={msg.mediaDataUrl} className="h-8 w-full max-w-[220px]" />
                    {msg.audioDurationSec && (
                      <span className="text-[10px] font-mono tabular-nums opacity-85 shrink-0">
                        {msg.audioDurationSec}s
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })
      )}
      <div ref={messagesEndRef} />
    </div>
  );

  const renderComposer = (disabled?: boolean) => (
    <>
      {errorMsg && (
        <div className="px-3.5 py-2 bg-rose-500/15 border-t border-rose-500/30 text-[11px] font-semibold text-rose-300 flex items-center justify-between gap-2">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Quick Replies Bar (Staff only) */}
      {isStaff && showQuickReplies && !disabled && (
        <div className="px-3 py-2 bg-[#0A0F1C] border-t border-white/10 flex flex-wrap gap-1.5">
          {QUICK_REPLIES.map((qr) => (
            <button
              key={qr.id}
              type="button"
              disabled={sending}
              onClick={() => void sendPayload({ type: 'text', text: qr.text })}
              className="px-2.5 py-1 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-400/30 text-[11px] font-bold text-indigo-300 transition-colors cursor-pointer"
            >
              {qr.label}
            </button>
          ))}
        </div>
      )}

      {/* Categorized Rich Emoji Picker (128 Emojis) */}
      {showEmojis && !disabled && (
        <div className="bg-[#0A0F1C] border-t border-white/10">
          <div className="px-2.5 pt-2 pb-1.5 flex items-center gap-1 border-b border-white/10 overflow-x-auto">
            {EMOJI_CATEGORIES.map((cat) => {
              const active = activeEmojiCat === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setActiveEmojiCat(cat.id)}
                  className={`px-2 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active
                      ? 'bg-indigo-600 text-white btn-solid-white'
                      : 'bg-white/5 text-slate-300 hover:bg-white/10'
                  }`}
                >
                  <span>{cat.icon}</span>
                  <span>{cat.label}</span>
                </button>
              );
            })}
          </div>
          <div className="px-2.5 py-2 grid grid-cols-8 gap-1 max-h-36 overflow-y-auto">
            {(
              EMOJI_CATEGORIES.find((c) => c.id === activeEmojiCat) || EMOJI_CATEGORIES[0]
            ).emojis.map((em) => (
              <button
                key={em}
                type="button"
                onClick={() => setInputText((prev) => prev + em)}
                className="h-8 rounded-lg hover:bg-white/10 active:scale-90 text-base flex items-center justify-center transition-transform cursor-pointer"
              >
                {em}
              </button>
            ))}
          </div>
        </div>
      )}

      <form
        onSubmit={handleSendText}
        className="support-chat-footer p-2.5 bg-[#0A0F1C] border-t border-white/10 flex items-center gap-1.5"
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          onChange={handleImagePick}
          className="hidden"
        />

        {isStaff && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              setShowQuickReplies((v) => !v);
              setShowEmojis(false);
            }}
            className={`w-8 h-8 rounded-xl border flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-40 ${
              showQuickReplies
                ? 'bg-amber-500/20 border-amber-400/50 text-amber-300'
                : 'bg-white/5 hover:bg-white/10 border-white/10 text-slate-300'
            }`}
            title="ردود سريعة جاهزة"
          >
            <Zap className="w-4 h-4" />
          </button>
        )}

        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            setShowEmojis((v) => !v);
            setShowQuickReplies(false);
          }}
          className="w-8 h-8 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-40"
          title="إيموجي"
        >
          <Smile className="w-4 h-4" />
        </button>

        <button
          type="button"
          disabled={disabled || sending}
          onClick={() => fileInputRef.current?.click()}
          className="w-8 h-8 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-40"
          title="إرفاق صورة"
        >
          <ImagePlus className="w-4 h-4" />
        </button>

        {recording ? (
          <button
            type="button"
            onClick={stopVoiceRecording}
            className="flex-1 h-9 px-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-extrabold flex items-center justify-between gap-2 cursor-pointer btn-solid-white"
          >
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
              <span>جاري التسجيل...</span>
            </span>
            <span className="font-mono tabular-nums flex items-center gap-1">
              {recordSeconds}s <Square className="w-3 h-3 fill-white" />
            </span>
          </button>
        ) : (
          <>
            <input
              type="text"
              value={inputText}
              disabled={disabled || sending}
              onChange={(e) => setInputText(e.target.value)}
              placeholder={
                isStaff
                  ? 'اكتب رد الإدارة أو اختر رداً سريعاً...'
                  : 'اكتب رسالتك للدعم الفني...'
              }
              className="flex-1 min-w-0 h-9 px-3 rounded-xl bg-[#060911] border border-white/10 text-xs text-white focus:outline-none focus:border-cyan-400 disabled:opacity-40"
            />
            {inputText.trim() ? (
              <button
                type="submit"
                disabled={disabled || sending}
                className="w-9 h-9 rounded-xl bg-gradient-to-l from-indigo-600 to-cyan-600 hover:from-indigo-500 hover:to-cyan-500 text-white flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-50 btn-solid-white"
                title="إرسال"
              >
                {sending ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
              </button>
            ) : (
              <button
                type="button"
                disabled={disabled || sending}
                onClick={startVoiceRecording}
                className="w-9 h-9 rounded-xl bg-white/5 hover:bg-cyan-500/20 border border-white/10 text-cyan-300 flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-40"
                title="تسجيل رسالة صوتية"
              >
                <Mic className="w-4 h-4" />
              </button>
            )}
          </>
        )}
      </form>
    </>
  );

  // ============================================================================
  // ADMIN / MODERATOR FULL-CONTROL SUPPORT DESK DRAWER
  // ============================================================================
  if (isStaff) {
    return (
      <>
        <div
          className="fixed bottom-16 lg:bottom-5 left-2 right-2 sm:left-5 sm:right-auto sm:w-[780px] max-w-[96vw] h-[610px] max-h-[85vh] z-50 rounded-2xl dropdown-solid border border-amber-400/35 shadow-2xl flex flex-col overflow-hidden"
          dir="rtl"
        >
          {/* Executive Admin Support Desk Header (Light & Dark Mode Harmonized) */}
          <div className="support-chat-header-admin px-4 py-3 bg-gradient-to-l from-amber-950/85 via-[#0C1324] to-indigo-950 border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-amber-500 to-indigo-600 text-white flex items-center justify-center shrink-0 shadow-sm btn-solid-white">
                {isAdmin ? <Shield className="w-4 h-4" /> : <ShieldCheck className="w-4 h-4" />}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs sm:text-sm font-black text-white truncate">
                    {isAdmin
                      ? 'مركز تحكم الدعم الفني — الإدارة'
                      : 'مركز تحكم الدعم الفني — الإشراف'}
                  </span>
                  {adminCounts.totalUnreadMsgs > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-amber-400 text-slate-950 text-[10px] font-black font-mono tabular-nums">
                      {adminCounts.totalUnreadMsgs} جديد
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5 text-[10px] font-semibold text-slate-300 mt-0.5">
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      wsConnected ? 'bg-emerald-400' : 'bg-cyan-400'
                    }`}
                  />
                  <span>
                    {wsConnected ? 'اتصال لحظي مباشر' : 'مزامنة تلقائية نشطة'} ·{' '}
                    <span className="font-mono tabular-nums">{adminCounts.all}</span> محادثة
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => void syncFromServer({ silent: false })}
                className="support-chat-header-btn w-8 h-8 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer transition-colors"
                title="تحديث المحادثات"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={onClose}
                className="support-chat-header-btn w-8 h-8 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer transition-colors"
                aria-label="إغلاق مركز الدعم"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* 2-Pane Split Workspace (Inbox Sidebar + Active Conversation Full Control) */}
          <div className="flex-1 min-h-0 flex overflow-hidden">
            {/* Pane 1: Conversations Inbox */}
            <aside
              className={`${
                mobileShowThread ? 'hidden sm:flex' : 'flex'
              } w-full sm:w-[275px] shrink-0 border-l border-white/10 bg-[#080C16] flex-col min-h-0`}
            >
              {/* Search & Segmented Filter Tabs */}
              <div className="p-2.5 space-y-2 border-b border-white/10 shrink-0">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={adminSearch}
                    onChange={(e) => setAdminSearch(e.target.value)}
                    placeholder="ابحث بالاسم أو البريد أو الرسالة..."
                    className="w-full pr-8 pl-2.5 py-1.5 rounded-xl bg-[#060911] border border-white/10 text-[11px] text-white focus:outline-none focus:border-cyan-400"
                  />
                </div>

                <div className="sms-sort-tabs grid grid-cols-5 gap-1 p-1 rounded-xl bg-[#060911] border border-white/10">
                  {(
                    [
                      { id: 'all', label: 'الكل', count: adminCounts.all },
                      { id: 'unread', label: 'جديد', count: adminCounts.unread },
                      { id: 'open', label: 'مفتوح', count: adminCounts.open },
                      { id: 'resolved', label: 'مغلق', count: adminCounts.resolved },
                      { id: 'banned', label: 'محظور', count: adminCounts.banned },
                    ] as const
                  ).map((tab) => {
                    const active = adminFilter === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setAdminFilter(tab.id)}
                        className={`py-1 px-0.5 rounded-lg text-[9.5px] font-extrabold transition-colors cursor-pointer flex flex-col items-center justify-center leading-tight ${
                          active
                            ? 'sms-sort-tab-active bg-indigo-600 text-white btn-solid-white'
                            : 'sms-sort-tab-idle text-slate-400 hover:text-white'
                        }`}
                      >
                        <span>{tab.label}</span>
                        <span className="font-mono tabular-nums text-[9px] opacity-85">
                          {tab.count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Conversations Scroll List */}
              <div className="flex-1 overflow-y-auto p-1.5 space-y-1">
                {loading && adminConversations.length === 0 ? (
                  <div className="py-12 flex flex-col items-center justify-center gap-2 text-slate-400">
                    <Loader2 className="w-5 h-5 animate-spin text-cyan-400" />
                    <span className="text-[11px]">جاري تحميل المحادثات...</span>
                  </div>
                ) : filteredAdminConvs.length === 0 ? (
                  <div className="py-12 text-center text-slate-400 px-3">
                    <MessageCircle className="w-7 h-7 mx-auto mb-2 opacity-35" />
                    <p className="text-xs font-bold">لا توجد محادثات مطابقة</p>
                  </div>
                ) : (
                  filteredAdminConvs.map((conv) => {
                    const isSelected = conv.id === selectedConvId;
                    const hasUnread = conv.unreadForAdmin > 0;
                    return (
                      <button
                        key={conv.id}
                        type="button"
                        onClick={() => {
                          setSelectedConvId(conv.id);
                          setMobileShowThread(true);
                          setConfirmDeleteId(null);
                          if (conv.unreadForAdmin > 0) {
                            void markAdminConvRead(conv.id);
                          }
                        }}
                        className={`w-full text-right p-2.5 rounded-xl border transition-all cursor-pointer flex items-start gap-2.5 ${
                          isSelected
                            ? 'bg-indigo-600/20 border-indigo-400/50'
                            : hasUnread
                            ? 'bg-amber-500/10 border-amber-400/35 hover:bg-amber-500/15'
                            : 'bg-white/5 border-transparent hover:border-white/10'
                        }`}
                      >
                        <div className="w-8 h-8 rounded-full bg-gradient-to-br from-indigo-600 to-cyan-600 text-white text-xs font-black flex items-center justify-center shrink-0 overflow-hidden btn-solid-white">
                          {conv.userAvatarUrl ? (
                            <img
                              src={conv.userAvatarUrl}
                              alt={conv.userName}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            (conv.userName || 'م').slice(0, 1)
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-xs font-extrabold text-white truncate">
                              {conv.userName}
                            </span>
                            <span className="text-[9px] text-slate-400 font-mono tabular-nums shrink-0">
                              {formatShortRelative(conv.updatedAt)}
                            </span>
                          </div>

                          <p className="text-[11px] text-slate-400 truncate mt-0.5">
                            {getLastMessagePreview(conv)}
                          </p>

                          <div className="flex items-center justify-between gap-1 mt-1.5">
                            <div className="flex items-center gap-1 flex-wrap">
                              <span
                                className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${
                                  conv.status === 'RESOLVED'
                                    ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                                    : 'bg-cyan-500/15 border-cyan-400/30 text-cyan-300'
                                }`}
                              >
                                {conv.status === 'RESOLVED' ? 'تم الحل' : 'مفتوحة'}
                              </span>
                              {conv.chatBanned && (
                                <span className="text-[9px] font-black px-1.5 py-0.5 rounded border bg-rose-500/15 border-rose-400/40 text-rose-300 flex items-center gap-0.5">
                                  <Ban className="w-2.5 h-2.5" />
                                  <span>محظور</span>
                                </span>
                              )}
                            </div>

                            {hasUnread && (
                              <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-amber-400 text-slate-950 font-mono tabular-nums text-[10px] font-black flex items-center justify-center">
                                {conv.unreadForAdmin}
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </aside>

            {/* Pane 2: Active Customer Conversation Full Control */}
            <div
              className={`${
                mobileShowThread ? 'flex' : 'hidden sm:flex'
              } flex-1 min-w-0 flex-col bg-[#060911]`}
            >
              {!activeAdminConv ? (
                <div className="flex-1 flex flex-col items-center justify-center gap-2 text-slate-400 p-6 text-center">
                  <Headphones className="w-10 h-10 opacity-30" />
                  <p className="text-xs font-extrabold text-white">اختر محادثة للبدء بالرد والتحكم</p>
                  <p className="text-[11px] text-slate-400 max-w-xs">
                    تصل رسائل المستخدمين هنا بشكل لحظي مع إمكانية الرد بالنص أو الصور أو الصوت، وإغلاق أو حذف المحادثات.
                  </p>
                </div>
              ) : (
                <>
                  {/* Active Customer Control Toolbar */}
                  <div className="px-3 py-2.5 bg-[#0A0F1C] border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <button
                        type="button"
                        onClick={() => setMobileShowThread(false)}
                        className="sm:hidden w-7 h-7 rounded-lg bg-white/5 border border-white/10 text-slate-300 flex items-center justify-center shrink-0 cursor-pointer"
                        title="العودة للقائمة"
                      >
                        <ArrowRight className="w-4 h-4" />
                      </button>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-xs font-black text-white truncate">
                            {activeAdminConv.userName}
                          </span>
                          <span
                            className={`text-[9px] font-bold px-1.5 py-0.5 rounded border shrink-0 ${
                              activeAdminConv.status === 'RESOLVED'
                                ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                                : 'bg-cyan-500/15 border-cyan-400/30 text-cyan-300'
                            }`}
                          >
                            {activeAdminConv.status === 'RESOLVED' ? 'مغلقة' : 'مفتوحة'}
                          </span>
                          {activeAdminConv.chatBanned && (
                            <span className="text-[9px] font-black px-1.5 py-0.5 rounded border bg-rose-500/20 border-rose-400/45 text-rose-300 shrink-0 flex items-center gap-0.5">
                              <Ban className="w-2.5 h-2.5" />
                              <span>محظور من المحادثة</span>
                            </span>
                          )}
                        </div>
                        <p className="text-[10px] text-slate-400 truncate font-mono" dir="ltr">
                          {activeAdminConv.userEmail || activeAdminConv.userId}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {activeAdminConv.unreadForAdmin > 0 && (
                        <button
                          type="button"
                          onClick={() => void markAdminConvRead(activeAdminConv.id)}
                          className="px-2 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/35 text-[10px] font-bold text-cyan-300 flex items-center gap-1 cursor-pointer"
                          title="تحديد كمقروء"
                        >
                          <CheckCheck className="w-3.5 h-3.5" />
                          <span className="hidden md:inline">مقروء</span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={updatingStatusId === activeAdminConv.id}
                        onClick={() => void handleToggleConvStatus(activeAdminConv)}
                        className={`px-2 py-1 rounded-lg border text-[10px] font-bold flex items-center gap-1 cursor-pointer transition-colors ${
                          activeAdminConv.status === 'RESOLVED'
                            ? 'bg-cyan-500/15 hover:bg-cyan-500/25 border-cyan-400/35 text-cyan-300'
                            : 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-400/35 text-emerald-300'
                        }`}
                        title={
                          activeAdminConv.status === 'RESOLVED'
                            ? 'إعادة فتح المحادثة'
                            : 'إغلاق وتم الحل'
                        }
                      >
                        {updatingStatusId === activeAdminConv.id ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : activeAdminConv.status === 'RESOLVED' ? (
                          <RotateCcw className="w-3 h-3" />
                        ) : (
                          <CheckCircle2 className="w-3 h-3" />
                        )}
                        <span>{activeAdminConv.status === 'RESOLVED' ? 'إعادة فتح' : 'إغلاق'}</span>
                      </button>

                      {/* Admin Chat Ban / Unban Button */}
                      {isAdmin &&
                        (activeAdminConv.chatBanned ? (
                          <button
                            type="button"
                            disabled={updatingBanId === activeAdminConv.id}
                            onClick={() => void handleToggleChatBan(activeAdminConv, false)}
                            className="px-2 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/45 text-[10px] font-extrabold text-amber-300 flex items-center gap-1 cursor-pointer transition-colors"
                            title="رفع الحظر عن المستخدم في المحادثة"
                          >
                            {updatingBanId === activeAdminConv.id ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <ShieldCheck className="w-3 h-3" />
                            )}
                            <span>فك الحظر</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDeleteId(null);
                              setConfirmBanId((curr) =>
                                curr === activeAdminConv.id ? null : activeAdminConv.id
                              );
                              setBanReasonInput('');
                            }}
                            className={`px-2 py-1 rounded-lg border text-[10px] font-bold flex items-center gap-1 cursor-pointer transition-colors ${
                              confirmBanId === activeAdminConv.id
                                ? 'bg-rose-600 border-rose-500 text-white btn-solid-white'
                                : 'bg-rose-500/15 hover:bg-rose-500/25 border-rose-400/35 text-rose-300'
                            }`}
                            title="حظر المستخدم من إرسال رسائل في الدعم الفني"
                          >
                            <Ban className="w-3 h-3" />
                            <span>حظر</span>
                          </button>
                        ))}

                      {isAdmin &&
                        (confirmDeleteId === activeAdminConv.id ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={deletingId === activeAdminConv.id}
                              onClick={() => void handleDeleteConversation(activeAdminConv.id)}
                              className="px-2 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[10px] font-extrabold cursor-pointer btn-solid-white"
                            >
                              {deletingId === activeAdminConv.id ? '...' : 'تأكيد الحذف'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="p-1 rounded-lg bg-white/10 text-slate-300 cursor-pointer"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmBanId(null);
                              setConfirmDeleteId(activeAdminConv.id);
                            }}
                            className="p-1.5 rounded-lg bg-white/5 hover:bg-rose-500/20 border border-white/10 text-slate-400 hover:text-rose-400 cursor-pointer"
                            title="حذف المحادثة نهائياً"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        ))}
                    </div>
                  </div>

                  {/* Inline Ban Confirmation Panel (Admin) */}
                  {isAdmin && confirmBanId === activeAdminConv.id && !activeAdminConv.chatBanned && (
                    <div className="px-3 py-2.5 bg-rose-500/15 border-b border-rose-400/35 flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
                      <input
                        type="text"
                        value={banReasonInput}
                        onChange={(e) => setBanReasonInput(e.target.value)}
                        placeholder="سبب الحظر (اختياري، مثلاً: رسائل مزعجة أو مخالفة)..."
                        className="flex-1 px-2.5 py-1.5 rounded-lg bg-[#060911] border border-rose-400/35 text-[11px] text-white focus:outline-none focus:border-rose-400"
                      />
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={updatingBanId === activeAdminConv.id}
                          onClick={() =>
                            void handleToggleChatBan(activeAdminConv, true, banReasonInput)
                          }
                          className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-extrabold flex items-center gap-1 cursor-pointer btn-solid-white"
                        >
                          {updatingBanId === activeAdminConv.id ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Ban className="w-3 h-3" />
                          )}
                          <span>تأكيد حظر المحادثة</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmBanId(null)}
                          className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 text-[11px] font-bold cursor-pointer"
                        >
                          إلغاء
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Active Ban Status Notice in Admin Pane */}
                  {activeAdminConv.chatBanned && (
                    <div className="px-3.5 py-2 bg-rose-500/10 border-b border-rose-400/30 text-[11px] font-bold text-rose-300 flex items-center justify-between gap-2 shrink-0">
                      <span className="flex items-center gap-1.5 min-w-0">
                        <Ban className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">
                          هذا المستخدم محظور من إرسال الرسائل في الدعم الفني
                          {activeAdminConv.chatBanReason ? ` — السبب: ${activeAdminConv.chatBanReason}` : ''}
                        </span>
                      </span>
                    </div>
                  )}

                  {renderMessageStream(activeAdminConv.messages, true)}
                  {renderComposer(false)}
                </>
              )}
            </div>
          </div>
        </div>

        {/* Fullscreen Image Preview */}
        {previewImage && (
          <div
            onClick={() => setPreviewImage(null)}
            className="fixed inset-0 z-[70] bg-black/85 backdrop-blur-xs flex items-center justify-center p-4 cursor-zoom-out"
          >
            <img
              src={previewImage}
              alt="معاينة الصورة"
              className="max-w-full max-h-[88vh] rounded-2xl shadow-2xl border border-white/15"
            />
          </div>
        )}
      </>
    );
  }

  // ============================================================================
  // CUSTOMER LIVE SUPPORT CHAT DRAWER (Harmonized Light & Dark Mode)
  // ============================================================================
  return (
    <>
      <div
        className="fixed bottom-16 lg:bottom-5 left-3 right-3 sm:left-5 sm:right-auto sm:w-[410px] h-[540px] max-h-[82vh] z-50 rounded-2xl dropdown-solid border border-cyan-500/35 shadow-2xl flex flex-col overflow-hidden"
        dir="rtl"
      >
        {/* Customer Chat Header — Harmonized Light & Dark Mode */}
        <div className="support-chat-header px-4 py-3 bg-gradient-to-l from-indigo-950 via-[#0C1324] to-cyan-950 border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-600 to-cyan-600 text-white flex items-center justify-center shrink-0 shadow-sm btn-solid-white">
              <Headphones className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-black text-white truncate">
                {cmsConfig.supportAdminDisplayName || 'الدعم الفني المباشر'}
              </div>
              <div className="flex items-center gap-1.5 text-[10px] text-emerald-400 font-bold mt-0.5">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                <span>
                  {wsConnected
                    ? 'متصل لحظياً — الرد فوري'
                    : 'الدعم الفني نشط — مزامنة فورية'}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void syncFromServer({ silent: false, markReadIfOpen: true })}
              className="support-chat-header-btn w-8 h-8 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer transition-colors"
              title="تحديث الرسائل"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="support-chat-header-btn w-8 h-8 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer transition-colors"
              aria-label="إغلاق الدردشة"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Chat Banned Banner for Customer */}
        {conversation?.chatBanned && (
          <div className="px-3.5 py-2.5 bg-rose-500/15 border-b border-rose-400/35 text-[11px] font-extrabold text-rose-300 flex items-start gap-2">
            <Ban className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div>تم حظرك من إرسال الرسائل في الدعم الفني من قِبل الإدارة.</div>
              {conversation.chatBanReason && (
                <div className="text-[10px] font-semibold opacity-90">
                  السبب: {conversation.chatBanReason}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Resolved Notice Banner */}
        {!conversation?.chatBanned && conversation?.status === 'RESOLVED' && (
          <div className="px-3.5 py-2 bg-emerald-500/10 border-b border-emerald-500/25 text-[11px] font-bold text-emerald-300 flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>تم إغلاق هذه التذكرة. أرسل رسالة جديدة لإعادة فتحها فوراً.</span>
          </div>
        )}

        {renderMessageStream(activeMessages, false)}
        {renderComposer(Boolean(conversation?.chatBanned))}
      </div>

      {/* Fullscreen Image Preview */}
      {previewImage && (
        <div
          onClick={() => setPreviewImage(null)}
          className="fixed inset-0 z-[70] bg-black/85 backdrop-blur-xs flex items-center justify-center p-4 cursor-zoom-out"
        >
          <img
            src={previewImage}
            alt="معاينة الصورة"
            className="max-w-full max-h-[88vh] rounded-2xl shadow-2xl border border-white/15"
          />
        </div>
      )}
    </>
  );
};
