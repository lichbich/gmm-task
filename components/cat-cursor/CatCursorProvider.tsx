"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { SahoToggle, SahoStatusTag, SahoTooltip } from "../common/SahoControls";
import { Volume2 } from "lucide-react";
import { useApp } from "../../context/AppContext";
import { database, DB_ROOT_NODE, ref, get, set } from "../../lib/firebase";
import "./cat-cursor.css";

interface CatCursorContextValue {
  enabled: boolean;
  setEnabled: React.Dispatch<React.SetStateAction<boolean>>;
  coat: Coat;
  setCoat: React.Dispatch<React.SetStateAction<Coat>>;
  dotMode: boolean;
  setDotMode: React.Dispatch<React.SetStateAction<boolean>>;
  soundEnabled: boolean;
  setSoundEnabled: React.Dispatch<React.SetStateAction<boolean>>;
  scale: number;
  setScale: React.Dispatch<React.SetStateAction<number>>;
  naturalChase: boolean;
  setNaturalChase: React.Dispatch<React.SetStateAction<boolean>>;
  isFinePointer: boolean;
  canUse: boolean;
  loaded: boolean;
  triggerMeow: () => void;
}

const CatCursorContext = createContext<CatCursorContextValue | null>(null);

type Coat = "black" | "ginger";
type ClipName =
  | "idle"
  | "walk"
  | "run"
  | "sit"
  | "lie"
  | "sleep"
  | "wake"
  | "left"
  | "right"
  | "both"
  | "stretch"
  | "dragwalk"
  | "roll"
  | "purr"
  | "dizzy"
  | "meow";

type Action =
  | "idle"
  | "walk"
  | "run"
  | "sit"
  | "lie"
  | "sleep"
  | "wake"
  | "pounce"
  | "stretch"
  | "roll"
  | "purr"
  | "dizzy"
  | "meow";

interface ClipMeta {
  start: number;
  views: number;
  frames: number;
  duration: number;
  hit?: number;
  srcFrames?: number;
  hitDelay?: number;
  hitAnchors?: [number, number][];
}

interface Atlas {
  cell: number;
  tile: number;
  cols: number;
  perPage: number;
  pages: number;
  clips: Record<ClipName, ClipMeta>;
}

interface Impact {
  x: number;
  y: number;
  start: number;
  scale: number;
  paw: number;
  delivered: boolean;
}

interface MotionState {
  ready: boolean;
  lastTime: number;
  lastActive: number;
  lastX: number;
  lastY: number;
  bodyX: number;
  bodyY: number;
  velX: number;
  velY: number;
  bodySpeed: number;
  speed: number;
  yaw: number;
  heading: number;
  stride: number;
  downX: number;
  downY: number;
  dragging: boolean;
  dragMovedAt: number;
  previousHeld: number;
  paw: number;
  effect: Action;
  started: number;
  until: number;
  reverseRoll: boolean;
  shakeAxis: number;
  sweep: number;
  reversed: number;
  reversals: number;
  shakeAfter: number;
  previous: Action;
  actionSince: number;
  impacts: Impact[];
  pointerVisible: boolean;
}

interface CatCursorPrefs {
  enabled: boolean;
  coat: Coat;
  dotMode: boolean;
  soundEnabled: boolean;
  scale: number;
  naturalChase: boolean;
  updatedAt?: number;
}

const CC_BUTTON_LEFT = 1;
const CC_BUTTON_RIGHT = 2;
const CC_BUTTON_MIDDLE = 4;
const CIRCLE = Math.PI * 2;
const STORAGE_KEY_PREFIX = "saho-cat-cursor-prefs-v3:";
const DEFAULT_PREFS: CatCursorPrefs = {
  enabled: true,
  coat: "ginger",
  dotMode: true,
  soundEnabled: true,
  scale: 0.6,
  naturalChase: true,
};
const TILE_PX = 176; // Logical tile size matching CC_TILE in Shared/CatCore.h
const CANVAS_SIZE = 256; // Compact GPU-composited mini canvas (fits TILE_PX * 1.4 = 246.4px)

function sanitizePrefs(raw: unknown): CatCursorPrefs | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const prefs: CatCursorPrefs = {
    enabled: typeof obj.enabled === "boolean" ? obj.enabled : DEFAULT_PREFS.enabled,
    coat: obj.coat === "black" || obj.coat === "ginger" ? obj.coat : DEFAULT_PREFS.coat,
    dotMode: typeof obj.dotMode === "boolean" ? obj.dotMode : DEFAULT_PREFS.dotMode,
    soundEnabled:
      typeof obj.soundEnabled === "boolean" ? obj.soundEnabled : DEFAULT_PREFS.soundEnabled,
    scale:
      typeof obj.scale === "number" && Number.isFinite(obj.scale)
        ? Math.min(1.4, Math.max(0.6, obj.scale))
        : DEFAULT_PREFS.scale,
    naturalChase:
      typeof obj.naturalChase === "boolean"
        ? obj.naturalChase
        : DEFAULT_PREFS.naturalChase,
  };
  if (typeof obj.updatedAt === "number" && Number.isFinite(obj.updatedAt)) {
    prefs.updatedAt = obj.updatedAt;
  }
  return prefs;
}

function sanitizeFirebaseKey(account: string): string {
  return account.replace(/[.#$/\[\]]/g, "_");
}

const SOUND_FILES = {
  meow: [
    "/cat-cursor/sounds/meow1.wav",
    "/cat-cursor/sounds/meow2.wav",
    "/cat-cursor/sounds/meow3.wav",
    "/cat-cursor/sounds/meow4.wav",
  ],
  mew: ["/cat-cursor/sounds/mew1.wav", "/cat-cursor/sounds/mew2.wav"],
  pat: ["/cat-cursor/sounds/pat.wav"],
  pats: ["/cat-cursor/sounds/pats.wav"],
  rub: ["/cat-cursor/sounds/rub.wav"],
  drop: ["/cat-cursor/sounds/drop.wav"],
  roll: ["/cat-cursor/sounds/roll.wav"],
  purr: ["/cat-cursor/sounds/purr.wav"],
  fall: ["/cat-cursor/sounds/fall.wav"],
  sleep: ["/cat-cursor/sounds/sleep.wav"],
};

function limit(value: number, low: number, high: number): number {
  return low > high ? (low + high) * 0.5 : Math.min(high, Math.max(low, value));
}

function follow(value: number, target: number, rate: number, dt: number): number {
  return target + (value - target) * Math.exp(-rate * dt);
}

function remainder(a: number, b: number): number {
  return a - Math.round(a / b) * b;
}

function viewIndex(views: number, yaw: number): number {
  if (views === 3) {
    const horizontal = Math.cos(yaw);
    if (horizontal > 0.32) return 1;
    if (horizontal < -0.32) return 2;
    return 0;
  }
  if (views <= 1) return 0;
  const turns = 0.25 - yaw / CIRCLE;
  return ((Math.round((turns - Math.floor(turns)) * views) % views) + views) % views;
}

function pounceClipFor(paw: number): ClipName {
  if ((paw & CC_BUTTON_MIDDLE) || ((paw & CC_BUTTON_LEFT) && (paw & CC_BUTTON_RIGHT))) {
    return "both";
  }
  return (paw & CC_BUTTON_RIGHT) ? "right" : "left";
}

function clipFor(action: Action, paw: number, dragWalking: boolean): ClipName {
  if (action === "stretch" && dragWalking) return "dragwalk";
  if (action === "pounce") return pounceClipFor(paw);
  return action;
}

function initialMotion(): MotionState {
  return {
    ready: false,
    lastTime: 0,
    lastActive: 0,
    lastX: 0,
    lastY: 0,
    bodyX: 0,
    bodyY: 0,
    velX: 0,
    velY: 0,
    bodySpeed: 0,
    speed: 0,
    yaw: Math.PI * 0.5,
    heading: 2.65,
    stride: 0,
    downX: 0,
    downY: 0,
    dragging: false,
    dragMovedAt: 0,
    previousHeld: 0,
    paw: CC_BUTTON_LEFT,
    effect: "idle",
    started: 0,
    until: 0,
    reverseRoll: false,
    shakeAxis: 0,
    sweep: 0,
    reversed: 0,
    reversals: 0,
    shakeAfter: 0,
    previous: "idle",
    actionSince: 0,
    impacts: [],
    pointerVisible: false,
  };
}

export function CatCursorProvider({ children }: { children?: React.ReactNode }) {
  const { currentUser, hasPermission } = useApp();
  const accountKey = (currentUser?.account || "").trim().toLowerCase();
  const canUseCatCursor = Boolean(currentUser && hasPermission("cat_cursor_access"));

  const [enabled, setEnabledState] = useState(DEFAULT_PREFS.enabled);
  const [coat, setCoatState] = useState<Coat>(DEFAULT_PREFS.coat);
  const [dotMode, setDotModeState] = useState(DEFAULT_PREFS.dotMode);
  const [soundEnabled, setSoundEnabledState] = useState(DEFAULT_PREFS.soundEnabled);
  const [scale, setScaleState] = useState(DEFAULT_PREFS.scale);
  const [naturalChase, setNaturalChaseState] = useState(DEFAULT_PREFS.naturalChase);
  const [isFinePointer, setIsFinePointer] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dotRef = useRef<HTMLDivElement | null>(null);
  const rippleLayerRef = useRef<HTMLDivElement | null>(null);
  const atlasRef = useRef<Atlas | null>(null);
  const imagesRef = useRef<Partial<Record<Coat, HTMLImageElement[]>>>({});
  const loopAudioRef = useRef<HTMLAudioElement | null>(null);
  const loopSoundKindRef = useRef<"sleep" | "purr" | null>(null);
  const activeAccountRef = useRef<string>(accountKey);
  const localMutationAtRef = useRef<number>(0);
  const fbSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wakeLoopRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    activeAccountRef.current = accountKey;
  }, [accountKey]);

  const inputRef = useRef({
    x: 0,
    y: 0,
    held: 0,
    pressed: 0,
    scroll: 0,
    previewCall: false,
  });

  const settingsRef = useRef<CatCursorPrefs>({ ...DEFAULT_PREFS });
  const stateRef = useRef<MotionState>(initialMotion());

  const applyPrefsToState = useCallback((prefs: CatCursorPrefs) => {
    settingsRef.current = {
      enabled: prefs.enabled,
      coat: prefs.coat,
      dotMode: prefs.dotMode,
      soundEnabled: prefs.soundEnabled,
      scale: prefs.scale,
      naturalChase: prefs.naturalChase,
    };
    setEnabledState(prefs.enabled);
    setCoatState(prefs.coat);
    setDotModeState(prefs.dotMode);
    setSoundEnabledState(prefs.soundEnabled);
    setScaleState(prefs.scale);
    setNaturalChaseState(prefs.naturalChase);
  }, []);

  const persistPrefs = useCallback((targetAccount: string, next: CatCursorPrefs) => {
    if (!targetAccount || typeof window === "undefined") return;
    const now = Date.now();
    localMutationAtRef.current = now;
    const payload: CatCursorPrefs = {
      enabled: next.enabled,
      coat: next.coat,
      dotMode: next.dotMode,
      soundEnabled: next.soundEnabled,
      scale: next.scale,
      naturalChase: next.naturalChase,
      updatedAt: now,
    };

    try {
      window.localStorage.setItem(
        `${STORAGE_KEY_PREFIX}${targetAccount}`,
        JSON.stringify(payload),
      );
    } catch {
      // ignore storage errors
    }

    if (fbSaveTimerRef.current) clearTimeout(fbSaveTimerRef.current);
    const fbKey = sanitizeFirebaseKey(targetAccount);
    fbSaveTimerRef.current = setTimeout(() => {
      void set(ref(database, `${DB_ROOT_NODE}/userPrefs/${fbKey}/catCursor`), payload).catch(
        () => {
          // ignore network errors; localStorage already holds the latest value
        },
      );
    }, 400);
  }, []);

  useEffect(() => {
    return () => {
      if (fbSaveTimerRef.current) clearTimeout(fbSaveTimerRef.current);
    };
  }, []);

  const makePrefSetter = useCallback(
    <K extends "enabled" | "coat" | "dotMode" | "soundEnabled" | "scale" | "naturalChase">(
      key: K,
      stateSetter: React.Dispatch<React.SetStateAction<CatCursorPrefs[K]>>,
    ): React.Dispatch<React.SetStateAction<CatCursorPrefs[K]>> => {
      return (action) => {
        const prev = settingsRef.current[key];
        const nextVal =
          typeof action === "function"
            ? (action as (p: CatCursorPrefs[K]) => CatCursorPrefs[K])(prev)
            : action;
        const clampedVal = (
          key === "scale"
            ? Math.min(1.4, Math.max(0.6, Number(nextVal) || DEFAULT_PREFS.scale))
            : nextVal
        ) as CatCursorPrefs[K];
        const nextPrefs: CatCursorPrefs = {
          ...settingsRef.current,
          [key]: clampedVal,
        };
        settingsRef.current = nextPrefs;
        stateSetter(clampedVal);
        if (activeAccountRef.current) {
          persistPrefs(activeAccountRef.current, nextPrefs);
        }
      };
    },
    [persistPrefs],
  );

  const setEnabled = useMemo(
    () => makePrefSetter("enabled", setEnabledState),
    [makePrefSetter],
  );
  const setCoat = useMemo(
    () => makePrefSetter("coat", setCoatState),
    [makePrefSetter],
  );
  const setDotMode = useMemo(
    () => makePrefSetter("dotMode", setDotModeState),
    [makePrefSetter],
  );
  const setSoundEnabled = useMemo(
    () => makePrefSetter("soundEnabled", setSoundEnabledState),
    [makePrefSetter],
  );
  const setScale = useMemo(
    () => makePrefSetter("scale", setScaleState),
    [makePrefSetter],
  );
  const setNaturalChase = useMemo(
    () => makePrefSetter("naturalChase", setNaturalChaseState),
    [makePrefSetter],
  );

  // Track fine pointer capability (skip for users without cat_cursor_access)
  useEffect(() => {
    if (typeof window === "undefined" || !canUseCatCursor) return;
    const mq = window.matchMedia("(pointer: fine)");
    setIsFinePointer(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setIsFinePointer(e.matches);
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    }
    return undefined;
  }, [canUseCatCursor]);

  // Load per-user preferences from localStorage immediately, then sync newer Firebase copy once
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (fbSaveTimerRef.current) {
      clearTimeout(fbSaveTimerRef.current);
      fbSaveTimerRef.current = null;
    }
    localMutationAtRef.current = 0;

    if (!accountKey || !canUseCatCursor) {
      applyPrefsToState(DEFAULT_PREFS);
      return;
    }

    let localPrefs: CatCursorPrefs | null = null;
    try {
      const raw = window.localStorage.getItem(`${STORAGE_KEY_PREFIX}${accountKey}`);
      if (raw) localPrefs = sanitizePrefs(JSON.parse(raw));
    } catch {
      // ignore storage errors
    }

    applyPrefsToState(localPrefs ?? DEFAULT_PREFS);

    let cancelled = false;
    const fbKey = sanitizeFirebaseKey(accountKey);
    void get(ref(database, `${DB_ROOT_NODE}/userPrefs/${fbKey}/catCursor`))
      .then((snap) => {
        if (cancelled || activeAccountRef.current !== accountKey || !snap.exists()) return;
        const remotePrefs = sanitizePrefs(snap.val());
        if (!remotePrefs) return;
        const remoteTs = remotePrefs.updatedAt || 0;
        const thresholdTs = Math.max(localPrefs?.updatedAt || 0, localMutationAtRef.current);
        if (remoteTs > thresholdTs) {
          applyPrefsToState(remotePrefs);
          try {
            window.localStorage.setItem(
              `${STORAGE_KEY_PREFIX}${accountKey}`,
              JSON.stringify(remotePrefs),
            );
          } catch {
            // ignore storage errors
          }
        }
      })
      .catch(() => {
        // ignore network errors
      });

    return () => {
      cancelled = true;
    };
  }, [accountKey, canUseCatCursor, applyPrefsToState]);

  const stopLoopSound = useCallback(() => {
    const a = loopAudioRef.current;
    if (a) {
      a.pause();
      a.currentTime = 0;
      loopAudioRef.current = null;
    }
    loopSoundKindRef.current = null;
  }, []);

  // Stop any playing loop sound immediately when sound/cat/permission is turned off
  useEffect(() => {
    if (!soundEnabled || !enabled || !canUseCatCursor) {
      stopLoopSound();
    }
  }, [soundEnabled, enabled, canUseCatCursor, stopLoopSound]);

  const playSound = useCallback(
    (kind: keyof typeof SOUND_FILES, force = false, isLoop = false) => {
      if (!force && !settingsRef.current.soundEnabled) return;
      if (isLoop && (kind === "sleep" || kind === "purr")) {
        if (loopAudioRef.current && loopSoundKindRef.current === kind) return;
        stopLoopSound();
      }
      const list = SOUND_FILES[kind];
      const src = list[Math.floor(Math.random() * list.length)];
      try {
        const audio = new Audio(src);
        audio.volume = kind === "sleep" || kind === "purr" ? 0.28 : 0.45;
        if (isLoop && (kind === "sleep" || kind === "purr")) {
          audio.loop = true;
          loopAudioRef.current = audio;
          loopSoundKindRef.current = kind;
        }
        const playPromise = audio.play();
        if (playPromise && typeof playPromise.then === "function") {
          playPromise
            .then(() => {
              if (isLoop && loopAudioRef.current !== audio) {
                audio.pause();
                audio.currentTime = 0;
              }
            })
            .catch(() => {
              if (isLoop && loopAudioRef.current === audio) {
                loopAudioRef.current = null;
                loopSoundKindRef.current = null;
              }
            });
        }
      } catch {
        // ignore autoplay block
      }
    },
    [stopLoopSound],
  );

  const triggerMeow = useCallback(() => {
    inputRef.current.previewCall = true;
    stateRef.current.pointerVisible = true;
    wakeLoopRef.current?.();
    playSound("meow", true);
  }, [playSound]);

  // Toggle html class for custom dot cursor
  useEffect(() => {
    if (typeof document === "undefined") return;
    const html = document.documentElement;
    const active = canUseCatCursor && isFinePointer && enabled && dotMode;
    if (active) html.classList.add("cat-dot-cursor");
    else html.classList.remove("cat-dot-cursor");
    return () => {
      html.classList.remove("cat-dot-cursor");
    };
  }, [canUseCatCursor, isFinePointer, enabled, dotMode]);

  // Emergency shortcut: Ctrl + Alt + Shift + K restores system cursor
  useEffect(() => {
    if (!canUseCatCursor) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.altKey && e.shiftKey && (e.key === "K" || e.key === "k")) {
        e.preventDefault();
        setDotMode(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [canUseCatCursor, setDotMode]);

  // Lazy-load atlas once + ONLY the active coat's sprite pages (halves VRAM & initial download)
  useEffect(() => {
    if (!isFinePointer || !canUseCatCursor || !enabled) return;
    if (atlasRef.current && imagesRef.current[coat]) {
      setLoaded(true);
      return;
    }
    let cancelled = false;
    setLoaded(false);

    async function load() {
      try {
        let atlas = atlasRef.current;
        if (!atlas) {
          const res = await fetch("/cat-cursor/atlas.json?v=2");
          if (!res.ok) return;
          atlas = (await res.json()) as Atlas;
          if (cancelled) return;
          atlasRef.current = atlas;
        }

        const pages: HTMLImageElement[] = [];
        await Promise.all(
          Array.from({ length: atlas.pages }, (_, pageIdx) =>
            new Promise<void>((resolve) => {
              const img = new Image();
              img.src = `/cat-cursor/${coat}-${pageIdx}.png?v=2`;
              img.onload = () => {
                pages[pageIdx] = img;
                // Skip eager upfront decode for rare page 2 clips (purr/dizzy/meow) to save initial RAM
                if (pageIdx < 2 && typeof img.decode === "function") {
                  img.decode().catch(() => {}).finally(resolve);
                } else {
                  resolve();
                }
              };
              img.onerror = () => resolve();
            }),
          ),
        );

        if (cancelled) return;
        imagesRef.current[coat] = pages;
        // Release the inactive coat so unused decoded textures can be GC'd
        const inactiveCoat: Coat = coat === "ginger" ? "black" : "ginger";
        delete imagesRef.current[inactiveCoat];
        setLoaded(true);
      } catch {
        // ignore load failure
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [isFinePointer, canUseCatCursor, enabled, coat]);

  // Main animation loop faithful to Shared/Motion.c using a compact 256x256 GPU-composited canvas
  useEffect(() => {
    if (!isFinePointer || !canUseCatCursor || !enabled) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    let vw = window.innerWidth;
    let vh = window.innerHeight;
    let lastDrawKey = "";
    let lastCanvasVisible = false;
    let lastCanvasTx = Number.NaN;
    let lastCanvasTy = Number.NaN;
    let lastDotVisible = false;
    let lastDotDown = false;

    const configureCanvas = () => {
      canvas.width = Math.round(CANVAS_SIZE * dpr);
      canvas.height = Math.round(CANVAS_SIZE * dpr);
      canvas.style.width = `${CANVAS_SIZE}px`;
      canvas.style.height = `${CANVAS_SIZE}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "medium";
      lastDrawKey = "";
    };
    configureCanvas();

    const resize = () => {
      vw = window.innerWidth;
      vh = window.innerHeight;
      const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
      if (nextDpr !== dpr) {
        dpr = nextDpr;
        configureCanvas();
      }
    };
    window.addEventListener("resize", resize);

    const setCanvasVisible = (visible: boolean) => {
      if (lastCanvasVisible === visible) return;
      lastCanvasVisible = visible;
      canvas.style.opacity = visible ? "1" : "0";
    };

    const spawnRipple = (rx: number, ry: number, hitScale: number) => {
      const layer = rippleLayerRef.current;
      if (!layer || hitScale <= 0) return;
      while (layer.childElementCount >= 5) {
        layer.firstElementChild?.remove();
      }
      const el = document.createElement("span");
      el.className = "cat-cursor-ripple";
      const size = Math.round(hitScale * 0.8 * 42 * 2);
      el.style.left = `${Math.round(rx)}px`;
      el.style.top = `${Math.round(ry)}px`;
      el.style.width = `${size}px`;
      el.style.height = `${size}px`;
      let removed = false;
      const cleanup = () => {
        if (removed) return;
        removed = true;
        el.remove();
      };
      el.addEventListener("animationend", cleanup, { once: true });
      window.setTimeout(cleanup, 600);
      layer.appendChild(el);
    };

    const updateDotDOM = (x: number, y: number, visible: boolean, down: boolean) => {
      const dot = dotRef.current;
      if (!dot) return;
      const show = visible && settingsRef.current.enabled && settingsRef.current.dotMode;
      if (lastDotVisible !== show) {
        lastDotVisible = show;
        dot.style.opacity = show ? "1" : "0";
      }
      if (!show) return;
      dot.style.transform = `translate3d(${x}px, ${y}px, 0)${down ? " scale(0.84)" : ""}`;
      if (lastDotDown !== down) {
        lastDotDown = down;
        dot.classList.toggle("cat-cursor-dot--down", down);
      }
    };

    const buttonBit = (btn: number) =>
      btn === 0 ? CC_BUTTON_LEFT : btn === 2 ? CC_BUTTON_RIGHT : btn === 1 ? CC_BUTTON_MIDDLE : 0;

    const onPointerMove = (e: PointerEvent) => {
      inputRef.current.x = e.clientX;
      inputRef.current.y = e.clientY;
      stateRef.current.pointerVisible = true;
      updateDotDOM(e.clientX, e.clientY, true, (inputRef.current.held & CC_BUTTON_LEFT) !== 0);
      startLoop();
    };

    const onPointerDown = (e: PointerEvent) => {
      inputRef.current.x = e.clientX;
      inputRef.current.y = e.clientY;
      stateRef.current.pointerVisible = true;
      const bit = buttonBit(e.button);
      inputRef.current.held |= bit;

      const target = e.target as HTMLElement | null;
      if (!target?.closest("[data-cat-cursor-ui]")) {
        inputRef.current.pressed |= bit;
      }
      updateDotDOM(e.clientX, e.clientY, true, (inputRef.current.held & CC_BUTTON_LEFT) !== 0);
      startLoop();
    };

    const onPointerUp = (e: PointerEvent) => {
      const bit = buttonBit(e.button);
      inputRef.current.held &= ~bit;
      updateDotDOM(
        inputRef.current.x,
        inputRef.current.y,
        stateRef.current.pointerVisible,
        (inputRef.current.held & CC_BUTTON_LEFT) !== 0,
      );
    };

    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) > 1) {
        inputRef.current.scroll += e.deltaY > 0 ? 1 : -1;
        startLoop();
      }
    };

    const onPointerLeave = () => {
      stateRef.current.pointerVisible = false;
      stopLoopSound();
      updateDotDOM(0, 0, false, false);
      setCanvasVisible(false);
    };

    const onBlur = () => {
      inputRef.current.held = 0;
    };

    let rafId = 0;
    let lastStepMs = 0;

    const startLoop = () => {
      if (rafId === 0 && !document.hidden && stateRef.current.pointerVisible) {
        rafId = window.requestAnimationFrame(tick);
      }
    };
    wakeLoopRef.current = startLoop;

    const tick = () => {
      if (document.hidden || !stateRef.current.pointerVisible) {
        rafId = 0;
        setCanvasVisible(false);
        return;
      }
      rafId = window.requestAnimationFrame(tick);
      const nowMs = performance.now();
      const now = nowMs / 1000;
      const {
        enabled: isOn,
        coat: activeCoat,
        scale: userScale,
        naturalChase: useNaturalChase,
      } = settingsRef.current;

      const atlas = atlasRef.current;
      const pages = imagesRef.current[activeCoat];
      const s = stateRef.current;
      if (!isOn || !atlas || !pages || pages.length === 0) {
        setCanvasVisible(false);
        return;
      }

      const inp = inputRef.current;
      // Throttle slow resting states (sleep/sit/idle) to ~10fps when cursor is stationary
      if (
        s.ready &&
        !s.dragging &&
        now >= s.until &&
        s.impacts.length === 0 &&
        (s.previous === "sleep" || s.previous === "sit" || s.previous === "idle") &&
        s.bodySpeed < 2 &&
        inp.pressed === 0 &&
        inp.scroll === 0 &&
        !inp.previewCall &&
        Math.hypot(inp.x - s.lastX, inp.y - s.lastY) < 0.5 &&
        Math.hypot(inp.x - s.bodyX, inp.y - s.bodyY) < 90 * userScale &&
        nowMs - lastStepMs < 100
      ) {
        return;
      }
      lastStepMs = nowMs;
      const x = inp.x;
      const y = inp.y;
      const held = inp.held;
      const pressedIn = inp.pressed;
      const scroll = inp.scroll;
      const previewCall = inp.previewCall;
      inp.pressed = 0;
      inp.scroll = 0;
      inp.previewCall = false;

      const durationOf = (action: Action, paw: number) =>
        atlas.clips[clipFor(action, paw, false)]?.duration ?? 0.5;

      const begin = (effect: Action) => {
        s.effect = effect;
        s.started = now;
        s.until = now + durationOf(effect, s.paw);
      };

      // Reset stale state (same as cc_step)
      if (!s.ready || now - s.lastTime > 2 || now < s.lastTime) {
        stopLoopSound();
        const carry = !s.ready && s.dragging && (held & CC_BUTTON_LEFT) !== 0;
        const fresh = initialMotion();
        fresh.pointerVisible = s.pointerVisible;
        fresh.lastTime = now;
        fresh.lastActive = now;
        fresh.lastX = x;
        fresh.lastY = y;
        fresh.downX = x;
        fresh.downY = y;
        fresh.previousHeld = s.previousHeld;
        fresh.dragging = carry;
        fresh.heading = carry ? s.heading : 2.65;
        fresh.stride = carry ? s.stride : 0;
        fresh.dragMovedAt = carry ? s.dragMovedAt : 0;
        fresh.previous = carry ? "stretch" : "idle";
        fresh.actionSince = now;
        Object.assign(s, fresh);
      }

      const dt = limit(now - s.lastTime, 1 / 500, 0.1);
      const dx = x - s.lastX;
      const dy = y - s.lastY;
      const distance = Math.hypot(dx, dy);

      if (distance > 0.3 && distance < 360) {
        const turn = remainder(Math.atan2(dy, dx) - s.heading, CIRCLE);
        s.heading += follow(0, turn, 33, dt);
      }
      s.speed = follow(s.speed, Math.min(distance / dt, 2200), 14, dt);

      // interact() from Motion.c
      let pendingSound: keyof typeof SOUND_FILES | "stop" | "tap_pending" | "both_pending" | null =
        null;
      const pressed = pressedIn | (held & ~s.previousHeld);
      s.previousHeld = held;

      if (pressed & CC_BUTTON_LEFT) {
        s.downX = x;
        s.downY = y;
        s.dragging = false;
        s.dragMovedAt = 0;
      }
      s.dragging =
        (held & CC_BUTTON_LEFT) !== 0 &&
        (s.dragging || Math.hypot(x - s.downX, y - s.downY) > 5);

      const moved = Math.abs(dx) + Math.abs(dy) > 0.01;
      if (s.dragging && moved) s.dragMovedAt = now;
      if (moved || pressed || held || scroll !== 0 || previewCall) {
        s.lastActive = now;
      }

      if (previewCall) {
        begin("meow");
      } else if (pressed) {
        s.paw = pressed;
        begin("pounce");
        const both =
          (pressed & CC_BUTTON_MIDDLE) !== 0 ||
          ((pressed & CC_BUTTON_LEFT) !== 0 && (pressed & CC_BUTTON_RIGHT) !== 0);
        pendingSound = both ? "both_pending" : "tap_pending";
      } else if (scroll !== 0 && !reducedMotion && !s.dragging) {
        if (s.effect !== "roll" || now >= s.until) {
          s.reverseRoll = scroll < 0;
          begin("roll");
          pendingSound = "roll";
        }
      } else if (moved && (s.previous === "sleep" || s.previous === "lie")) {
        begin("wake");
      } else if (moved && s.effect === "wake" && s.speed > 85 && now - s.started > 0.12) {
        s.until = now;
      } else {
        // shake() from Motion.c
        if (held || reducedMotion || now < s.shakeAfter || distance > 240) {
          s.sweep = 0;
          s.reversals = 0;
        } else if (Math.abs(dx) + Math.abs(dy) >= 1) {
          if (now - s.reversed > 0.36 || s.sweep === 0) {
            s.shakeAxis = Math.atan2(dy, dx);
            s.reversed = now;
            s.reversals = 0;
            s.sweep = distance;
          } else {
            const along = dx * Math.cos(s.shakeAxis) + dy * Math.sin(s.shakeAxis);
            if (s.sweep * along >= 0 || Math.abs(s.sweep) < 13) {
              s.sweep += along;
            } else if (Math.abs(along) >= 1) {
              const spd = Math.abs(s.sweep) / Math.max(0.016, now - s.reversed);
              s.reversed = now;
              s.sweep = along;
              if (++s.reversals >= 3) {
                const fast = spd > 780;
                begin(fast ? "dizzy" : "purr");
                s.shakeAfter = s.until + 0.45;
                s.reversals = 0;
                pendingSound = fast ? "fall" : "purr";
              }
            }
          }
        }
      }

      // Natural Chase Physics (toggleable) vs Classic Motion.c tracking
      const sc = userScale;
      const sizeFactor = 0.72 + 0.46 * sc;
      const rawDistToCursor = s.ready ? Math.hypot(x - s.bodyX, y - s.bodyY) : 0;
      const restAngle =
        useNaturalChase && s.ready && rawDistToCursor > 90 * sc && !s.dragging
          ? Math.atan2(y - s.bodyY, x - s.bodyX)
          : s.heading;

      let tx = limit(x - 39 * sc * Math.cos(restAngle), 36 * sc, vw - 36 * sc);
      let ty = limit(y - 24 * sc - 15 * sc * Math.sin(restAngle), 48 * sc, vh - 36 * sc);
      if (Math.hypot(tx - x, ty - y) < 28 * sc) {
        const side = x < vw * 0.5 ? 1 : -1;
        tx = limit(x + side * 36 * sc, 36 * sc, vw - 36 * sc);
      }

      if (!s.ready || (!useNaturalChase && distance > 360)) {
        s.bodyX = tx;
        s.bodyY = ty;
        s.velX = 0;
        s.velY = 0;
        s.bodySpeed = 0;
        s.yaw = Math.atan2((y - ty - 24 * sc) / 0.375, x - tx);
      }

      const oldX = s.bodyX;
      const oldY = s.bodyY;

      if (useNaturalChase) {
        if (reducedMotion) {
          s.bodyX = follow(oldX, tx, 28, dt);
          s.bodyY = follow(oldY, ty, 28, dt);
          s.velX = (s.bodyX - oldX) / dt;
          s.velY = (s.bodyY - oldY) / dt;
        } else if (s.dragging) {
          s.bodyX = follow(oldX, tx, 34, dt);
          s.bodyY = follow(oldY, ty, 34, dt);
          s.velX = (s.bodyX - oldX) / dt;
          s.velY = (s.bodyY - oldY) / dt;
        } else {
          const toX = tx - s.bodyX;
          const toY = ty - s.bodyY;
          const dist = Math.hypot(toX, toY);
          const maxRunSpeed = 640 * sizeFactor;
          const slowRadius = 190 * sizeFactor;

          if (dist < 2.5 && s.bodySpeed < 18) {
            s.velX = follow(s.velX, 0, 22, dt);
            s.velY = follow(s.velY, 0, 22, dt);
          } else {
            const desiredSpeed =
              dist > slowRadius
                ? maxRunSpeed
                : maxRunSpeed * Math.pow(dist / slowRadius, 0.78);
            const desVx = dist > 0.001 ? (toX / dist) * desiredSpeed : 0;
            const desVy = dist > 0.001 ? (toY / dist) * desiredSpeed : 0;
            const curSpeed = Math.hypot(s.velX, s.velY);
            const steerRate = desiredSpeed > curSpeed ? 11.5 : 14.5;
            s.velX = follow(s.velX, desVx, steerRate, dt);
            s.velY = follow(s.velY, desVy, steerRate, dt);

            const nextSpeed = Math.hypot(s.velX, s.velY);
            if (nextSpeed > maxRunSpeed) {
              const clampScale = maxRunSpeed / nextSpeed;
              s.velX *= clampScale;
              s.velY *= clampScale;
            }
          }

          s.bodyX = limit(s.bodyX + s.velX * dt, 36 * sc, vw - 36 * sc);
          s.bodyY = limit(s.bodyY + s.velY * dt, 48 * sc, vh - 36 * sc);
        }
      } else {
        const rate = reducedMotion ? 85 : s.dragging ? 43 : 26;
        s.bodyX = follow(oldX, tx, rate, dt);
        s.bodyY = follow(oldY, ty, rate, dt);

        const leashDx = x - s.bodyX;
        const leashDy = y - s.bodyY;
        const gap = Math.hypot(leashDx, leashDy);
        const maxGap = 57 * sc;
        if (gap > maxGap) {
          s.bodyX = x - (leashDx * maxGap) / gap;
          s.bodyY = y - (leashDy * maxGap) / gap;
        }
        s.velX = 0;
        s.velY = 0;
      }

      const travel = Math.hypot(s.bodyX - oldX, s.bodyY - oldY);
      s.bodySpeed = useNaturalChase ? follow(s.bodySpeed, travel / dt, 18, dt) : s.speed;

      const distRemainingToTarget = Math.hypot(tx - s.bodyX, ty - s.bodyY);
      if (useNaturalChase && (s.bodySpeed > 18 || distRemainingToTarget > 18 * sc)) {
        s.lastActive = now;
      }
      if (
        useNaturalChase &&
        s.effect === "wake" &&
        distRemainingToTarget > 45 * sc &&
        now - s.started > 0.14
      ) {
        s.until = now;
      }

      const gdx = x - s.bodyX;
      const gdy = y - s.bodyY;
      if (useNaturalChase && s.bodySpeed > 45 && !s.dragging && Math.hypot(s.velX, s.velY) > 20) {
        const turn = remainder(Math.atan2(s.velY / 0.375, s.velX) - s.yaw, CIRCLE);
        s.yaw += follow(0, turn, 18, dt);
      } else if (Math.hypot(gdx, gdy - 24 * sc) > 3) {
        const turn = remainder(Math.atan2((gdy - 24 * sc) / 0.375, gdx) - s.yaw, CIRCLE);
        s.yaw += follow(0, turn, useNaturalChase ? 15 : 21, dt);
      }

      // choose()
      const rest = now - s.lastActive;
      let action: Action = "idle";
      if (s.dragging) action = "stretch";
      else if (now < s.until) action = s.effect;
      else if (rest >= 6.5 + durationOf("lie", 0)) action = "sleep";
      else if (rest >= 6.5) action = "lie";
      else if (rest >= 1.8) action = "sit";
      else if (useNaturalChase) {
        if (s.bodySpeed > (s.previous === "run" ? 220 * sizeFactor : 290 * sizeFactor)) {
          action = "run";
        } else if (s.bodySpeed > (s.previous === "walk" ? 14 : 26)) {
          action = "walk";
        }
      } else if (s.speed > (s.previous === "run" ? 245 : 345)) {
        action = "run";
      } else if (s.speed > (s.previous === "walk" ? 10 : 20)) {
        action = "walk";
      }

      // transition_sound() from Motion.c
      if (pendingSound === null && !previewCall && s.previous !== action) {
        if (action === "stretch") pendingSound = "rub";
        else if (s.previous === "stretch") pendingSound = "drop";
        else if (action === "sleep") pendingSound = "sleep";
        else if (s.previous === "sleep" || s.previous === "purr" || s.previous === "dizzy") {
          pendingSound = "stop";
        }
      }

      const progress = limit((now - s.started) / Math.max(0.001, s.until - s.started), 0, 1);
      if (s.previous !== action) s.actionSince = now;
      let actionTime = action === "lie" ? rest - 6.5 : now - s.actionSince;

      let frameX = s.bodyX;
      let frameY = s.bodyY;

      // cc_align_paw() — gated by distance in Natural Chase mode so far clicks never teleport
      if (
        action === "pounce" &&
        (!useNaturalChase || Math.hypot(x - s.bodyX, y - s.bodyY) <= 115 * sc)
      ) {
        const pc = atlas.clips[pounceClipFor(s.paw)];
        if (pc?.hitAnchors && pc.srcFrames && pc.hit !== undefined) {
          const vIdx = viewIndex(pc.views, s.yaw);
          const anchor = pc.hitAnchors[vIdx];
          if (anchor) {
            let ax = x - anchor[0] * sc;
            let ay = y - anchor[1] * sc;
            const margin = 30 * sc;
            ax = Math.min(vw - margin, Math.max(margin, ax));
            ay = Math.min(vh - margin, Math.max(margin, ay));
            const t = progress * (pc.srcFrames - 1);
            const ramp = limit(
              Math.min(t / (pc.hit - 0.5), (pc.srcFrames - 1 - t) / (pc.srcFrames - 1.5 - pc.hit)),
              0,
              1,
            );
            const weight = ramp * ramp * (3 - 2 * ramp);
            frameX += (ax - frameX) * weight;
            frameY += (ay - frameY) * weight;
          }
        }
      }

      // dragWalking & stride sync
      let dragWalking = false;
      if (action === "stretch") {
        dragWalking = s.dragMovedAt > 0 && now - s.dragMovedAt < 0.1;
        if (!dragWalking && s.dragMovedAt > 0) actionTime = now - s.dragMovedAt - 0.1;
      }
      if (action === "walk" || action === "run" || dragWalking) {
        const strideLen = (
          dragWalking
            ? 32 * 0.85
            : useNaturalChase
              ? action === "run"
                ? 240
                : 78
              : action === "run"
                ? 80
                : 32
        ) * sc;
        const maxRate = reducedMotion ? 10 : useNaturalChase ? 34 : 27;
        const movedDist = dragWalking ? distance : travel;
        s.stride = (s.stride + Math.min((movedDist * CIRCLE) / strideLen, dt * maxRate)) % CIRCLE;
      }

      // Queue & fire paw impacts (from Motion.c impacts())
      if (pendingSound === "tap_pending" || pendingSound === "both_pending") {
        const pc = atlas.clips[pounceClipFor(s.paw)];
        const delay = pc?.hitDelay ?? 0.12;
        s.impacts.push({
          x,
          y,
          start: now + delay,
          scale: reducedMotion ? 0 : sc * (pendingSound === "both_pending" ? 1.4 : 1),
          paw: s.paw,
          delivered: false,
        });
        if (s.impacts.length > 5) s.impacts.shift();
        pendingSound = null;
      }

      const alive: Impact[] = [];
      for (const hit of s.impacts) {
        const elapsed = now - hit.start;
        if (elapsed >= 0.5 || (!hit.delivered && s.dragging && (hit.paw & CC_BUTTON_LEFT))) {
          continue;
        }
        if (elapsed >= 0 && !hit.delivered) {
          hit.delivered = true;
          const both =
            (hit.paw & CC_BUTTON_MIDDLE) !== 0 ||
            ((hit.paw & CC_BUTTON_LEFT) !== 0 && (hit.paw & CC_BUTTON_RIGHT) !== 0);
          playSound(both ? "pats" : "pat");
          if (hit.scale > 0) spawnRipple(hit.x, hit.y, hit.scale);
        }
        if (!hit.delivered) alive.push(hit);
      }
      s.impacts = alive;

      // Enforce airtight loop-sound lifecycle: never let sleep/purr keep playing outside sleep/purr
      if (action !== "sleep" && action !== "purr" && loopAudioRef.current) {
        stopLoopSound();
      }
      if (action === "sleep") {
        if (loopSoundKindRef.current !== "sleep" && settingsRef.current.soundEnabled) {
          playSound("sleep", false, true);
        }
      } else if (action === "purr" && pendingSound === "purr") {
        if (loopSoundKindRef.current !== "purr" && settingsRef.current.soundEnabled) {
          playSound("purr", false, true);
        }
      }

      if (
        pendingSound &&
        pendingSound !== "stop" &&
        pendingSound !== "sleep" &&
        pendingSound !== "purr"
      ) {
        playSound(pendingSound);
      }

      // Sample sprite matching sample_index() in Shared/CatArt.c
      const cname = clipFor(action, s.paw, dragWalking);
      const clip = atlas.clips[cname] || atlas.clips.idle;
      const vIdx = viewIndex(clip.views, s.yaw);
      let fIdx = 0;

      if (action === "stretch") {
        const phase = dragWalking ? s.stride / CIRCLE : actionTime / clip.duration;
        fIdx = Math.floor((phase - Math.floor(phase)) * clip.frames) % clip.frames;
      } else if (action === "walk" || action === "run") {
        const phase = s.stride / CIRCLE;
        fIdx = Math.floor((phase - Math.floor(phase)) * clip.frames) % clip.frames;
      } else if (action === "roll") {
        const phase = s.reverseRoll ? 1 - progress : progress;
        fIdx = Math.floor((phase - Math.floor(phase)) * clip.frames) % clip.frames;
      } else if (action === "lie") {
        fIdx = Math.round(Math.min(1, actionTime / clip.duration) * (clip.frames - 1));
      } else if (
        action === "wake" ||
        action === "pounce" ||
        action === "purr" ||
        action === "dizzy" ||
        action === "meow"
      ) {
        fIdx = Math.round(progress * (clip.frames - 1));
      } else {
        const phase = actionTime / clip.duration;
        fIdx = Math.floor((phase - Math.floor(phase)) * clip.frames) % clip.frames;
      }

      const cellIdx = clip.start + vIdx * clip.frames + fIdx;
      const pageIdx = Math.floor(cellIdx / atlas.perPage);
      const localIdx = cellIdx % atlas.perPage;
      const pageImg = pages[pageIdx];
      if (pageImg) {
        const drawKey = `${activeCoat}:${cellIdx}:${sc}`;
        if (drawKey !== lastDrawKey) {
          lastDrawKey = drawKey;
          const col = localIdx % atlas.cols;
          const row = Math.floor(localIdx / atlas.cols);
          const drawSide = TILE_PX * sc;
          ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
          ctx.drawImage(
            pageImg,
            col * atlas.cell,
            row * atlas.cell,
            atlas.cell,
            atlas.cell,
            (CANVAS_SIZE - drawSide) * 0.5,
            (CANVAS_SIZE - drawSide) * 0.5,
            drawSide,
            drawSide,
          );
        }

        const tx = Math.round(frameX - CANVAS_SIZE * 0.5);
        const ty = Math.round(frameY - CANVAS_SIZE * 0.5);
        if (tx !== lastCanvasTx || ty !== lastCanvasTy) {
          lastCanvasTx = tx;
          lastCanvasTy = ty;
          canvas.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;
        }
        setCanvasVisible(true);
      }

      s.ready = true;
      s.previous = action;
      s.lastX = x;
      s.lastY = y;
      s.lastTime = now;
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
        stopLoopSound();
        setCanvasVisible(false);
      } else {
        startLoop();
      }
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true, capture: true });
    window.addEventListener("pointerdown", onPointerDown, { passive: true, capture: true });
    window.addEventListener("pointerup", onPointerUp, { passive: true, capture: true });
    window.addEventListener("wheel", onWheel, { passive: true, capture: true });
    window.addEventListener("blur", onBlur);
    document.addEventListener("mouseleave", onPointerLeave);
    document.addEventListener("visibilitychange", onVisibilityChange);

    startLoop();

    return () => {
      wakeLoopRef.current = null;
      if (rafId) window.cancelAnimationFrame(rafId);
      stopLoopSound();
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onPointerMove, { capture: true });
      window.removeEventListener("pointerdown", onPointerDown, { capture: true });
      window.removeEventListener("pointerup", onPointerUp, { capture: true });
      window.removeEventListener("wheel", onWheel, { capture: true });
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("mouseleave", onPointerLeave);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [isFinePointer, canUseCatCursor, enabled, playSound, stopLoopSound]);

  const contextValue = useMemo<CatCursorContextValue>(
    () => ({
      enabled,
      setEnabled,
      coat,
      setCoat,
      dotMode,
      setDotMode,
      soundEnabled,
      setSoundEnabled,
      scale,
      setScale,
      naturalChase,
      setNaturalChase,
      isFinePointer,
      canUse: canUseCatCursor,
      loaded,
      triggerMeow,
    }),
    [
      enabled,
      setEnabled,
      coat,
      setCoat,
      dotMode,
      setDotMode,
      soundEnabled,
      setSoundEnabled,
      scale,
      setScale,
      naturalChase,
      setNaturalChase,
      isFinePointer,
      canUseCatCursor,
      loaded,
      triggerMeow,
    ],
  );

  return (
    <CatCursorContext.Provider value={contextValue}>
      {children}
      {isFinePointer && canUseCatCursor && enabled && (
        <>
          <div
            ref={rippleLayerRef}
            aria-hidden="true"
            className="fixed inset-0 pointer-events-none overflow-hidden"
            style={{ zIndex: 2147483644 }}
          />
          <canvas
            ref={canvasRef}
            aria-hidden="true"
            className="fixed top-0 left-0 pointer-events-none"
            style={{ zIndex: 2147483645, opacity: 0, willChange: "transform" }}
          />
          <div
            ref={dotRef}
            aria-hidden="true"
            className="cat-cursor-dot"
            style={{ opacity: 0 }}
          />
        </>
      )}
    </CatCursorContext.Provider>
  );
}

/**
 * Hand-crafted vector icon matching the reference tabby cat illustration.
 * Switches palette cleanly between ginger (#E8832A) and black (#282830).
 */
function CatCursorIcon({ coat, enabled }: { coat: Coat; enabled: boolean }) {
  const isGinger = coat === "ginger";
  const fur = isGinger ? "#E8832A" : "#282830";
  const stripe = isGinger ? "#A84812" : "#4A4B58";
  const sclera = isGinger ? "#F6F0D8" : "#F3F4F6";
  const pupil = "#1B1410";

  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={`shrink-0 transition ${enabled ? "" : "opacity-45 grayscale"}`}
    >
      {/* Sticker-style white outer border + cat head & peeking shoulder silhouette */}
      <path
        d="M9.6 32C9.6 29.8 10 27.6 10.6 26.2C9.4 25.4 7.7 23.7 7.1 21.8C6.6 20.1 6.7 17.8 7.3 15.6C7.8 13.7 8.8 10.7 10.1 9.1C10.9 8.1 11.7 8.3 12.1 9.6C12.5 10.9 13 11.9 13.6 12.6C14.1 12.5 14.7 12.4 15.2 12.5C15.9 11.7 16.8 10.2 17.8 9.2C18.6 8.4 19.3 8.8 19.7 10.2C20.3 12.3 20.9 15.4 21.4 18.2C22 21.4 24.4 26.2 26.8 32Z"
        fill={fur}
        stroke="#FFFFFF"
        strokeWidth="1.9"
        strokeLinejoin="round"
        paintOrder="stroke fill"
      />

      {/* 3 slanted forehead stripes */}
      <path d="M12.2 15.6C12.6 14.5 13.4 13.7 14.1 13.3" stroke={stripe} strokeWidth="1.15" strokeLinecap="round" />
      <path d="M14.1 16.3C14.7 15.0 15.6 14.1 16.5 13.6" stroke={stripe} strokeWidth="1.15" strokeLinecap="round" />
      <path d="M16.1 16.7C16.7 15.6 17.4 14.8 18.1 14.4" stroke={stripe} strokeWidth="1.1" strokeLinecap="round" />

      {/* 2 cheek stripes */}
      <path d="M19.3 21.9C20.2 21.6 20.9 21.5 21.6 21.7" stroke={stripe} strokeWidth="1.1" strokeLinecap="round" />
      <path d="M19.5 23.4C20.5 23.0 21.2 22.8 22.0 22.9" stroke={stripe} strokeWidth="1.1" strokeLinecap="round" />

      {/* 3 curved back/shoulder stripes */}
      <path d="M22.2 24.9C22.9 26.1 23.4 27.6 23.7 29.4" stroke={stripe} strokeWidth="1.35" strokeLinecap="round" />
      <path d="M23.5 26.6C24.2 27.7 24.8 29.2 25.2 31.1" stroke={stripe} strokeWidth="1.3" strokeLinecap="round" />
      <path d="M24.8 28.9C25.3 29.7 25.7 30.6 26.0 31.7" stroke={stripe} strokeWidth="1.15" strokeLinecap="round" />

      {/* Left oval eye */}
      <ellipse cx="9.8" cy="20.4" rx="2.05" ry="2.85" fill={sclera} />
      <ellipse cx="9.5" cy="20.5" rx="1.25" ry="1.95" fill={pupil} />

      {/* Right round eye */}
      <ellipse cx="15.3" cy="20.7" rx="2.95" ry="3.05" fill={sclera} />
      <ellipse cx="15.1" cy="20.8" rx="1.95" ry="2.05" fill={pupil} />
    </svg>
  );
}

/**
 * Compact cat-face icon button placed right next to the Dark Theme toggle in Header.tsx.
 * Because this popover lives inside Header (z-20/z-50) while the cat canvas renders at
 * zIndex 2147483645, the cat & dot cursor ALWAYS render on top of the settings panel.
 */
export function CatCursorHeaderControl() {
  const ctx = useContext(CatCursorContext);
  const [panelOpen, setPanelOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!panelOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) {
        setPanelOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPanelOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [panelOpen]);

  useEffect(() => {
    if (!ctx?.canUse && panelOpen) setPanelOpen(false);
  }, [ctx?.canUse, panelOpen]);

  if (!ctx || !ctx.isFinePointer || !ctx.canUse) return null;

  const {
    enabled,
    setEnabled,
    coat,
    setCoat,
    dotMode,
    setDotMode,
    soundEnabled,
    setSoundEnabled,
    scale,
    setScale,
    naturalChase,
    setNaturalChase,
    loaded,
    triggerMeow,
  } = ctx;

  const scalePct = Math.max(0, Math.min(100, ((scale - 0.6) / (1.4 - 0.6)) * 100));

  return (
    <div ref={containerRef} data-cat-cursor-ui="true" className="relative shrink-0">
      <SahoTooltip
        content={enabled ? "Cài đặt Cat Cursor (Đang bật)" : "Cài đặt Cat Cursor (Đang tắt)"}
        placement="bottom"
        disabled={panelOpen}
      >
        <button
          type="button"
          onClick={() => setPanelOpen((v) => !v)}
          aria-label="Cài đặt Cat Cursor"
          aria-expanded={panelOpen}
          className={`w-8 h-8 rounded-[8px] border flex items-end justify-center overflow-hidden transition cursor-pointer ${
            panelOpen
              ? "bg-[rgba(24,144,255,0.08)] border-[#1890FF]"
              : "bg-white dark:bg-slate-900 border-[#E8E9EF] dark:border-slate-800 hover:border-[#1890FF]"
          }`}
        >
          <CatCursorIcon coat={coat} enabled={enabled} />
        </button>
      </SahoTooltip>

      {panelOpen && (
        <div className="absolute right-0 top-full mt-2 w-[276px] rounded-[12px] border border-[#E8E9EF] dark:border-slate-700 bg-white dark:bg-slate-900 shadow-[0_12px_32px_rgba(29,32,42,0.14)] dark:shadow-[0_12px_32px_rgba(0,0,0,0.45)] overflow-hidden z-50 select-none text-[13px] text-[#1D202A] dark:text-slate-100">
          {/* Header */}
          <div className="px-3.5 py-2.5 border-b border-[#E8E9EF] dark:border-slate-800 bg-[#F8FAFB] dark:bg-slate-800/70 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-6 h-6 rounded-[6px] bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-700 flex items-end justify-center overflow-hidden shrink-0">
                <CatCursorIcon coat={coat} enabled={enabled} />
              </span>
              <span className="text-[13px] font-bold text-[#1D202A] dark:text-slate-100 truncate">
                Cat Cursor
              </span>
            </div>
            <SahoStatusTag variant={loaded ? "success" : "neutral"} showDot size="sm">
              {loaded ? "Sẵn sàng" : "Đang tải"}
            </SahoStatusTag>
          </div>

          {/* Body */}
          <div className="p-3.5 space-y-3">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-medium text-[#1D202A] dark:text-slate-200">
                  Bật mèo
                </span>
                <SahoToggle size="sm" checked={enabled} onChange={setEnabled} />
              </div>

              <div className="flex items-center justify-between">
                <span className="text-[13px] font-medium text-[#1D202A] dark:text-slate-200">
                  Con trỏ chấm tròn
                </span>
                <SahoToggle size="sm" checked={dotMode} onChange={setDotMode} />
              </div>

              <div className="flex items-center justify-between">
                <span className="text-[13px] font-medium text-[#1D202A] dark:text-slate-200">
                  Âm thanh
                </span>
                <SahoToggle size="sm" checked={soundEnabled} onChange={setSoundEnabled} />
              </div>

              <div className="flex items-center justify-between gap-2">
                <SahoTooltip
                  content="Bật: mèo tăng tốc chạy đuổi theo chuột thật hơn · Tắt: bám sát con trỏ kiểu mặc định"
                  placement="left"
                >
                  <span className="text-[13px] font-medium text-[#1D202A] dark:text-slate-200 cursor-help">
                    Chạy đuổi tự nhiên
                  </span>
                </SahoTooltip>
                <SahoToggle size="sm" checked={naturalChase} onChange={setNaturalChase} />
              </div>
            </div>

            <div className="h-px bg-[#E8E9EF] dark:bg-slate-800" />

            {/* Size Slider */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-medium text-[#1D202A] dark:text-slate-200">
                  Kích thước
                </span>
                <SahoStatusTag
                  variant="info"
                  shape="tag"
                  size="sm"
                  className="tabular-nums font-semibold"
                >
                  {Math.round(scale * 100)}%
                </SahoStatusTag>
              </div>
              <div className="relative h-5 flex items-center group">
                <div className="w-full h-[6px] rounded-full bg-[#F3F4F7] dark:bg-slate-800 overflow-hidden pointer-events-none">
                  <div
                    className="h-full rounded-full bg-[#1890FF]"
                    style={{ width: `${scalePct}%` }}
                  />
                </div>
                <span
                  aria-hidden="true"
                  className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[14px] h-[14px] rounded-full bg-white border-2 border-[#1890FF] shadow-[0_1px_3px_rgba(24,144,255,0.35)] group-hover:shadow-[0_0_0_4px_rgba(24,144,255,0.16)] pointer-events-none transition-shadow"
                  style={{ left: `calc(${scalePct}% + ${7 - scalePct * 0.14}px)` }}
                />
                <input
                  type="range"
                  min={0.6}
                  max={1.4}
                  step={0.05}
                  value={scale}
                  onChange={(e) => setScale(parseFloat(e.target.value))}
                  aria-label="Kích thước mèo"
                  className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                />
              </div>
            </div>

            {/* Coat Segmented Control */}
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-medium text-[#1D202A] dark:text-slate-200">
                Màu lông
              </span>
              <div className="inline-grid grid-cols-2 p-[2px] rounded-[8px] bg-[#F3F4F7] dark:bg-slate-800 border border-[#E8E9EF] dark:border-slate-700">
                <button
                  type="button"
                  onClick={() => setCoat("black")}
                  className={`h-[26px] px-2.5 rounded-[6px] text-[12px] font-medium inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
                    coat === "black"
                      ? "bg-white dark:bg-slate-900 text-[#1D202A] dark:text-slate-100 shadow-2xs"
                      : "text-[#838899] dark:text-slate-400 hover:text-[#1D202A] dark:hover:text-slate-200"
                  }`}
                >
                  <span className="w-2.5 h-2.5 rounded-full bg-[#282830] border border-black/10 dark:border-white/20 shrink-0" />
                  Đen
                </button>
                <button
                  type="button"
                  onClick={() => setCoat("ginger")}
                  className={`h-[26px] px-2.5 rounded-[6px] text-[12px] font-medium inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
                    coat === "ginger"
                      ? "bg-white dark:bg-slate-900 text-[#1D202A] dark:text-slate-100 shadow-2xs"
                      : "text-[#838899] dark:text-slate-400 hover:text-[#1D202A] dark:hover:text-slate-200"
                  }`}
                >
                  <span className="w-2.5 h-2.5 rounded-full bg-[#E8832A] border border-black/10 shrink-0" />
                  Cam
                </button>
              </div>
            </div>
          </div>

          {/* Footer */}
          <div className="px-3.5 py-2.5 border-t border-[#E8E9EF] dark:border-slate-800 bg-[#F8FAFB] dark:bg-slate-800/50 space-y-2">
            <button
              type="button"
              onClick={triggerMeow}
              className="w-full h-[32px] rounded-[8px] bg-[#1890FF] hover:bg-[#40A9FF] active:bg-[#096DD9] text-white text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 shadow-[0_2px_6px_rgba(24,144,255,0.24)] transition cursor-pointer"
            >
              <Volume2 className="w-3.5 h-3.5" />
              <span>Meow!</span>
            </button>

            <div className="flex items-center justify-between text-[11px] text-[#838899] dark:text-slate-400">
              <span>Khôi phục con trỏ</span>
              <kbd className="px-1.5 py-0.5 rounded-[4px] bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-700 font-mono text-[10px] font-medium text-[#525766] dark:text-slate-300">
                Ctrl+Alt+Shift+K
              </kbd>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
