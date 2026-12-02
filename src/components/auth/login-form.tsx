"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { authApiClient } from "@/lib/client/auth-api";
import {
  validateEmailField,
  validatePasswordField,
} from "@/lib/client/auth-validation";
import type { AllowedNextPath } from "@/services/auth/next-path";
import { PasswordField } from "./password-field";
import { SubmitStatus, type SubmitButtonPhase } from "./submit-status";

interface LoginFormProps {
  nextPath: AllowedNextPath;
}

export function LoginForm({ nextPath }: LoginFormProps) {
  const router = useRouter();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [emailError, setEmailError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [phase, setPhase] = useState<SubmitButtonPhase>("idle");

  const [emailShake, setEmailShake] = useState(0);
  const [passwordShake, setPasswordShake] = useState(0);

  const emailRef = useRef<HTMLInputElement | null>(null);
  const passwordRef = useRef<HTMLInputElement | null>(null);
  const emailBoxRef = useRef<HTMLDivElement | null>(null);
  const navTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    authApiClient.prefetchCsrf().catch(() => {});

    return () => {
      if (navTimerRef.current) {
        clearTimeout(navTimerRef.current);
      }
    };
  }, []);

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

  function handleEmailChange(value: string) {
    setEmail(value);
    if (emailError) {
      setEmailError(null);
    }
    if (formError) {
      setFormError(null);
    }
  }

  function handlePasswordChange(value: string) {
    setPassword(value);
    if (passwordError) {
      setPasswordError(null);
    }
    if (formError) {
      setFormError(null);
    }
  }

  function handleEmailBlur() {
    if (email.length > 0) {
      setEmailError(validateEmailField(email));
    }
  }

  function handlePasswordBlur() {
    if (password.length > 0) {
      setPasswordError(validatePasswordField(password));
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (phase !== "idle") {
      return;
    }

    setFormError(null);

    const nextEmailError = validateEmailField(email);
    const nextPasswordError = validatePasswordField(password);

    setEmailError(nextEmailError);
    setPasswordError(nextPasswordError);

    if (nextEmailError || nextPasswordError) {
      if (nextEmailError) {
        setEmailShake((n) => n + 1);
      }
      if (nextPasswordError) {
        setPasswordShake((n) => n + 1);
      }
      if (nextEmailError) {
        emailRef.current?.focus();
      } else {
        passwordRef.current?.focus();
      }
      return;
    }

    setPhase("submitting");
    const result = await authApiClient.login({
      email: email.trim().toLowerCase(),
      password,
    });

    if (!result.ok) {
      setPhase("idle");
      if (result.fields?.email) {
        setEmailError(result.fields.email);
        setEmailShake((n) => n + 1);
      }
      if (result.fields?.password) {
        setPasswordError(result.fields.password);
        setPasswordShake((n) => n + 1);
      }

      if (result.status === 401) {
        setFormError(
          "E-mail ou senha incorretos. Confira os dados e tente novamente."
        );
        setEmailShake((n) => n + 1);
        setPasswordShake((n) => n + 1);
        passwordRef.current?.focus();
      } else {
        setFormError(result.message);
        if (result.fields?.email) {
          emailRef.current?.focus();
        } else if (result.fields?.password) {
          passwordRef.current?.focus();
        }
      }
      return;
    }

    // Limpa senha da memória de estado em sucesso e exibe feedback antes de navegar.
    setPassword("");
    setPhase("succeeded");

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (prefersReducedMotion) {
      router.push(nextPath);
      router.refresh();
      return;
    }

    navTimerRef.current = setTimeout(() => {
      router.push(nextPath);
      router.refresh();
    }, 400);
  }

  return (
    <form className="auth-form" onSubmit={handleSubmit} noValidate>
      {formError ? (
        <div className="auth-form-alert" role="alert" aria-live="polite">
          {formError}
        </div>
      ) : null}

      <div className={`t-input-wrap${emailError ? " is-error" : ""}`}>
        <label htmlFor="email" className="auth-label">
          <span>E-mail</span>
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
            onChange={(event) => handleEmailChange(event.target.value)}
            onBlur={handleEmailBlur}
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
        id="current-password"
        name="password"
        label="Senha"
        value={password}
        onChange={handlePasswordChange}
        onBlur={handlePasswordBlur}
        error={passwordError}
        shakeCount={passwordShake}
        autoComplete="current-password"
        disabled={phase !== "idle"}
        inputRef={passwordRef}
      />

      <SubmitStatus
        phase={phase}
        idleLabel="Entrar"
        loadingLabel="Entrando..."
        extendedLabel="Verificando sessão e preparando seu painel de vagas..."
        successLabel="Acesso confirmado"
      />
    </form>
  );
}
