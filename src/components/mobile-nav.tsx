"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, X } from "lucide-react";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { useT } from "@/i18n/client";

interface HeaderNavLinkProps {
  href: string;
  className: string;
  children?: ReactNode;
}

export function HeaderNavLink({
  href,
  className,
  children,
}: HeaderNavLinkProps) {
  const pathname = usePathname();
  const isActive =
    pathname === href || (href !== "/" && pathname.startsWith(`${href}/`));

  return (
    <Link
      href={href}
      className={isActive ? `${className} is-active` : className}
      aria-current={isActive ? "page" : undefined}
    >
      {children}
    </Link>
  );
}

interface MobileNavProps {
  children: ReactNode;
}

export function MobileNav({ children }: MobileNavProps) {
  const t = useT();
  const navId = useId();
  const pathname = usePathname();
  const [prevPathname, setPrevPathname] = useState(pathname);
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  if (prevPathname !== pathname) {
    setPrevPathname(pathname);
    if (open) {
      setOpen(false);
    }
  }

  useEffect(() => {
    if (!open) {
      return;
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        buttonRef.current?.focus();
      }
    }

    function handlePointerDown(event: PointerEvent) {
      const target = event.target;
      if (
        target instanceof Node &&
        containerRef.current &&
        !containerRef.current.contains(target)
      ) {
        setOpen(false);
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("pointerdown", handlePointerDown);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [open]);

  function handleNavClick(event: MouseEvent<HTMLElement>) {
    const target = event.target;
    if (target instanceof HTMLElement && target.closest("a")) {
      setOpen(false);
    }
  }

  return (
    <div ref={containerRef} className="mobile-nav">
      <button
        ref={buttonRef}
        type="button"
        className="mobile-nav-toggle"
        aria-expanded={open}
        aria-controls={navId}
        aria-label={open ? t("shell.nav.closeMenu") : t("shell.nav.openMenu")}
        data-testid="mobile-nav-toggle"
        onClick={() => setOpen((prev) => !prev)}
      >
        {open ? (
          <X size={20} strokeWidth={1.75} aria-hidden="true" />
        ) : (
          <Menu size={20} strokeWidth={1.75} aria-hidden="true" />
        )}
      </button>

      <nav
        id={navId}
        aria-label={t("shell.nav.mainAriaLabel")}
        className="header-nav"
        data-open={open ? "true" : "false"}
        onClick={handleNavClick}
      >
        {children}
      </nav>
    </div>
  );
}
