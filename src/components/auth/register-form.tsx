"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useLocale, useT } from "@/i18n/client";
import { authApiClient } from "@/lib/client/auth-api";
import {
  validateEmailField,
  validateNameField,
  validatePasswordField,
} from "@/lib/client/auth-validation";
import type { AllowedNextPath } from "@/services/auth/next-path";
import { PasswordField } from "./password-field";
import { SubmitStatus, type SubmitButtonPhase } from "./submit-status";

interface RegisterFormProps {
  nextPath: AllowedNextPath;
}

export function RegisterForm({ nextPath }: RegisterFormProps) {
  const locale = useLocale();
  const t = useT();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const [nameError, setNameError] = useState<string | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [phase, setPhase] = useState<SubmitButtonPhase>("idle");
  const [acceptedMessage, setAcceptedMessage] = useState<string | null>(null);

  const [nameShake, setNameShake] = useState(0);
  const [emailShake, setEmailShake] = useState(0);
  const [passwordShake, setPasswordShake] = useState(0);

  const nameRef = useRef<HTMLInputElement | null>(null);
  const emailRef = useRef<HTMLInputElement | null>(null);
  const passwordRef = useRef<HTMLInputElement | null>(null);
  const nameBoxRef = useRef<HTMLDivElement | null>(null);
  const emailBoxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    authApiClient.prefetchCsrf().catch(() => {});
  }, []);

  useEffect(() => {
    if (nameShake <= 0) {
      return;
    }
    const box = nameBoxRef.current;
    if (box) {
      box.classList.remove("is-shaking");
      void box.offsetWidth;
      box.classList.add("is-shaking");
    }
    const timer = setTimeout(() => {
      box?.classList.remove("is-shaking");
    }, 300);
    return () => clearTimeout(timer);
  }, [nameShake]);

  useEffect(() => {
    if (emailShake <= 0) {
      return;
    }
    const box = emailBoxRef.current;
    if (box) {
      box.classList.remove("is-shaking");
      void box.offsetWidth;
      box.classList.add("is-shaking");
    }
    const timer = setTimeout(() => {
      box?.classList.remove("is-shaking");
    }, 300);
    return () => clearTimeout(timer);
  }, [emailShake]);

  if (acceptedMessage) {
    const nextQuery = nextPath !== "/vagas" ? `?next=${nextPath}` : "";

    return (
      <div className="auth-register-done" role="status" aria-live="polite">
        <p className="auth-register-done-title">{t("auth.register.doneTitle")}</p>
        <p className="auth-register-done-body">{acceptedMessage}</p>
        <Link
          href={`/entrar${nextQuery}`}
          className="nav-link nav-link--primary"
        >
          {t("auth.register.doneCta")}
        </Link>
      </div>
    );
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (phase !== "idle") {
      return;
    }

    setFormError(null);

    const nextNameError = validateNameField(fullName, locale);
    const nextEmailError = validateEmailField(email, locale);
    const nextPasswordError = validatePasswordField(password, locale);

    setNameError(nextNameError);
    setEmailError(nextEmailError);
    setPasswordError(nextPasswordError);

    if (nextNameError || nextEmailError || nextPasswordError) {
      if (nextNameError) setNameShake((n) => n + 1);
      if (nextEmailError) setEmailShake((n) => n + 1);
      if (nextPasswordError) setPasswordShake((n) => n + 1);

      if (nextNameError) {
        nameRef.current?.focus();
      } else if (nextEmailError) {
        emailRef.current?.focus();
      } else {
        passwordRef.current?.focus();
      }
      return;
    }

    setPhase("submitting");

    const result = await authApiClient.register({
      name: fullName.trim(),
      email: email.trim().toLowerCase(),
      password,
    });

    setPhase("idle");

    if (!result.ok) {
      if (result.fields?.name) {
        setNameError(result.fields.name);
        setNameShake((n) => n + 1);
      }
      if (result.fields?.email) {
        setEmailError(result.fields.email);
        setEmailShake((n) => n + 1);
      }
      if (result.fields?.password) {
        setPasswordError(result.fields.password);
        setPasswordShake((n) => n + 1);
      }

      setFormError(result.message);
      if (result.fields?.name) {
        nameRef.current?.focus();
      } else if (result.fields?.email) {
        emailRef.current?.focus();
      } else if (result.fields?.password) {
        passwordRef.current?.focus();
      }
      return;
    }

    // 202 nunca autentica nem mostra "Acesso confirmado"; limpa senha e exibe orientação para Entrar.
    setPassword("");
    setAcceptedMessage(result.data.message);
  }

  return (
    <form className="auth-form" onSubmit={handleSubmit} noValidate>
      {formError ? (
        <div className="auth-form-alert" role="alert" aria-live="polite">
          {formError}
        </div>
      ) : null}

      <div className={`t-input-wrap${nameError ? " is-error" : ""}`}>
        <label htmlFor="full-name" className="auth-label">
          <span>{t("auth.fields.fullName")}</span>
          <span className="auth-required-mark" aria-hidden="true">
            *
          </span>
        </label>
        <div ref={nameBoxRef} className={`t-input${nameError ? " is-error" : ""}`}>
          <input
            ref={nameRef}
            id="full-name"
            name="fullName"
            type="text"
            autoComplete="name"
            enterKeyHint="next"
            required
            value={fullName}
            onChange={(event) => {
              setFullName(event.target.value);
              if (nameError) setNameError(null);
              if (formError) setFormError(null);
            }}
            onBlur={() => {
              if (fullName.length > 0) {
                setNameError(validateNameField(fullName, locale));
              }
            }}
            disabled={phase !== "idle"}
            aria-invalid={nameError ? "true" : undefined}
            aria-describedby={nameError ? "full-name-error" : undefined}
            className="auth-input-control"
          />
        </div>
        <p id="full-name-error" className="t-error-msg" aria-live="polite">
          {nameError ?? ""}
        </p>
      </div>

      <div className={`t-input-wrap${emailError ? " is-error" : ""}`}>
        <label htmlFor="email" className="auth-label">
          <span>{t("auth.fields.email")}</span>
          <span className="auth-required-mark" aria-hidden="true">
            *
          </span>
        </label>
        <div ref={emailBoxRef} className={`t-input${emailError ? " is-error" : ""}`}>
          <input
            ref={emailRef}
            id="email"
            name="email"
            type="email"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            enterKeyHint="next"
            required
            value={email}
            onChange={(event) => {
              setEmail(event.target.value);
              if (emailError) setEmailError(null);
              if (formError) setFormError(null);
            }}
            onBlur={() => {
              if (email.length > 0) {
                setEmailError(validateEmailField(email, locale));
              }
            }}
            disabled={phase !== "idle"}
            aria-invalid={emailError ? "true" : undefined}
            aria-describedby={emailError ? "email-error" : undefined}
            className="auth-input-control"
          />
        </div>
        <p id="email-error" className="t-error-msg" aria-live="polite">
          {emailError ?? ""}
        </p>
      </div>

      <PasswordField
        id="new-password"
        name="password"
        label={t("auth.fields.password")}
        value={password}
        onChange={(value) => {
          setPassword(value);
          if (passwordError) setPasswordError(null);
          if (formError) setFormError(null);
        }}
        onBlur={() => {
          if (password.length > 0) {
            setPasswordError(validatePasswordField(password, locale));
          }
        }}
        error={passwordError}
        shakeCount={passwordShake}
        autoComplete="new-password"
        minLength={15}
        hint={t("auth.register.passwordHint")}
        disabled={phase !== "idle"}
        inputRef={passwordRef}
      />

      <SubmitStatus
        phase={phase}
        idleLabel={t("auth.register.submitIdle")}
        loadingLabel={t("auth.register.submitLoading")}
        extendedLabel={t("auth.register.submitExtended")}
      />
    </form>
  );
}
