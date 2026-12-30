'use client';

import React, { useState, useEffect, useRef } from 'react';
import {
  getCachedDecryptedImageUrl,
  loadDecryptedImageUrl,
  isEncryptedImageHost,
  subscribeDecryptedImage,
  acquireDecryptedImageRef,
  releaseDecryptedImageRef,
} from '../../lib/imageCryptoHelper';
import { Loader2, ImageOff, RotateCw } from 'lucide-react';

interface DecryptedImageProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  src: string;
  fallbackAlt?: string;
  compact?: boolean;
}

export const DecryptedImage: React.FC<DecryptedImageProps> = ({
  src,
  alt,
  fallbackAlt = 'Ảnh',
  compact = false,
  className = '',
  style,
  onClick,
  onDoubleClick,
  draggable = false,
  ...props
}) => {
  const initialCached = src ? getCachedDecryptedImageUrl(src) : null;
  const [decryptedSrc, setDecryptedSrc] = useState<string | null>(initialCached);
  const [isLoading, setIsLoading] = useState<boolean>(Boolean(src) && !initialCached);
  const [hasError, setHasError] = useState<boolean>(!src);
  const [retryTick, setRetryTick] = useState<number>(0);
  const autoRetriedForSrcRef = useRef<string | null>(null);

  useEffect(() => {
    if (!src) return;
    acquireDecryptedImageRef(src);
    return () => {
      releaseDecryptedImageRef(src);
    };
  }, [src]);

  useEffect(() => {
    let isMounted = true;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    if (!src) {
      setDecryptedSrc(null);
      setIsLoading(false);
      setHasError(true);
      return;
    }

    const cached = getCachedDecryptedImageUrl(src);
    if (cached) {
      setDecryptedSrc(cached);
      setHasError(false);
      setIsLoading(false);
      return;
    }

    // Sync immediately if another instance (e.g. ImageLightbox) finishes decrypting this URL
    const unsubscribe = subscribeDecryptedImage(src, (blobUrl) => {
      if (!isMounted) return;
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      setDecryptedSrc(blobUrl);
      setHasError(false);
      setIsLoading(false);
    });

    setIsLoading(true);
    setHasError(false);

    const scheduleSingleAutoRetry = () => {
      if (autoRetriedForSrcRef.current === src) {
        setIsLoading(false);
        setHasError(true);
        return;
      }
      autoRetriedForSrcRef.current = src;
      retryTimer = setTimeout(() => {
        if (!isMounted) return;
        setRetryTick((t) => t + 1);
      }, 1500);
    };

    loadDecryptedImageUrl(src)
      .then((url) => {
        if (!isMounted) return;
        // Guard: NEVER feed a raw ImgBB / Catbox / .enc encrypted URL straight into <img>
        if (!url || (isEncryptedImageHost(url) && !url.startsWith('blob:') && !url.startsWith('data:'))) {
          scheduleSingleAutoRetry();
          return;
        }
        setDecryptedSrc(url);
        setHasError(false);
        setIsLoading(false);
      })
      .catch((err) => {
        console.warn('Error decrypting image in component:', err);
        if (!isMounted) return;
        if (isEncryptedImageHost(src)) {
          scheduleSingleAutoRetry();
        } else {
          setDecryptedSrc(src);
          setIsLoading(false);
        }
      });

    return () => {
      isMounted = false;
      unsubscribe();
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [src, retryTick]);

  const handleManualRetry = (e: React.MouseEvent) => {
    e.stopPropagation();
    autoRetriedForSrcRef.current = null;
    setRetryTick((t) => t + 1);
  };

  if (isLoading) {
    if (compact) {
      return (
        <div
          className={`flex items-center justify-center bg-slate-200/70 dark:bg-slate-800 animate-pulse text-slate-400 w-full h-full ${className}`}
          style={style}
        >
          <Loader2 className="w-3 h-3 animate-spin text-indigo-500" />
        </div>
      );
    }
    return (
      <div
        className={`flex items-center justify-center bg-slate-100 dark:bg-slate-800 animate-pulse text-slate-400 min-h-[120px] rounded-xl ${className}`}
        style={style}
      >
        <Loader2 className="w-5 h-5 animate-spin text-indigo-500" />
      </div>
    );
  }

  if (hasError || !decryptedSrc) {
    if (compact) {
      return (
        <div
          className={`flex items-center justify-center bg-slate-100 dark:bg-slate-800 text-slate-400 w-full h-full ${className}`}
          style={style}
          title="Không thể tải ảnh"
        >
          <ImageOff className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
        </div>
      );
    }
    return (
      <div
        className={`flex flex-col items-center justify-center gap-1.5 bg-slate-100 dark:bg-slate-800 text-slate-400 min-h-[110px] p-3 rounded-xl border border-slate-200 dark:border-slate-700 ${className}`}
        style={style}
      >
        <ImageOff className="w-5 h-5 text-slate-400" />
        <span className="text-[11px] text-slate-500 dark:text-slate-400">Không thể hiển thị ảnh</span>
        <button
          type="button"
          onClick={handleManualRetry}
          className="mt-0.5 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 text-[11px] font-medium text-[#1890FF] hover:border-[#1890FF] transition cursor-pointer"
        >
          <RotateCw className="w-3 h-3" />
          <span>Thử tải lại</span>
        </button>
      </div>
    );
  }

  return (
    <img
      src={decryptedSrc}
      alt={alt || fallbackAlt}
      className={className}
      style={style}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      draggable={draggable}
      onError={() => setHasError(true)}
      {...props}
    />
  );
};
