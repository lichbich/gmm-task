'use client';

import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { X } from 'lucide-react';

export type SahoInputSize = 'sm' | 'md' | 'lg';

export interface SahoInputShellOptions {
  size?: SahoInputSize;
  invalid?: boolean;
  disabled?: boolean;
  multilineFixed?: boolean;
}

/**
 * Unified Figma BaseComponents/input (node 182247:46036) outer shell classes.
 * Using a flex outer shell with `items-center` ensures both `<input>` and single-line
 * auto-grow `<textarea rows={1}>` are mathematically vertically centered in Light & Dark modes.
 */
export function getSahoInputShellClasses({
  size = 'md',
  invalid = false,
  disabled = false,
  multilineFixed = false,
}: SahoInputShellOptions = {}): string {
  const sizeClasses =
    size === 'sm'
      ? 'min-h-[32px] px-3 py-[5px]'
      : size === 'lg'
      ? 'min-h-[38px] px-3 py-[8px]'
      : 'min-h-[36px] px-3 py-[7px]';

  const alignClasses = multilineFixed ? 'items-start py-2.5' : 'items-center';

  const stateClasses = disabled
    ? 'bg-[#F8FAFB] dark:bg-[#1B1B1C]/70 border-[#E8E9EF] dark:border-[#323438] text-[#A2A6B4] dark:text-[#70757A] opacity-65 cursor-not-allowed'
    : invalid
    ? 'bg-white dark:bg-[#1B1B1C] border-[#FF4D4F] dark:border-[#F28B82] focus-within:border-[#FF4D4F] dark:focus-within:border-[#F28B82] focus-within:shadow-[0_0_0_3px_rgba(255,77,79,0.14)] dark:focus-within:shadow-[0_0_0_3px_rgba(242,139,130,0.18)]'
    : 'bg-white dark:bg-[#1B1B1C] border-[#E8E9EF] dark:border-[#3C4043] hover:border-[#40A9FF] dark:hover:border-[#5F6368] focus-within:bg-white dark:focus-within:bg-[#202124] focus-within:border-[#1890FF] dark:focus-within:border-[#8AB4F8] focus-within:shadow-[0_0_0_3px_#E6F7FF] dark:focus-within:shadow-[0_0_0_3px_rgba(138,180,248,0.18)]';

  return `saho-input-shell flex gap-2 w-full rounded-[8px] border transition-[border-color,box-shadow,background-color] duration-150 ${sizeClasses} ${alignClasses} ${stateClasses}`;
}

export const SAHO_INPUT_INNER_CLASSES =
  'saho-input-inner block w-full min-w-0 flex-1 bg-transparent border-0 p-0 m-0 outline-none focus:outline-none focus:ring-0 text-[12px] leading-[18px] text-[#1D202A] dark:text-[#E8EAED] placeholder:text-[#838899] dark:placeholder:text-[#70757A] disabled:cursor-not-allowed';

export interface SahoInputProps {
  as?: 'input' | 'textarea';
  type?: React.HTMLInputTypeAttribute;
  value: string;
  onChange: (value: string) => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
  onPaste?: (e: React.ClipboardEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
  onFocus?: (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
  onBlur?: (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
  label?: React.ReactNode;
  hint?: React.ReactNode;
  error?: React.ReactNode;
  placeholder?: string;
  size?: SahoInputSize;
  leftIcon?: React.ReactNode;
  rightAction?: React.ReactNode;
  allowClear?: boolean;
  onClear?: () => void;
  rows?: number;
  autoGrow?: boolean;
  maxAutoGrowHeight?: number;
  disabled?: boolean;
  readOnly?: boolean;
  autoFocus?: boolean;
  id?: string;
  name?: string;
  wrapperClassName?: string;
  shellClassName?: string;
  inputClassName?: string;
}

export interface SahoInputHandle {
  focus: () => void;
  blur: () => void;
  getElement: () => HTMLInputElement | HTMLTextAreaElement | null;
}

/**
 * SahoInput - Unified system Input & Auto-grow Textarea aligned with Figma BaseComponents/input.
 */
export const SahoInput = forwardRef<SahoInputHandle, SahoInputProps>(
  (
    {
      as = 'input',
      type = 'text',
      value,
      onChange,
      onKeyDown,
      onPaste,
      onFocus,
      onBlur,
      label,
      hint,
      error,
      placeholder,
      size = 'md',
      leftIcon,
      rightAction,
      allowClear = false,
      onClear,
      rows = 1,
      autoGrow = false,
      maxAutoGrowHeight = 128,
      disabled = false,
      readOnly = false,
      autoFocus = false,
      id,
      name,
      wrapperClassName = '',
      shellClassName = '',
      inputClassName = '',
    },
    ref
  ) => {
    const elRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);

    useImperativeHandle(
      ref,
      () => ({
        focus: () => elRef.current?.focus(),
        blur: () => elRef.current?.blur(),
        getElement: () => elRef.current,
      }),
      []
    );

    // Exact 1-line & multi-line auto-grow height calculation on borderless/paddingless inner textarea
    useEffect(() => {
      if (as !== 'textarea' || !autoGrow) return;
      const el = elRef.current as HTMLTextAreaElement | null;
      if (!el) return;
      const lineH = parseFloat(window.getComputedStyle(el).lineHeight) || 18;
      if (!value) {
        el.style.height = `${lineH}px`;
        el.style.overflowY = 'hidden';
        return;
      }
      el.style.height = '0px';
      const measured = Math.max(lineH, el.scrollHeight);
      const nextHeight = Math.min(measured, maxAutoGrowHeight);
      el.style.height = `${nextHeight}px`;
      el.style.overflowY = measured > maxAutoGrowHeight ? 'auto' : 'hidden';
    }, [value, as, autoGrow, maxAutoGrowHeight]);

    const isMultilineFixed = as === 'textarea' && !autoGrow && rows > 1;
    const shellClasses = getSahoInputShellClasses({
      size,
      invalid: Boolean(error),
      disabled,
      multilineFixed: isMultilineFixed,
    });

    const handleShellMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
      if (disabled) return;
      if (e.target === e.currentTarget) {
        e.preventDefault();
        elRef.current?.focus();
      }
    };

    const showClearBtn = allowClear && !disabled && !readOnly && value.length > 0;

    return (
      <div className={`flex flex-col gap-1 w-full min-w-0 ${wrapperClassName}`}>
        {label && (
          <label
            htmlFor={id}
            className={`text-[12px] font-medium leading-[18px] ${
              disabled
                ? 'text-[#A2A6B4] dark:text-[#70757A]'
                : 'text-[#1D202A] dark:text-[#E8EAED]'
            }`}
          >
            {label}
          </label>
        )}

        <div
          onMouseDown={handleShellMouseDown}
          className={`${shellClasses} ${shellClassName}`}
        >
          {leftIcon && (
            <span className="shrink-0 flex items-center text-[#838899] dark:text-[#9AA0A6]">
              {leftIcon}
            </span>
          )}

          {as === 'textarea' ? (
            <textarea
              ref={elRef as React.RefObject<HTMLTextAreaElement>}
              id={id}
              name={name}
              rows={rows}
              value={value}
              onChange={(e) => onChange(e.target.value)}
              onKeyDown={onKeyDown}
              onPaste={onPaste}
              onFocus={onFocus}
              onBlur={onBlur}
              placeholder={placeholder}
              disabled={disabled}
              readOnly={readOnly}
              autoFocus={autoFocus}
              className={`${SAHO_INPUT_INNER_CLASSES} resize-none ${inputClassName}`}
            />
          ) : (
            <input
              ref={elRef as React.RefObject<HTMLInputElement>}
              id={id}
              name={name}
              type={type}
              value={value}
              onChange={(e) => onChange(e.target.value)}
              onKeyDown={onKeyDown}
              onPaste={onPaste}
              onFocus={onFocus}
              onBlur={onBlur}
              placeholder={placeholder}
              disabled={disabled}
              readOnly={readOnly}
              autoFocus={autoFocus}
              className={`${SAHO_INPUT_INNER_CLASSES} ${inputClassName}`}
            />
          )}

          {showClearBtn && (
            <button
              type="button"
              tabIndex={-1}
              onClick={() => {
                onChange('');
                onClear?.();
                elRef.current?.focus();
              }}
              className="shrink-0 w-4 h-4 rounded-full bg-[#A2A6B4]/30 hover:bg-[#A2A6B4]/50 text-[#838899] hover:text-[#1D202A] dark:text-[#9AA0A6] dark:hover:text-white flex items-center justify-center transition cursor-pointer"
              title="Xóa nội dung"
            >
              <X className="w-2.5 h-2.5" />
            </button>
          )}

          {rightAction && (
            <div className="shrink-0 flex items-center gap-1.5">
              {showClearBtn && (
                <span className="w-px h-3.5 bg-[#E8E9EF] dark:bg-[#3C4043]" />
              )}
              {rightAction}
            </div>
          )}
        </div>

        {error ? (
          <p className="text-[11.5px] leading-[16px] text-[#FF4D4F] dark:text-[#F28B82] text-right">
            {error}
          </p>
        ) : hint ? (
          <p className="text-[11.5px] leading-[16px] text-[#1890FF] dark:text-[#8AB4F8] text-right font-medium">
            {hint}
          </p>
        ) : null}
      </div>
    );
  }
);

SahoInput.displayName = 'SahoInput';
