/**
 * Экран лобби «АМПЕРИИ»: шапка, список онлайн-комнат, панель текущей комнаты (или приветствие)
 * и чат комнаты. Вся сетевая логика — через обёртки из lib/socket.js (они сами показывают toast
 * при ошибках); локальные ошибки форм показываются прямо в диалогах.
 *
 * Колонки на широком экране: комнаты (слева) · комната/приветствие (центр) · чат (справа).
 * На среднем — 2 колонки (комнаты + центр, чат под центром), на узком — одна.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { GOAL } from '@shared/config.js';
import { useGameStore } from '@/lib/useGameStore.js';
import {
  createRoom,
  getSocket,
  joinRoom,
  leaveRoom,
  refreshRooms,
  sendChat,
  setReady,
  startRoom,
  updateRoom,
} from '@/lib/socket.js';
import { startOfflineGame } from '@/lib/offlineGame.js';
import { formatMoney } from '@/lib/format.js';
import Icon from '@/components/ui/Icon.jsx';
import LobbyHeader from '@/components/lobby/LobbyHeader.jsx';
import WelcomePanel from '@/components/lobby/WelcomePanel.jsx';
import RoomList from '@/components/lobby/RoomList.jsx';
import RoomPanel from '@/components/lobby/RoomPanel.jsx';
import ChatPanel from '@/components/lobby/ChatPanel.jsx';
import CreateRoomDialog from '@/components/lobby/CreateRoomDialog.jsx';
import ProfileDialog from '@/components/lobby/ProfileDialog.jsx';
import '@/styles/lobby.css';

const OFFLINE_QUICK = { botCount: 3, difficulty: 'normal' };

export function LobbyPage() {
  const profile = useGameStore((s) => s.profile);
  const connection = useGameStore((s) => s.connection) || {};
  const rooms = useGameStore((s) => s.rooms);
  const room = useGameStore((s) => s.room);
  const setModal = useGameStore((s) => s.setModal);
  const goLanding = useGameStore((s) => s.goLanding);
  const addToast = useGameStore((s) => s.addToast);
  const updateProfile = useGameStore((s) => s.updateProfile);

  const online = Boolean(connection.online);
  const connecting = !online && Boolean(connection.connecting);

  /* ── Локальное UI-состояние ─────────────────────────────────────────── */
  const [leaving, setLeaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [roomsLoaded, setRoomsLoaded] = useState(false);
  const [joiningId, setJoiningId] = useState(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [startingOffline, setStartingOffline] = useState(false);

  const leavingRef = useRef(false);
  const refreshingRef = useRef(false);
  const joiningRef = useRef(null);
  const startingOfflineRef = useRef(false);

  /* ── Список комнат ──────────────────────────────────────────────────── */
  const loadRooms = useCallback(
    async (manual = false) => {
      if (refreshingRef.current) return;
      refreshingRef.current = true;
      setRefreshing(true);
      try {
        const res = await refreshRooms();
        if (manual && res && res.ok === false) {
          const conn = useGameStore.getState().connection || {};
          if (conn.online) {
            addToast({ type: 'error', message: res.error || 'Не удалось обновить список комнат' });
          } else if (conn.connecting) {
            addToast({ type: 'info', message: 'Подключаемся к серверу — список комнат появится через пару секунд.' });
          }
        }
      } catch {
        if (manual) addToast({ type: 'error', message: 'Не удалось обновить список комнат' });
      } finally {
        refreshingRef.current = false;
        setRefreshing(false);
        setRoomsLoaded(true);
      }
    },
    [addToast],
  );

  // При монтировании и при каждом восстановлении соединения — свежий список комнат.
  useEffect(() => {
    if (!online) return;
    loadRooms(false);
  }, [online, loadRooms]);

  const handleRefresh = useCallback(() => {
    loadRooms(true);
  }, [loadRooms]);

  const handleRetry = useCallback(() => {
    const sock = getSocket();
    if (!sock || !sock.connected) {
      try {
        sock?.connect?.();
      } catch {
        /* сокет ещё не создан — соединение поднимется само */
      }
      return;
    }
    loadRooms(true);
  }, [loadRooms]);

  /* ── Выход из лобби / из комнаты ────────────────────────────────────── */
  const exitToLanding = useCallback(async () => {
    if (leavingRef.current) return;
    const hasRoom = Boolean(useGameStore.getState().room);
    if (!hasRoom) {
      goLanding();
      return;
    }
    leavingRef.current = true;
    setLeaving(true);
    try {
      await leaveRoom();
    } catch {
      /* обёртка не бросает, но на всякий случай */
    }
    leavingRef.current = false;
    setLeaving(false);
    goLanding();
  }, [goLanding]);

  const handleLeaveRoom = useCallback(async () => {
    if (leavingRef.current) return;
    leavingRef.current = true;
    setLeaving(true);
    try {
      const res = await leaveRoom();
      if (res && res.ok === false) return; // toast уже показан обёрткой, остаёмся в комнате
      loadRooms(false);
    } catch {
      /* ignore */
    } finally {
      leavingRef.current = false;
      setLeaving(false);
    }
  }, [loadRooms]);

  /* ── Вход в комнату ─────────────────────────────────────────────────── */
  const handleJoin = useCallback(async (roomId) => {
    if (!roomId || joiningRef.current || leavingRef.current) return;
    joiningRef.current = roomId;
    setJoiningId(roomId);
    try {
      await joinRoom(roomId);
    } catch {
      /* ошибка уже показана тостом */
    } finally {
      joiningRef.current = null;
      setJoiningId(null);
    }
  }, []);

  /* Автовход по ссылке-приглашению: ?room=<id> */
  const autoJoinRef = useRef(false);
  useEffect(() => {
    if (!online || room || !roomsLoaded || autoJoinRef.current) return;
    let roomId = '';
    try {
      const params = new URLSearchParams(window.location.search);
      roomId = String(params.get('room') || '').trim();
    } catch {
      return;
    }
    if (!roomId) return;
    autoJoinRef.current = true;
    Promise.resolve(handleJoin(roomId)).finally(() => {
      try {
        const url = new URL(window.location.href);
        url.searchParams.delete('room');
        window.history.replaceState(null, '', url.toString());
      } catch {
        /* ignore */
      }
    });
  }, [online, room, roomsLoaded, handleJoin]);

  /* ── Создание комнаты ───────────────────────────────────────────────── */
  const handleCreate = useCallback(async (payload) => {
    const res = await createRoom(payload);
    return res;
  }, []);

  const handleOpenCreate = useCallback(() => setCreateOpen(true), []);
  const handleCloseCreate = useCallback(() => setCreateOpen(false), []);

  /* ── Быстрая игра с ботами (работает без сервера) ───────────────────── */
  const handleQuickPlay = useCallback(() => {
    if (startingOfflineRef.current) return;
    startingOfflineRef.current = true;
    setStartingOffline(true);
    try {
      const currentProfile = useGameStore.getState().profile || profile;
      const snapshot = startOfflineGame({ ...OFFLINE_QUICK, playerProfile: currentProfile });
      if (!snapshot) {
        startingOfflineRef.current = false;
        setStartingOffline(false);
        addToast({
          type: 'error',
          title: 'Не удалось запустить матч',
          message: 'Быстрая игра не стартовала. Попробуйте ещё раз.',
        });
      }
    } catch {
      startingOfflineRef.current = false;
      setStartingOffline(false);
      addToast({
        type: 'error',
        title: 'Не удалось запустить матч',
        message: 'Быстрая игра не стартовала. Попробуйте ещё раз.',
      });
    }
  }, [addToast, profile]);

  const handleHowTo = useCallback(() => setModal('rules'), [setModal]);
  const handleOpenRules = useCallback(() => setModal('rules'), [setModal]);
  const handleOpenSettings = useCallback(() => setModal('settings'), [setModal]);
  const handleOpenProfile = useCallback(() => setProfileOpen(true), []);
  const handleCloseProfile = useCallback(() => setProfileOpen(false), []);

  const handleSaveProfile = useCallback(
    (partial) => {
      const saved = updateProfile(partial);
      addToast({ type: 'success', message: 'Профиль сохранён' });
      return saved;
    },
    [updateProfile, addToast],
  );

  const loadingRooms = refreshing || (online && !roomsLoaded);

  return (
    <div className="lobby">
      <div className="lobby__bg" aria-hidden="true" />

      <LobbyHeader
        connection={connection}
        profile={profile}
        leaving={leaving}
        onBrandClick={exitToLanding}
        onEditProfile={handleOpenProfile}
        onRules={handleOpenRules}
        onSettings={handleOpenSettings}
        onHome={exitToLanding}
      />

      <main className="lobby__main">
        <div className="lobby-layout">
          <div className="lobby-center">
            {room ? (
              <RoomPanel
                room={room}
                profile={profile}
                online={online}
                connecting={connecting}
                leaving={leaving}
                onLeave={handleLeaveRoom}
                onUpdateRoom={updateRoom}
                onToggleReady={setReady}
                onStart={startRoom}
              />
            ) : (
              <WelcomePanel
                profile={profile}
                online={online}
                connecting={connecting}
                onCreate={handleOpenCreate}
                onQuickPlay={handleQuickPlay}
                onHowTo={handleHowTo}
                onRetry={handleRetry}
              />
            )}
            {startingOffline && (
              <span className="sr-only" role="status">
                Запускаем быструю игру с ботами…
              </span>
            )}
          </div>

          <RoomList
            rooms={rooms}
            roomId={room?.id || null}
            online={online}
            connecting={connecting}
            loading={loadingRooms}
            joiningId={joiningId}
            onRefresh={handleRefresh}
            onCreate={handleOpenCreate}
            onJoin={handleJoin}
          />

          <ChatPanel
            room={room}
            profile={profile}
            online={online}
            connecting={connecting}
            onSend={sendChat}
          />
        </div>

        <footer className="lobby-foot">
          <span className="lobby-foot__brand">
            <Icon name="bolt" size={14} />
            АМПЕРИЯ · энергетическая гонка
          </span>
          <span className="lobby-foot__meta">
            <span className="lobby-foot__item">
              <Icon name="target" size={13} />
              Цель: {formatMoney(GOAL)} наличными
            </span>
            <span className="lobby-foot__sep" aria-hidden="true" />
            <span className="lobby-foot__item">
              <Icon name="clock" size={13} />
              Партия 30–40 минут
            </span>
          </span>
        </footer>
      </main>

      <CreateRoomDialog
        open={createOpen}
        online={online}
        connecting={connecting}
        profile={profile}
        onClose={handleCloseCreate}
        onCreate={handleCreate}
      />

      <ProfileDialog
        open={profileOpen}
        profile={profile}
        onClose={handleCloseProfile}
        onSave={handleSaveProfile}
      />
    </div>
  );
}

export default LobbyPage;
