/**
 * Hệ thống cấu hình Sự Kiện Theo Mùa (Seasonal Events) cho Saho Task.
 *
 * Cách thêm sự kiện mới (ví dụ: Tết, Trung Thu, Halloween, 8/3, 20/10...):
 * Chỉ cần thêm 1 object vào mảng `SEASONAL_EVENTS` bên dưới:
 *
 * {
 *   id: 'tet',
 *   name: 'Tết Nguyên Đán',
 *   dateRange: { startMonth: 1, startDay: 20, endMonth: 2, endDay: 5 }, // 1-indexed, hỗ trợ vắt năm (vd: 12/28 -> 1/5)
 *   greeting: 'Chúc Mừng Năm Mới!',
 *   badgeEmoji: '🧧',
 *   logoAccessory: 'none',
 *   colors: {
 *     primary: '#E52D35',
 *     secondary: '#FFD666',
 *     accent: '#FFA940',
 *     lights: ['#FF4D4F', '#0c0c0aff', '#FFA940', '#FF7A45'],
 *   },
 *   effects: {
 *     ambientOverlay: 'petals',
 *     headerGarland: false,
 *     completionBurst: true,
 *     loginTheme: true,
 *     avatarAccessory: false,
 *     meetingJoinSound: 'default',
 *     whiteboardCorner: 'none',
 *   },
 * }
 */

export type SeasonalAmbientOverlay = 'none' | 'snow' | 'petals' | 'sparkles';
export type SeasonalLogoAccessory = 'none' | 'santa-hat' | 'fireworks';
export type SeasonalAvatarAccessory = 'none' | 'santa-hat';
export type SeasonalMeetingSound = 'default' | 'christmas-bell';
export type SeasonalWhiteboardCorner = 'none' | 'pine-branch';

export interface SeasonalEventDateRange {
  /** Tháng bắt đầu (1 = Tháng 1, ..., 12 = Tháng 12) */
  startMonth: number;
  /** Ngày bắt đầu (1..31) */
  startDay: number;
  /** Tháng kết thúc (1..12) */
  endMonth: number;
  /** Ngày kết thúc (1..31, tính cả ngày này; sau ngày này tự về bình thường) */
  endDay: number;
}

export interface SeasonalEventColors {
  primary: string;
  secondary: string;
  accent: string;
  lights: string[];
}

export interface SeasonalEventEffects {
  ambientOverlay: SeasonalAmbientOverlay;
  headerGarland: boolean;
  completionBurst: boolean;
  loginTheme: boolean;
  avatarAccessory: SeasonalAvatarAccessory;
  meetingJoinSound: SeasonalMeetingSound;
  whiteboardCorner: SeasonalWhiteboardCorner;
}

export interface SeasonalEventConfig {
  id: string;
  name: string;
  enabled: boolean;
  dateRange: SeasonalEventDateRange;
  /** Hỗ trợ placeholder `{year}` để tự động hiển thị năm mới theo lịch thực tế */
  greeting: string;
  /** Dòng chữ phụ trang trí ngay dưới tên "Saho Task" trên logo (hỗ trợ `{year}`) */
  logoSubtitle?: string;
  badgeEmoji: string;
  /** Emoji riêng cho badge lời chúc trên LoginModal (mặc định dùng badgeEmoji) */
  loginEmoji?: string;
  logoAccessory: SeasonalLogoAccessory;
  colors: SeasonalEventColors;
  effects: SeasonalEventEffects;
}

export const SEASONAL_EVENTS: SeasonalEventConfig[] = [
  {
    id: 'noel',
    name: 'Noel',
    enabled: true,
    // Hoạt động từ 01/12 đến hết 28/12 hàng năm; ngày 29/12 tự động chuyển sang Tết Dương Lịch
    dateRange: {
      startMonth: 12,
      startDay: 1,
      endMonth: 12,
      endDay: 28,
    },
    greeting: 'Merry Christmas!',
    badgeEmoji: '🎄',
    logoAccessory: 'santa-hat',
    colors: {
      primary: '#E52D35',
      secondary: '#0AB185',
      accent: '#FFD666',
      lights: ['#FF4D4F', '#FFD666', '#0AB185', '#40A9FF'],
    },
    effects: {
      ambientOverlay: 'snow',
      headerGarland: true,
      completionBurst: true,
      loginTheme: true,
      avatarAccessory: 'santa-hat',
      meetingJoinSound: 'christmas-bell',
      whiteboardCorner: 'pine-branch',
    },
  },
  {
    id: 'new-year',
    name: 'Tết Dương Lịch',
    enabled: true,
    // Hoạt động nhẹ nhàng từ 29/12 đến hết 02/01 hàng năm; ngày 03/01 tự động trở về bình thường
    dateRange: {
      startMonth: 12,
      startDay: 29,
      endMonth: 1,
      endDay: 2,
    },
    greeting: 'Happy New Year {year}!',
    logoSubtitle: 'Happy New Year {year}',
    badgeEmoji: '🧧',
    loginEmoji: '🎆',
    logoAccessory: 'fireworks',
    colors: {
      primary: '#E52D35',
      secondary: '#FFB800',
      accent: '#FFD666',
      lights: ['#FF4D4F', '#FFD666', '#FFA940', '#40A9FF'],
    },
    effects: {
      ambientOverlay: 'none',
      headerGarland: false,
      completionBurst: false,
      loginTheme: true,
      avatarAccessory: 'none',
      meetingJoinSound: 'default',
      whiteboardCorner: 'none',
    },
  },
];

export function getNewYearTargetYear(date: Date = new Date()): number {
  return date.getMonth() === 11 ? date.getFullYear() + 1 : date.getFullYear();
}

export function resolveSeasonalEvent(
  event: SeasonalEventConfig | null,
  date: Date = new Date()
): SeasonalEventConfig | null {
  if (!event) return null;
  const hasYearInGreeting = event.greeting.includes('{year}');
  const hasYearInSubtitle = Boolean(event.logoSubtitle?.includes('{year}'));
  if (!hasYearInGreeting && !hasYearInSubtitle) return event;
  const targetYear = String(getNewYearTargetYear(date));
  return {
    ...event,
    greeting: event.greeting.replace(/\{year\}/g, targetYear),
    logoSubtitle: event.logoSubtitle?.replace(/\{year\}/g, targetYear),
  };
}

function isDateInRange(date: Date, range: SeasonalEventDateRange): boolean {
  const value = (date.getMonth() + 1) * 100 + date.getDate(); // MMDD
  const start = range.startMonth * 100 + range.startDay;
  const end = range.endMonth * 100 + range.endDay;
  if (start <= end) {
    return value >= start && value <= end;
  }
  // Range wraps around New Year (e.g. 1228 -> 0105)
  return value >= start || value <= end;
}

/**
 * Trả về sự kiện theo đúng lịch ngày thực tế (bỏ qua preview trên localhost).
 */
export function getScheduledSeasonalEvent(date: Date = new Date()): SeasonalEventConfig | null {
  const found = SEASONAL_EVENTS.find((ev) => ev.enabled && isDateInRange(date, ev.dateRange)) ?? null;
  return resolveSeasonalEvent(found, date);
}

/**
 * Nguồn sự thật duy nhất (Single Source of Truth) cho sự kiện đang hoạt động
 * trên cả giao diện (React) lẫn logic ngoài React (âm thanh phòng họp, thông báo...).
 * - Trên production: luôn trả về đúng sự kiện theo lịch ngày (`getScheduledSeasonalEvent`).
 * - Trên localhost: nếu đang bật preview thử sự kiện, trả về đúng sự kiện đang preview
 *   để mọi thành phần (logo, header, âm thanh...) đều đóng gói & chuyển đồng bộ.
 */
export function getActiveSeasonalEvent(date?: Date): SeasonalEventConfig | null {
  const effectiveDate = date ?? new Date();
  if (!date && isLocalhostRuntime()) {
    const previewId = readLocalSeasonalPreviewId();
    if (previewId === 'none') return null;
    if (previewId) {
      return getSeasonalEventById(previewId, effectiveDate);
    }
  }
  return getScheduledSeasonalEvent(effectiveDate);
}

export function getSeasonalEventById(
  eventId: string,
  date: Date = new Date()
): SeasonalEventConfig | null {
  const found = SEASONAL_EVENTS.find((ev) => ev.id === eventId) ?? null;
  return resolveSeasonalEvent(found, date);
}

export function isLocalhostRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname;
  return host === 'localhost' || host === '127.0.0.1';
}

export const SEASONAL_PREVIEW_SESSION_KEY = 'saho_seasonal_preview_event_v1';

export function readLocalSeasonalPreviewId(): string | null {
  if (!isLocalhostRuntime()) return null;
  try {
    const val = window.sessionStorage.getItem(SEASONAL_PREVIEW_SESSION_KEY);
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

export function writeLocalSeasonalPreviewId(eventId: string | null): void {
  if (!isLocalhostRuntime()) return;
  try {
    if (!eventId) {
      window.sessionStorage.removeItem(SEASONAL_PREVIEW_SESSION_KEY);
    } else {
      window.sessionStorage.setItem(SEASONAL_PREVIEW_SESSION_KEY, eventId);
    }
  } catch { }
}

export function isSeasonalEventActive(eventId: string, date: Date = new Date()): boolean {
  const active = getActiveSeasonalEvent(date);
  return active?.id === eventId;
}

export function isChristmasSeason(date: Date = new Date()): boolean {
  return isSeasonalEventActive('noel', date);
}

export const SEASONAL_FX_STORAGE_KEY = 'saho_seasonal_fx_enabled_v1';
export const SEASONAL_BURST_EVENT_NAME = 'saho:seasonal-burst';

export function readSeasonalFxEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(SEASONAL_FX_STORAGE_KEY);
    return raw !== 'false';
  } catch {
    return true;
  }
}

export function writeSeasonalFxEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SEASONAL_FX_STORAGE_KEY, String(enabled));
  } catch { }
}

/**
 * Gọi khi người dùng hoàn thành 100% task để kích hoạt hiệu ứng tuyết/kim tuyến lễ hội ngắn (~1.2s).
 */
export function triggerSeasonalBurst(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(SEASONAL_BURST_EVENT_NAME));
}
