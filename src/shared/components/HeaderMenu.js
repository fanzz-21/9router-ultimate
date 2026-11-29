"use client";

import { useState, useEffect, useRef } from "react";
import PropTypes from "prop-types";
import ChangelogModal from "./ChangelogModal";
import { ConfirmModal } from "./Modal";
import { useSessionStore } from "@/store/sessionStore";
import useThemeStore from "@/store/themeStore";
import { describeColorMode } from "@/lib/theme/colorMode";
import { ACCENTS } from "@/lib/theme/accent";
import { VISUAL_THEMES, isForcedDark } from "@/lib/theme/visualTheme";

function MenuItem({ icon, label, onClick, trailing, danger }) {
  return (
    <button
      onClick={onClick}
      className={`flex items-center gap-3 w-full px-4 py-2.5 text-sm transition-colors ${
        danger
          ? "text-red-500 hover:bg-red-500/10"
          : "text-text-main hover:bg-surface-2"
      }`}
    >
      <span className={`material-symbols-outlined text-[20px] ${danger ? "" : "text-text-muted"}`}>
        {icon}
      </span>
      <span className="flex-1 text-left">{label}</span>
      {trailing && <span className="text-base">{trailing}</span>}
    </button>
  );
}

MenuItem.propTypes = {
  icon: PropTypes.string.isRequired,
  label: PropTypes.string.isRequired,
  onClick: PropTypes.func.isRequired,
  trailing: PropTypes.node,
  danger: PropTypes.bool,
};

export default function HeaderMenu({ onLogout }) {
  const role = useSessionStore((state) => state.role);
  // Same rule: a key session is a guest, not an operator, so
  // it never sees shutdown (the route refuses it anyway).
  const canShutdown = role !== "apikey";
  const [isOpen, setIsOpen] = useState(false);
  const [changelogOpen, setChangelogOpen] = useState(false);
  const [shutdownOpen, setShutdownOpen] = useState(false);
  const [isShuttingDown, setIsShuttingDown] = useState(false);
  const menuRef = useRef(null);
  const colorMode = useThemeStore((state) => state.colorMode);
  const toggleColorMode = useThemeStore((state) => state.toggleTheme);
  const colorModeItem = describeColorMode(colorMode);
  const accent = useThemeStore((state) => state.accent);
  const setAccent = useThemeStore((state) => state.setAccent);
  const visualTheme = useThemeStore((state) => state.visualTheme);
  const setVisualTheme = useThemeStore((state) => state.setVisualTheme);
  // A dark-only theme (Unicorn) has no light mode and no accent colours, so those controls step aside.
  const darkOnly = isForcedDark(visualTheme);

  const handleShutdown = async () => {
    setIsShuttingDown(true);
    try {
      await fetch("/api/version/shutdown", { method: "POST" });
    } catch (e) {
      // Expected to fail as server shuts down; ignore error
    }
    setIsShuttingDown(false);
    setShutdownOpen(false);
  };

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setIsOpen(false);
      }
    };
    if (isOpen) {
      document.addEventListener("mousedown", handleClickOutside);
      return () => document.removeEventListener("mousedown", handleClickOutside);
    }
  }, [isOpen]);

  const close = () => setIsOpen(false);

  return (
    <>
      <div className="relative" ref={menuRef}>
        <button
          onClick={() => setIsOpen((v) => !v)}
          className="flex items-center justify-center p-2 rounded-[10px] text-text-muted hover:text-text-main hover:bg-surface-2 transition-all"
          title="Menu"
        >
          <span className="material-symbols-outlined">apps</span>
        </button>

        {isOpen && (
          <div className="absolute right-0 top-full mt-2 w-60 bg-surface border border-border-subtle rounded-xl shadow-[var(--shadow-elev)] z-50 slide-in-top overflow-hidden py-1">
            <div className="px-4 py-2.5">
              <span className="flex items-center gap-3 text-sm text-text-main">
                <span className="material-symbols-outlined text-[20px] text-text-muted" aria-hidden="true">auto_fix_high</span>
                Theme
              </span>
              <div className="mt-2 grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Theme">
                {VISUAL_THEMES.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    role="radio"
                    aria-checked={visualTheme === t.id}
                    onClick={() => setVisualTheme(t.id)}
                    className={`min-h-11 sm:min-h-8 px-2 rounded-lg border-2 text-xs font-semibold transition-colors ${
                      visualTheme === t.id
                        ? "border-text-main bg-surface-2 text-text-main"
                        : "border-border-subtle text-text-muted hover:bg-surface-2"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>
            {darkOnly ? (
              <div className="flex items-center gap-3 px-4 py-2.5 text-sm text-text-muted">
                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">dark_mode</span>
                <span className="flex-1 text-left">Unicorn is dark only</span>
              </div>
            ) : (
              <>
                <MenuItem
                  icon={colorModeItem.icon}
                  label={colorModeItem.label}
                  trailing={<span className="text-xs text-text-muted">{colorModeItem.hint}</span>}
                  onClick={toggleColorMode}
                />
                <div className="flex items-center justify-between gap-2 px-4 py-2.5">
                  <span className="flex items-center gap-3 text-sm text-text-main">
                    <span className="material-symbols-outlined text-[20px] text-text-muted" aria-hidden="true">palette</span>
                    Accent
                  </span>
                  <div className="flex items-center gap-1.5" role="radiogroup" aria-label="Accent colour">
                    {ACCENTS.map((a) => (
                      <button
                        key={a.id}
                        type="button"
                        role="radio"
                        aria-checked={accent === a.id}
                        aria-label={a.label}
                        title={a.label}
                        onClick={() => setAccent(a.id)}
                        className={`size-5 rounded-full border-2 ${accent === a.id ? "border-text-main" : "border-border-subtle"}`}
                        style={{ backgroundColor: a.swatch }}
                      />
                    ))}
                  </div>
                </div>
              </>
            )}
            <MenuItem
              icon="history_toggle_off"
              label="Change Log"
              onClick={() => { close(); setChangelogOpen(true); }}
            />
            <MenuItem
              icon="move_item"
              label="Logout"
              danger
              onClick={() => { close(); onLogout(); }}
            />
            {canShutdown && (
              <MenuItem
                icon="power_off"
                label="Shutdown"
                danger
                onClick={() => { close(); setShutdownOpen(true); }}
              />
            )}
          </div>
        )}
      </div>

      <ChangelogModal isOpen={changelogOpen} onClose={() => setChangelogOpen(false)} />
      <ConfirmModal
        isOpen={shutdownOpen}
        onClose={() => setShutdownOpen(false)}
        onConfirm={handleShutdown}
        title="Close Proxy"
        message="Are you sure you want to close the proxy server?"
        confirmText="Close"
        cancelText="Cancel"
        variant="danger"
        loading={isShuttingDown}
      />
    </>
  );
}

HeaderMenu.propTypes = {
  onLogout: PropTypes.func.isRequired,
};
