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
export type SeasonalLogoAccessory = 'none' | 'santa-hat';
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
  greeting: string;
  badgeEmoji: string;
  logoAccessory: SeasonalLogoAccessory;
  colors: SeasonalEventColors;
  effects: SeasonalEventEffects;
}

export const SEASONAL_EVENTS: SeasonalEventConfig[] = [
  {
    id: 'noel',
    name: 'Noel',
    enabled: true,
    // Hoạt động từ 01/12 đến hết 28/12 hàng năm; ngày 29/12 tự động trở về bình thường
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
];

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

export function getActiveSeasonalEvent(date: Date = new Date()): SeasonalEventConfig | null {
  return SEASONAL_EVENTS.find((ev) => ev.enabled && isDateInRange(date, ev.dateRange)) ?? null;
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
