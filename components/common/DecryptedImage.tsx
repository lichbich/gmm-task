'use client';

import React, { useState, useEffect } from 'react';
import { getCachedDecryptedImageUrl, loadDecryptedImageUrl } from '../../lib/imageCryptoHelper';
import { Loader2, ImageOff } from 'lucide-react';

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

  useEffect(() => {
    let isMounted = true;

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

    setIsLoading(true);
    setHasError(false);

    loadDecryptedImageUrl(src)
      .then((url) => {
        if (isMounted) {
          if (url && url.endsWith('.enc') && !url.startsWith('blob:')) {
            setHasError(true);
          } else {
            setDecryptedSrc(url);
          }
          setIsLoading(false);
        }
      })
      .catch((err) => {
        console.error('Error decrypting image in component:', err);
        if (isMounted) {
          if (src && src.endsWith('.enc') && !src.startsWith('blob:')) {
            setHasError(true);
          } else {
            setDecryptedSrc(src);
          }
          setIsLoading(false);
        }
      });

    return () => {
      isMounted = false;
    };
  }, [src]);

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
        className={`flex flex-col items-center justify-center bg-slate-100 dark:bg-slate-800 text-slate-400 min-h-[100px] p-3 rounded-xl border border-slate-200 dark:border-slate-700 ${className}`}
        style={style}
      >
        <ImageOff className="w-5 h-5 mb-1 text-slate-400" />
        <span className="text-[11px]">Không thể hiển thị ảnh</span>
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
