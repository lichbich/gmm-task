'use client';

import React, { useMemo, useState, useEffect } from 'react';
import { useApp } from '../context/AppContext';
import { useMeeting } from '../context/MeetingContext';
import { MeetingRoomRecord } from '../types/meeting';
import { isUserAdminOrPO, isUserAdminOrPM } from '../types/task';
import { GMMLogo } from './common/GMMLogo';
import { UserAvatar } from './common/UserAvatar';
import {
  CalendarDays,
  Flag,
  Ticket,
  Columns3,
  Trophy,
  History,
  Trash2,
  FolderGit2,
  Users,
  Shield,
  ShieldCheck,
  PanelLeftClose,
  PanelLeftOpen,
  ChevronRight,
  ChevronDown,
  Sparkles,
  Video,
  MicOff,
  Monitor,
  Hand,
  Pin,
  GripVertical,
  Lock,
  X,
} from 'lucide-react';

const LOCAL_STORAGE_SIDEBAR_MEETINGS_EXPANDED = 'saho_sidebar_meetings_expanded_v1';

function formatMiniCallDuration(sec: number): string {
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hrs > 0) return `${hrs}:${pad(mins)}:${pad(s)}`;
  return `${mins}:${pad(s)}`;
}

export type MainSectionType = 'tasks' | 'meetings' | 'resources' | 'users';
export type UserSubTabType = 'USERS' | 'ROLES' | 'PERMISSIONS';
export type TaskTabType =
  | 'schedule'
  | 'milestones'
  | 'tickets'
  | 'kanban'
  | 'awards'
  | 'history'
  | 'trash'
  | 'nextweek';

interface SidebarProps {
  activeMainSection: MainSectionType;
  setActiveMainSection: (section: MainSectionType) => void;
  activeTaskTab: string;
  setActiveTaskTab: (tab: string) => void;
  activeUserSubTab?: UserSubTabType;
  setActiveUserSubTab?: (tab: UserSubTabType) => void;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onOpenProfile: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeMainSection,
  setActiveMainSection,
  activeTaskTab,
  setActiveTaskTab,
  activeUserSubTab = 'USERS',
  setActiveUserSubTab,
  collapsed,
  onToggleCollapsed,
  mobileOpen,
  onCloseMobile,
  onOpenProfile,
}) => {
  const { currentUser, users, tickets, isUserAllowedAI, hasPermission } = useApp();
  const {
    rooms,
    activeRoomsCount,
    activeRoomId,
    isRoomMinimized,
    setIsRoomMinimized,
    callStartedAt,
    connectionState,
    speakingPeerIds,
    joinRoom,
    reorderRooms,
    moveParticipantToRoom,
  } = useMeeting();
  const canUseAI = isUserAllowedAI(currentUser, 'assistant');
  const canUseMeetings = hasPermission('meeting_access', currentUser);
  const canEditMeetingRooms =
    isUserAdminOrPO(currentUser) || hasPermission('meeting_edit', currentUser);
  const canMoveParticipants = Boolean(
    isUserAdminOrPO(currentUser) ||
      isUserAdminOrPM(currentUser) ||
      currentUser?.role === 'Leader' ||
      canEditMeetingRooms
  );
  const [draggingParticipant, setDraggingParticipant] = useState<{
    peerId: string;
    account: string;
    name: string;
    fromRoomId: string;
  } | null>(null);
  const [dragOverParticipantTargetRoomId, setDragOverParticipantTargetRoomId] = useState<
    string | null
  >(null);

  // Expand/collapse state for the Discord-style child rooms tree under Phòng Họp
  const [meetingsTreeExpanded, setMeetingsTreeExpanded] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    try {
      const saved = localStorage.getItem(LOCAL_STORAGE_SIDEBAR_MEETINGS_EXPANDED);
      if (saved === 'false') return false;
    } catch {}
    return true;
  });

  const handleToggleMeetingsTree = (e: React.MouseEvent) => {
    e.stopPropagation();
    setMeetingsTreeExpanded((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(LOCAL_STORAGE_SIDEBAR_MEETINGS_EXPANDED, String(next));
      } catch {}
      return next;
    });
  };

  // Live compact call timer (e.g. "0:03") displayed next to the room you're currently in
  const [miniCallElapsedSec, setMiniCallElapsedSec] = useState<number>(0);
  useEffect(() => {
    if (!callStartedAt || !activeRoomId) {
      setMiniCallElapsedSec(0);
      return;
    }
    const tick = () =>
      setMiniCallElapsedSec(Math.max(0, Math.floor((Date.now() - callStartedAt) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [callStartedAt, activeRoomId]);

  const usersByAccountMap = useMemo(() => {
    const map = new Map<string, (typeof users)[number]>();
    users.forEach((u) => {
      if (u.account) map.set(u.account.toLowerCase(), u);
    });
    return map;
  }, [users]);

  // Sidebar mirrors the exact universal room order from MeetingContext (pinned first -> custom sortOrder)
  const orderedSidebarRooms = rooms;

  const [draggingSidebarRoomId, setDraggingSidebarRoomId] = useState<string | null>(null);
  const [dragOverSidebarRoom, setDragOverSidebarRoom] = useState<{
    roomId: string;
    position: 'before' | 'after';
  } | null>(null);

  const handleSidebarDropRoom = (
    sourceId: string,
    targetId: string,
    position: 'before' | 'after'
  ) => {
    if (!sourceId || !targetId || sourceId === targetId) return;
    const sourceRoom = rooms.find((r) => r.id === sourceId);
    const targetRoom = rooms.find((r) => r.id === targetId);
    if (!sourceRoom || !targetRoom) return;

    const targetPinned = Boolean(targetRoom.isPinned);
    const nextPinned = rooms
      .filter((r) => r.id !== sourceId && Boolean(r.isPinned))
      .map((r) => r.id);
    const nextRegular = rooms
      .filter((r) => r.id !== sourceId && !r.isPinned)
      .map((r) => r.id);

    const bucket = targetPinned ? nextPinned : nextRegular;
    const targetIdx = bucket.indexOf(targetId);
    if (targetIdx === -1) {
      bucket.push(sourceId);
    } else {
      bucket.splice(position === 'before' ? targetIdx : targetIdx + 1, 0, sourceId);
    }

    const combinedIds = [...nextPinned, ...nextRegular];
    const pinUpdates: Record<string, boolean> = {};
    if (Boolean(sourceRoom.isPinned) !== targetPinned) {
      pinUpdates[sourceId] = targetPinned;
    }

    void reorderRooms(combinedIds, { pinUpdates });
  };

  const handleQuickJoinMeetingRoom = (room: MeetingRoomRecord) => {
    if (connectionState === 'connecting') return;
    setActiveMainSection('meetings');
    setIsRoomMinimized(false);
    onCloseMobile();
    if (activeRoomId !== room.id) {
      void joinRoom(room.id, room);
    }
  };

  // Preserve open ticket notification count for the user's specialization or assigned requests
  const openTicketsCount = useMemo(() => {
    if (!currentUser || !tickets) return 0;
    return tickets.filter((t) => {
      if (t.status !== 'Open') return false;
      const userAccount = (currentUser.account || '').toLowerCase();
      if (t.fromAccount.toLowerCase() === userAccount) return false;

      const isToMyTeam = currentUser.specializations?.some((s) => {
        const a = s.trim().toLowerCase();
        const b = t.toRole.trim().toLowerCase();
        return (
          a === b ||
          (a === 'design' && b === 'designer') ||
          (a === 'designer' && b === 'design')
        );
      });
      const isAssignedToMe = Boolean(
        t.assignedTo && t.assignedTo.toLowerCase() === userAccount
      );

      return isToMyTeam || isAssignedToMe;
    }).length;
  }, [currentUser, tickets]);

  const taskSubTabs = [
    {
      id: 'schedule',
      label: 'Work Schedules',
      Icon: CalendarDays,
    },
    {
      id: 'milestones',
      label: 'Milestones & Break Tasks',
      Icon: Flag,
      dataTour: 'tab-milestones',
    },
    {
      id: 'tickets',
      label: 'Request',
      Icon: Ticket,
      badge: openTicketsCount > 0 ? openTicketsCount : undefined,
    },
    {
      id: 'kanban',
      label: 'Bảng Kanban',
      Icon: Columns3,
    },
    {
      id: 'awards',
      label: 'Thưởng & Cảnh Báo',
      Icon: Trophy,
    },
    {
      id: 'history',
      label: 'Lịch Sử Công Việc',
      Icon: History,
    },
    {
      id: 'trash',
      label: 'Thùng rác',
      Icon: Trash2,
    },
  ];

  const isAdmin = currentUser?.role === 'Admin';
  const canManagePermissions =
    isUserAdminOrPO(currentUser) || hasPermission('permissions_manage', currentUser);
  const systemSubTabs: {
    id: UserSubTabType;
    label: string;
    Icon: typeof Users;
  }[] = [
    {
      id: 'USERS',
      label: 'Danh sách thành viên',
      Icon: Users,
    },
    ...(isAdmin
      ? [
          {
            id: 'ROLES' as UserSubTabType,
            label: 'Role & Chuyên môn',
            Icon: Shield,
          },
        ]
      : []),
    ...(canManagePermissions
      ? [
          {
            id: 'PERMISSIONS' as UserSubTabType,
            label: 'Phân quyền',
            Icon: ShieldCheck,
          },
        ]
      : []),
  ];

  const handleSelectTaskTab = (tabId: string) => {
    setActiveTaskTab(tabId);
    onCloseMobile();
  };

  const handleSelectSystemTab = (tabId: UserSubTabType) => {
    if (setActiveUserSubTab) {
      setActiveUserSubTab(tabId);
    } else {
      setActiveMainSection('users');
    }
    onCloseMobile();
  };

  const handleSelectMainSection = (section: MainSectionType) => {
    setActiveMainSection(section);
    onCloseMobile();
  };

  const getRoleBadgeStyle = (role?: string) => {
    switch (role) {
      case 'Admin':
        return 'bg-[rgba(179,127,235,0.16)] text-[#9254DE] dark:text-purple-300';
      case 'Leader':
        return 'bg-[rgba(255,169,64,0.18)] text-[#D46B08] dark:text-amber-300';
      case 'Advisor':
        return 'bg-[rgba(10,177,133,0.16)] text-[#088E6A] dark:text-emerald-300';
      default:
        return 'bg-[rgba(24,144,255,0.14)] text-[#1890FF] dark:text-sky-300';
    }
  };

  const renderSidebarBody = (isMobileDrawer: boolean) => {
    const isCompact = !isMobileDrawer && collapsed;

    return (
      <div
        className={`flex flex-col h-full justify-between bg-[#F8FAFB] dark:bg-[#1B1B1C] border-r border-[#E8E9EF] dark:border-[#2E3033] transition-all duration-200 ${
          isCompact ? 'w-[68px] px-2 py-4' : 'w-[256px] p-4'
        }`}
      >
        {/* Top Brand + Collapse Control + Main Navigation Groups */}
        <div className="flex flex-col gap-5 min-h-0 flex-1">
          {/* Logo Header Row (Figma Sidebar-admin system) */}
          <div
            className={`flex items-center ${
              isCompact ? 'justify-center flex-col gap-2' : 'justify-between gap-2'
            } shrink-0`}
          >
            <GMMLogo size={34} showText={!isCompact} />

            {isMobileDrawer ? (
              <button
                type="button"
                onClick={onCloseMobile}
                aria-label="Đóng menu"
                className="w-8 h-8 rounded-[8px] flex items-center justify-center text-[#838899] hover:text-[#1D202A] dark:hover:text-white hover:bg-[#E8E9EF]/60 dark:hover:bg-slate-800 transition cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={onToggleCollapsed}
                title={isCompact ? 'Mở rộng Sidebar' : 'Thu gọn Sidebar'}
                aria-label={isCompact ? 'Mở rộng Sidebar' : 'Thu gọn Sidebar'}
                className="w-7 h-7 rounded-[8px] flex items-center justify-center text-[#838899] hover:text-[#1890FF] hover:bg-[rgba(64,169,255,0.08)] dark:hover:bg-slate-800 transition cursor-pointer shrink-0"
              >
                {isCompact ? (
                  <PanelLeftOpen className="w-4 h-4" />
                ) : (
                  <PanelLeftClose className="w-4 h-4" />
                )}
              </button>
            )}
          </div>

          {/* Scrollable Nav Sections */}
          <nav
            aria-label="Menu điều hướng chính"
            className="flex-1 overflow-y-auto no-scrollbar space-y-4 pr-0.5"
          >
            {/* GROUP 1: QUẢN LÝ TASK (breaks down directly into sub-tabs per requirement) */}
            <div className="space-y-1.5">
              {!isCompact && (
                <div className="px-2 flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#A2A6B4] dark:text-slate-500">
                    Quản Lý Task
                  </span>
                </div>
              )}

              <div className="space-y-1">
                {taskSubTabs.map((item) => {
                  const IconComp = item.Icon;
                  const isActive =
                    activeMainSection === 'tasks' && activeTaskTab === item.id;
                  const isDesktopOnlyTab =
                    item.id === 'kanban' || item.id === 'history' || item.id === 'trash';

                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-tour={item.dataTour}
                      title={isCompact ? item.label : undefined}
                      onClick={() => handleSelectTaskTab(item.id)}
                      className={`w-full h-[36px] ${
                        isDesktopOnlyTab ? 'hidden md:flex' : 'flex'
                      } items-center ${
                        isCompact ? 'justify-center px-2' : 'justify-between px-2.5'
                      } rounded-[8px] text-[13.5px] transition-all duration-150 cursor-pointer relative group ${
                        isActive
                          ? 'saho-nav-active font-bold text-[#1890FF] dark:text-[#40A9FF]'
                          : 'font-medium text-[#838899] dark:text-slate-400 hover:bg-[rgba(73,82,106,0.05)] dark:hover:bg-slate-800/70 hover:text-[#1D202A] dark:hover:text-slate-200'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <IconComp
                          className={`w-[18px] h-[18px] shrink-0 transition-colors ${
                            isActive
                              ? 'text-[#1890FF] dark:text-[#40A9FF]'
                              : 'text-[#838899] dark:text-slate-400 group-hover:text-[#1D202A] dark:group-hover:text-slate-200'
                          }`}
                        />
                        {!isCompact && (
                          <span className="truncate leading-[20px]">{item.label}</span>
                        )}
                      </div>

                      {item.badge !== undefined && (
                        <span
                          className={`${
                            isCompact
                              ? 'absolute -top-1 -right-0.5 min-w-[16px] h-[16px] px-1 text-[10px]'
                              : 'min-w-[18px] h-[18px] px-1.5 text-[11px]'
                          } rounded-full bg-[#FF4D4F] text-white font-bold flex items-center justify-center leading-none shadow-xs`}
                        >
                          {item.badge > 99 ? '99+' : item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {canUseMeetings && (
              <>
                <div className="h-px bg-[#E8E9EF] dark:bg-slate-800/80 mx-1" />

                {/* GROUP: PHÒNG HỌP + Discord-style child rooms tree */}
                <div className="space-y-1">
                  {!isCompact && (
                    <div className="px-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-[#A2A6B4] dark:text-slate-500">
                        Giao Tiếp &amp; Họp
                      </span>
                    </div>
                  )}

                  {/* Parent tab: Phòng Họp (click opens Lobby; chevron expands/collapses rooms) */}
                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      title={isCompact ? 'Phòng Họp' : 'Mở trang danh sách Phòng Họp'}
                      onClick={() => {
                        if (activeMainSection === 'meetings' && activeRoomId && !isRoomMinimized) {
                          setIsRoomMinimized(true);
                        }
                        handleSelectMainSection('meetings');
                      }}
                      className={`flex-1 min-w-0 h-[36px] flex items-center ${
                        isCompact ? 'justify-center px-2' : 'justify-between px-2.5'
                      } rounded-[8px] text-[13.5px] transition-all duration-150 cursor-pointer relative group ${
                        activeMainSection === 'meetings'
                          ? 'saho-nav-active font-bold text-[#1890FF] dark:text-[#40A9FF]'
                          : 'font-medium text-[#838899] dark:text-slate-400 hover:bg-[rgba(73,82,106,0.05)] dark:hover:bg-slate-800/70 hover:text-[#1D202A] dark:hover:text-slate-200'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Video
                          className={`w-[18px] h-[18px] shrink-0 transition-colors ${
                            activeMainSection === 'meetings'
                              ? 'text-[#1890FF] dark:text-[#40A9FF]'
                              : 'text-[#838899] dark:text-slate-400 group-hover:text-[#1D202A] dark:group-hover:text-slate-200'
                          }`}
                        />
                        {!isCompact && (
                          <span className="truncate leading-[20px]">Phòng Họp</span>
                        )}
                      </div>

                      {(activeRoomsCount > 0 || activeRoomId) && (
                        <span
                          className={`${
                            isCompact
                              ? 'absolute -top-1 -right-0.5 min-w-[16px] h-[16px] px-1 text-[10px]'
                              : 'min-w-[18px] h-[18px] px-1.5 text-[11px]'
                          } rounded-full bg-[#0AB185] text-white font-bold flex items-center justify-center leading-none shadow-xs`}
                          title={
                            activeRoomsCount > 0
                              ? `${activeRoomsCount} phòng họp đang hoạt động`
                              : 'Bạn đang trong cuộc họp'
                          }
                        >
                          {activeRoomsCount > 0 ? activeRoomsCount : 1}
                        </span>
                      )}
                    </button>

                    {!isCompact && (
                      <button
                        type="button"
                        onClick={handleToggleMeetingsTree}
                        title={meetingsTreeExpanded ? 'Thu gọn danh sách phòng' : 'Mở danh sách phòng'}
                        aria-label={meetingsTreeExpanded ? 'Thu gọn danh sách phòng' : 'Mở danh sách phòng'}
                        className="w-7 h-7 rounded-[7px] flex items-center justify-center text-[#838899] hover:text-[#1D202A] dark:hover:text-slate-200 hover:bg-[rgba(73,82,106,0.06)] dark:hover:bg-slate-800/70 transition cursor-pointer shrink-0"
                      >
                        <ChevronDown
                          className={`w-3.5 h-3.5 transition-transform duration-200 ${
                            meetingsTreeExpanded ? '' : '-rotate-90'
                          }`}
                        />
                      </button>
                    )}
                  </div>

                  {/* Child Rooms Tree (Discord Voice Channels style, smoothly collapsible) */}
                  {!isCompact && (
                    <div
                      className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
                        meetingsTreeExpanded
                          ? 'grid-rows-[1fr] opacity-100'
                          : 'grid-rows-[0fr] opacity-0 pointer-events-none'
                      }`}
                    >
                      <div className="overflow-hidden">
                        <div className="ml-[17px] pl-2 border-l border-[#E8E9EF] dark:border-[#2E3033] space-y-0.5 pt-0.5 pb-1">
                          {orderedSidebarRooms.map((room) => {
                            const participantsList = Object.values(room.participants || {}).sort(
                              (a, b) => (a.joinedAt || 0) - (b.joinedAt || 0)
                            );
                            const isCurrentRoom = activeRoomId === room.id;
                            const isActiveRoom = participantsList.length > 0 || isCurrentRoom;
                            const isViewingRoom =
                              activeMainSection === 'meetings' && isCurrentRoom && !isRoomMinimized;
                            const isDraggingThis = draggingSidebarRoomId === room.id;
                            const isParticipantDropTarget = Boolean(
                              draggingParticipant &&
                                dragOverParticipantTargetRoomId === room.id &&
                                draggingParticipant.fromRoomId !== room.id
                            );
                            const dropLine =
                              !draggingParticipant &&
                              dragOverSidebarRoom &&
                              dragOverSidebarRoom.roomId === room.id &&
                              draggingSidebarRoomId &&
                              draggingSidebarRoomId !== room.id
                                ? dragOverSidebarRoom.position
                                : null;

                            return (
                              <div
                                key={room.id}
                                draggable={
                                  !draggingParticipant &&
                                  canEditMeetingRooms &&
                                  orderedSidebarRooms.length > 1
                                }
                                onDragStart={(e) => {
                                  if (draggingParticipant) return;
                                  if (!canEditMeetingRooms || orderedSidebarRooms.length <= 1) return;
                                  setDraggingSidebarRoomId(room.id);
                                  e.dataTransfer.effectAllowed = 'move';
                                  e.dataTransfer.setData('text/plain', room.id);
                                }}
                                onDragOver={(e) => {
                                  if (draggingParticipant) {
                                    if (draggingParticipant.fromRoomId === room.id) return;
                                    e.preventDefault();
                                    e.dataTransfer.dropEffect = 'move';
                                    if (dragOverParticipantTargetRoomId !== room.id) {
                                      setDragOverParticipantTargetRoomId(room.id);
                                    }
                                    return;
                                  }
                                  if (!draggingSidebarRoomId || draggingSidebarRoomId === room.id) {
                                    return;
                                  }
                                  e.preventDefault();
                                  e.dataTransfer.dropEffect = 'move';
                                  const rect = e.currentTarget.getBoundingClientRect();
                                  const pos: 'before' | 'after' =
                                    e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
                                  if (
                                    !dragOverSidebarRoom ||
                                    dragOverSidebarRoom.roomId !== room.id ||
                                    dragOverSidebarRoom.position !== pos
                                  ) {
                                    setDragOverSidebarRoom({ roomId: room.id, position: pos });
                                  }
                                }}
                                onDragLeave={(e) => {
                                  if (e.currentTarget.contains(e.relatedTarget as Node)) return;
                                  if (dragOverParticipantTargetRoomId === room.id) {
                                    setDragOverParticipantTargetRoomId(null);
                                  }
                                  if (dragOverSidebarRoom?.roomId === room.id) {
                                    setDragOverSidebarRoom(null);
                                  }
                                }}
                                onDrop={(e) => {
                                  if (draggingParticipant) {
                                    e.preventDefault();
                                    const payload = draggingParticipant;
                                    setDraggingParticipant(null);
                                    setDragOverParticipantTargetRoomId(null);
                                    if (payload.fromRoomId !== room.id) {
                                      void moveParticipantToRoom(
                                        payload.fromRoomId,
                                        payload.peerId,
                                        room.id
                                      );
                                    }
                                    return;
                                  }
                                  e.preventDefault();
                                  const sourceId =
                                    draggingSidebarRoomId || e.dataTransfer.getData('text/plain');
                                  const pos =
                                    dragOverSidebarRoom && dragOverSidebarRoom.roomId === room.id
                                      ? dragOverSidebarRoom.position
                                      : 'after';
                                  setDraggingSidebarRoomId(null);
                                  setDragOverSidebarRoom(null);
                                  if (sourceId && sourceId !== room.id) {
                                    handleSidebarDropRoom(sourceId, room.id, pos);
                                  }
                                }}
                                onDragEnd={() => {
                                  setDraggingSidebarRoomId(null);
                                  setDragOverSidebarRoom(null);
                                }}
                                className={`relative space-y-0.5 transition-opacity ${
                                  isDraggingThis ? 'opacity-40' : ''
                                }`}
                              >
                                {dropLine === 'before' && (
                                  <div className="pointer-events-none absolute -top-[1px] inset-x-1 h-[2px] rounded-full bg-[#1890FF] z-20" />
                                )}
                                {dropLine === 'after' && (
                                  <div className="pointer-events-none absolute -bottom-[1px] inset-x-1 h-[2px] rounded-full bg-[#1890FF] z-20" />
                                )}

                                <button
                                  type="button"
                                  onClick={() => handleQuickJoinMeetingRoom(room)}
                                  title={
                                    isCurrentRoom
                                      ? `${room.title} (Đang tham gia — bấm để mở phòng, kéo để đổi vị trí)`
                                      : participantsList.length > 0
                                      ? `${room.title} (${participantsList.length} người đang họp — bấm để vào nhanh, kéo để đổi vị trí)`
                                      : `${room.title} — bấm để vào phòng nhanh, kéo để đổi vị trí`
                                  }
                                  className={`w-full h-[30px] px-2 rounded-[7px] flex items-center justify-between gap-1.5 text-[12.5px] transition-all duration-150 cursor-pointer group ${
                                    isParticipantDropTarget
                                      ? 'bg-[rgba(24,144,255,0.14)] dark:bg-sky-950/60 text-[#1890FF] dark:text-sky-300 ring-1 ring-[#1890FF] font-semibold'
                                      : isViewingRoom
                                      ? 'bg-[rgba(10,177,133,0.12)] dark:bg-[#0AB185]/15 text-[#088E6A] dark:text-[#34D399] font-semibold'
                                      : isCurrentRoom
                                      ? 'bg-[rgba(10,177,133,0.08)] dark:bg-[#0AB185]/10 text-[#088E6A] dark:text-[#34D399] font-semibold'
                                      : isActiveRoom
                                      ? 'text-[#1D202A] dark:text-[#E8EAED] font-medium hover:bg-[rgba(73,82,106,0.06)] dark:hover:bg-[#292A2D]'
                                      : 'text-[#838899] dark:text-[#9AA0A6] font-normal hover:bg-[rgba(73,82,106,0.05)] dark:hover:bg-[#292A2D] hover:text-[#1D202A] dark:hover:text-[#E8EAED]'
                                  }`}
                                >
                                  <div className="flex items-center gap-1 min-w-0">
                                    {canEditMeetingRooms && orderedSidebarRooms.length > 1 && (
                                      <GripVertical className="w-3 h-3 -ml-1 text-[#C7CBD6] dark:text-slate-600 opacity-0 group-hover:opacity-100 shrink-0 transition-opacity cursor-grab" />
                                    )}
                                    {room.isPinned && (
                                      <Pin className="w-2.5 h-2.5 text-[#1890FF] shrink-0" />
                                    )}
                                    {room.isPrivate && (
                                      <Lock className="w-2.5 h-2.5 text-[#D97706] shrink-0" />
                                    )}
                                    <span className="truncate leading-tight">{room.title}</span>
                                  </div>

                                  {isParticipantDropTarget ? (
                                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#1890FF] text-white shrink-0">
                                      Chuyển vào
                                    </span>
                                  ) : isCurrentRoom && callStartedAt ? (
                                    <span className="text-[10.5px] font-mono font-semibold text-[#0AB185] tabular-nums shrink-0">
                                      {formatMiniCallDuration(miniCallElapsedSec)}
                                    </span>
                                  ) : participantsList.length > 0 ? (
                                    <span className="min-w-[16px] h-[16px] px-1 rounded-full bg-[#0AB185]/15 text-[#088E6A] dark:text-[#34D399] text-[10px] font-bold inline-flex items-center justify-center tabular-nums shrink-0">
                                      {participantsList.length}
                                    </span>
                                  ) : null}
                                </button>

                                {/* Live Participants nested right beneath this room (Discord style) */}
                                {participantsList.length > 0 && (
                                  <div className="pl-4 pr-1 space-y-0.5 pb-1">
                                    {participantsList.map((p) => {
                                      const userObj = usersByAccountMap.get(
                                        (p.account || '').toLowerCase()
                                      );
                                      const isSpeaking = speakingPeerIds.has(p.peerId);
                                      const isMe =
                                        currentUser?.account &&
                                        p.account?.toLowerCase() ===
                                          currentUser.account.toLowerCase();
                                      const canDragThisParticipant =
                                        orderedSidebarRooms.length > 1 &&
                                        (Boolean(isMe) || canMoveParticipants);
                                      const isDraggingThisParticipant =
                                        draggingParticipant?.peerId === p.peerId;

                                      return (
                                        <button
                                          key={p.peerId}
                                          type="button"
                                          draggable={canDragThisParticipant}
                                          onDragStart={(e) => {
                                            if (!canDragThisParticipant) return;
                                            e.stopPropagation();
                                            setDraggingSidebarRoomId(null);
                                            setDragOverSidebarRoom(null);
                                            setDraggingParticipant({
                                              peerId: p.peerId,
                                              account: p.account,
                                              name: p.name || p.account,
                                              fromRoomId: room.id,
                                            });
                                            e.dataTransfer.effectAllowed = 'move';
                                            e.dataTransfer.setData(
                                              'text/plain',
                                              `participant:${room.id}:${p.peerId}`
                                            );
                                          }}
                                          onDragEnd={(e) => {
                                            e.stopPropagation();
                                            setDraggingParticipant(null);
                                            setDragOverParticipantTargetRoomId(null);
                                          }}
                                          onClick={() => handleQuickJoinMeetingRoom(room)}
                                          title={`${p.name || p.account} (@${p.account})${
                                            p.isScreenSharing ? ' · Đang chia sẻ màn hình' : ''
                                          }${p.isMuted ? ' · Đang tắt mic' : ''}${
                                            canDragThisParticipant
                                              ? ' · Kéo sang phòng khác để chuyển'
                                              : ''
                                          }`}
                                          className={`w-full h-[26px] px-1.5 rounded-[6px] flex items-center justify-between gap-1.5 hover:bg-[rgba(73,82,106,0.05)] dark:hover:bg-[#292A2D] transition text-left ${
                                            canDragThisParticipant
                                              ? 'cursor-grab active:cursor-grabbing'
                                              : 'cursor-pointer'
                                          } ${isDraggingThisParticipant ? 'opacity-40' : ''}`}
                                        >
                                          <div className="flex items-center gap-2 min-w-0">
                                            <div
                                              className={`rounded-full shrink-0 transition-shadow ${
                                                isSpeaking
                                                  ? 'ring-[1.5px] ring-[#0AB185]'
                                                  : ''
                                              }`}
                                            >
                                              <UserAvatar
                                                user={userObj}
                                                account={p.account}
                                                name={p.name}
                                                avatarUrl={p.avatar}
                                                size="custom"
                                                shape="circle"
                                                className="w-[18px] h-[18px]"
                                              />
                                            </div>
                                            <span
                                              className={`text-[12px] truncate leading-tight ${
                                                isSpeaking
                                                  ? 'text-[#088E6A] dark:text-[#34D399] font-semibold'
                                                  : isMe
                                                  ? 'text-[#1D202A] dark:text-[#E8EAED] font-medium'
                                                  : 'text-[#666C7E] dark:text-[#BDC1C6] font-normal'
                                              }`}
                                            >
                                              {p.name || p.account}
                                            </span>
                                          </div>

                                          {/* Live member status micro-icons */}
                                          <div className="flex items-center gap-1 shrink-0">
                                            {p.isHandRaised && (
                                              <Hand className="w-3 h-3 text-[#FFA940]" />
                                            )}
                                            {p.isScreenSharing && (
                                              <Monitor className="w-3 h-3 text-[#1890FF]" />
                                            )}
                                            {p.isCameraOn && (
                                              <Video className="w-3 h-3 text-[#40A9FF]" />
                                            )}
                                            {p.isMuted && (
                                              <MicOff className="w-3 h-3 text-[#A2A6B4] dark:text-[#787D85]" />
                                            )}
                                          </div>
                                        </button>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}

            <div className="hidden md:block h-px bg-[#E8E9EF] dark:bg-slate-800/80 mx-1" />

            {/* GROUP 2: QUẢN LÝ RESOURCE (desktop/tablet only to keep mobile lightweight) */}
            <div className="hidden md:block space-y-1.5">
              {!isCompact && (
                <div className="px-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#A2A6B4] dark:text-slate-500">
                    Quản Lý Resource
                  </span>
                </div>
              )}

              <button
                type="button"
                title={isCompact ? 'Quản Lý Resource' : undefined}
                onClick={() => handleSelectMainSection('resources')}
                className={`w-full h-[36px] flex items-center ${
                  isCompact ? 'justify-center px-2' : 'justify-between px-2.5'
                } rounded-[8px] text-[13.5px] transition-all duration-150 cursor-pointer group ${
                  activeMainSection === 'resources'
                    ? 'saho-nav-active font-bold text-[#1890FF] dark:text-[#40A9FF]'
                    : 'font-medium text-[#838899] dark:text-slate-400 hover:bg-[rgba(73,82,106,0.05)] dark:hover:bg-slate-800/70 hover:text-[#1D202A] dark:hover:text-slate-200'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <FolderGit2
                    className={`w-[18px] h-[18px] shrink-0 transition-colors ${
                      activeMainSection === 'resources'
                        ? 'text-[#1890FF] dark:text-[#40A9FF]'
                        : 'text-[#838899] dark:text-slate-400 group-hover:text-[#1D202A] dark:group-hover:text-slate-200'
                    }`}
                  />
                  {!isCompact && (
                    <span className="truncate leading-[20px]">Quản Lý Resource</span>
                  )}
                </div>
              </button>
            </div>

            <div className="h-px bg-[#E8E9EF] dark:bg-slate-800/80 mx-1" />

            {/* GROUP 3: HỆ THỐNG */}
            <div className="space-y-1.5">
              {!isCompact && (
                <div className="px-2">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-[#A2A6B4] dark:text-slate-500">
                    Hệ Thống
                  </span>
                </div>
              )}

              <div className="space-y-1">
                {systemSubTabs.map((item) => {
                  const IconComp = item.Icon;
                  const resolvedActiveTab = isAdmin
                    ? activeUserSubTab
                    : canManagePermissions && activeUserSubTab === 'PERMISSIONS'
                    ? 'PERMISSIONS'
                    : 'USERS';
                  const isActive =
                    activeMainSection === 'users' && resolvedActiveTab === item.id;

                  return (
                    <button
                      key={item.id}
                      type="button"
                      title={isCompact ? item.label : undefined}
                      onClick={() => handleSelectSystemTab(item.id)}
                      className={`w-full h-[36px] flex items-center ${
                        isCompact ? 'justify-center px-2' : 'justify-between px-2.5'
                      } rounded-[8px] text-[13.5px] transition-all duration-150 cursor-pointer group ${
                        isActive
                          ? 'saho-nav-active font-bold text-[#1890FF] dark:text-[#40A9FF]'
                          : 'font-medium text-[#838899] dark:text-slate-400 hover:bg-[rgba(73,82,106,0.05)] dark:hover:bg-slate-800/70 hover:text-[#1D202A] dark:hover:text-slate-200'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <IconComp
                          className={`w-[18px] h-[18px] shrink-0 transition-colors ${
                            isActive
                              ? 'text-[#1890FF] dark:text-[#40A9FF]'
                              : 'text-[#838899] dark:text-slate-400 group-hover:text-[#1D202A] dark:group-hover:text-slate-200'
                          }`}
                        />
                        {!isCompact && (
                          <span className="truncate leading-[20px]">{item.label}</span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </nav>
        </div>

        {/* Bottom AI Assistant Trigger + Profile Card (Figma ProfileDropdown) */}
        <div className="pt-3 border-t border-[#E8E9EF] dark:border-slate-800/80 space-y-2 shrink-0">
          {canUseAI && (
            <button
              type="button"
              onClick={() => {
                window.dispatchEvent(new CustomEvent('saho-toggle-ai-assistant'));
                onCloseMobile();
              }}
              title={isCompact ? 'AI Trợ Lý Dự Án' : 'Mở hoặc đóng trợ lý AI dự án'}
              className={`hidden md:flex w-full h-[38px] relative overflow-hidden rounded-[10px] bg-gradient-to-r from-[#096DD9] via-[#1890FF] to-[#40A9FF] hover:from-[#1890FF] hover:to-[#69C0FF] text-white font-semibold text-[13px] shadow-[0_4px_12px_rgba(24,144,255,0.25)] transition-all duration-150 active:scale-[0.98] items-center ${
                isCompact ? 'justify-center px-2' : 'justify-between px-3'
              } cursor-pointer group`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-6 h-6 rounded-[7px] bg-white/20 flex items-center justify-center shrink-0">
                  <Sparkles className="w-3.5 h-3.5" />
                </div>
                {!isCompact && (
                  <span className="truncate tracking-tight">AI Trợ Lý Dự Án</span>
                )}
              </div>
              {!isCompact && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[5px] bg-white/20 text-[10px] font-bold shrink-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#0AB185] animate-pulse" />
                  AI
                </span>
              )}
            </button>
          )}

          {/* ProfileDropdown Card (Figma h-[48px] bg-white rounded-[12px]) */}
          {currentUser && (
            <button
              type="button"
              onClick={() => {
                onOpenProfile();
                onCloseMobile();
              }}
              title="Hồ sơ cá nhân & Đổi mật khẩu"
              className={`w-full ${
                isCompact
                  ? 'h-[40px] justify-center p-1 rounded-[8px]'
                  : 'h-[48px] px-2.5 justify-between rounded-[12px]'
              } bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 hover:border-[#1890FF] dark:hover:border-[#40A9FF] flex items-center gap-2.5 transition-all cursor-pointer shadow-[0_1px_2px_rgba(29,32,42,0.03)] group`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <UserAvatar
                  user={currentUser}
                  size="sm"
                  shape="circle"
                  showStatus
                  isOnline
                />
                {!isCompact && (
                  <div className="text-left min-w-0 leading-tight">
                    <p className="text-[13px] font-bold text-[#1D202A] dark:text-slate-100 truncate">
                      {currentUser.name}
                    </p>
                    <div className="flex items-center gap-1 mt-0.5">
                      <span className="text-[11px] font-mono text-[#838899] truncate">
                        @{currentUser.account}
                      </span>
                      <span
                        className={`text-[10px] font-bold px-1.5 py-0.2 rounded-[4px] leading-tight shrink-0 ${getRoleBadgeStyle(
                          currentUser.role
                        )}`}
                      >
                        {currentUser.role}
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {!isCompact && (
                <ChevronRight className="w-4 h-4 text-[#A2A6B4] group-hover:text-[#1890FF] group-hover:translate-x-0.5 transition shrink-0" />
              )}
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      {/* Desktop Fixed Sidebar */}
      <aside className="hidden lg:block fixed top-0 left-0 bottom-0 h-screen shrink-0 z-30">
        {renderSidebarBody(false)}
      </aside>

      {/* Mobile Slide-Out Sidebar Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-[120] lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#1D202A]/45 backdrop-blur-xs animate-in fade-in duration-150"
            onClick={onCloseMobile}
          />
          <div className="relative z-10 h-full max-w-[82vw] shadow-2xl animate-in slide-in-from-left duration-200">
            {renderSidebarBody(true)}
          </div>
        </div>
      )}
    </>
  );
};
