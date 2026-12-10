"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { Eye, EyeOff } from "lucide-react";
import { useT } from "@/i18n/client";

interface PasswordFieldProps {
  id: string;
  name: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  onBlur: () => void;
  error: string | null;
  shakeCount: number;
  autoComplete: "current-password" | "new-password";
  minLength?: number;
  hint?: string;
  disabled?: boolean;
  inputRef?: RefObject<HTMLInputElement | null>;
}

export function PasswordField({
  id,
  name,
  label,
  value,
  onChange,
  onBlur,
  error,
  shakeCount,
  autoComplete,
  minLength,
  hint,
  disabled,
  inputRef,
}: PasswordFieldProps) {
  const t = useT();
  const [visible, setVisible] = useState(false);
  const boxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (shakeCount <= 0) {
      return;
    }

    const box = boxRef.current;
    if (!box) {
      return;
    }

    box.classList.remove("is-shaking");
    void box.offsetWidth;
    box.classList.add("is-shaking");

    const timer = setTimeout(() => {
      box.classList.remove("is-shaking");
    }, 300);

    return () => {
      clearTimeout(timer);
      box.classList.remove("is-shaking");
    };
  }, [shakeCount]);

  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = `${id}-error`;
  const describedBy = [hintId, error ? errorId : undefined]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={`t-input-wrap${error ? " is-error" : ""}`}>
      <label htmlFor={id} className="auth-label">
        <span>{label}</span>
        <span className="auth-required-mark" aria-hidden="true">
          *
        </span>
      </label>

      <div
        ref={boxRef}
        className={`t-input${error ? " is-error" : ""}`}
      >
        <input
          ref={inputRef}
          id={id}
          name={name}
          type={visible ? "text" : "password"}
          autoComplete={autoComplete}
          enterKeyHint="done"
          required
          minLength={minLength}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onBlur}
          disabled={disabled}
          aria-invalid={error ? "true" : undefined}
          aria-describedby={describedBy || undefined}
          className="auth-input-control"
        />
        <button
          type="button"
          className="auth-password-toggle"
          onClick={() => setVisible((prev) => !prev)}
          aria-pressed={visible}
          aria-label={
            visible
              ? t("auth.fields.hidePasswordAria")
              : t("auth.fields.showPasswordAria")
          }
          disabled={disabled}
        >
          {visible ? (
            <EyeOff size={16} strokeWidth={1.75} aria-hidden="true" />
          ) : (
            <Eye size={16} strokeWidth={1.75} aria-hidden="true" />
          )}
          <span>
            {visible
              ? t("auth.fields.hidePassword")
              : t("auth.fields.showPassword")}
          </span>
        </button>
      </div>

      {hint ? (
        <p id={hintId} className="auth-field-hint">
          {hint}
        </p>
      ) : null}

      <p id={errorId} className="t-error-msg" aria-live="polite">
        {error ?? ""}
      </p>
    </div>
  );
}
