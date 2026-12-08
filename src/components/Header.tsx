"use client";

import React, { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Download, Check, BarChart3, Flame, BookOpen } from "lucide-react";
import InstallOfflineModal from "./InstallOfflineModal";
import { offlineDownloadManager, DownloadProgress, PackStatus } from "@/lib/offlineDownloadManager";
import { progressManager, useProgressStore } from "@/lib/progressManager";
import { Language } from "@/types";

interface HeaderProps {
  currentLanguage: Language;
  onLanguageChange: (lang: Language) => void;
  externalOpenModal?: boolean;
  onExternalModalHandled?: () => void;
  targetModalLang?: Language;
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

export default function Header({
  currentLanguage,
  onLanguageChange,
  externalOpenModal,
  onExternalModalHandled,
  targetModalLang,
}: HeaderProps) {
  const pathname = usePathname();
  const isOnProgressPage = pathname?.startsWith("/progress");

  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [showInstallModal, setShowInstallModal] = useState(false);
  const [packStatus, setPackStatus] = useState<PackStatus | null>(null);
  const [japaneseHasUpdate, setJapaneseHasUpdate] = useState(false);
  const [activeProgress, setActiveProgress] = useState<DownloadProgress | null>(null);

  const progressStore = useProgressStore();
  const { completedForLang, currentStreak, hasAnyActivity } = useMemo(() => {
    const storiesForLang = Object.values(progressStore.stories).filter(
      (s) => s.language === currentLanguage
    );
    const completed = storiesForLang.filter((s) => s.status === "completed").length;
    const inProg = storiesForLang.filter((s) => s.status === "in_progress").length;
    const vocabCount = Object.values(progressStore.vocabulary).filter(
      (v) => v.language === currentLanguage
    ).length;
    const streak = progressManager.getStreakMetrics(new Date(), progressStore).currentStreak;
    return {
      completedForLang: completed,
      currentStreak: streak,
      hasAnyActivity: completed > 0 || inProg > 0 || vocabCount > 0 || streak > 0,
    };
  }, [progressStore, currentLanguage]);

  useEffect(() => {
    if (externalOpenModal) {
      if (targetModalLang) {
        onLanguageChange(targetModalLang);
      }
      setShowInstallModal(true);
      onExternalModalHandled?.();
    }
  }, [externalOpenModal, targetModalLang, onLanguageChange, onExternalModalHandled]);

  useEffect(() => {
    if (typeof window !== "undefined" && "serviceWorker" in navigator) {
      if ("caches" in window) {
        caches.delete("polyglot-reader-v4").catch(() => {});
        caches.delete("polyglot-reader-v3").catch(() => {});
      }

      navigator.serviceWorker
        .register("/sw.js")
        .then((reg) => {
          reg.update();
        })
        .catch((err) => console.debug("Service worker registration:", err));

      let refreshing = false;
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (!refreshing) {
          refreshing = true;
          window.location.reload();
        }
      });
    }

    if (typeof window !== "undefined") {
      const isStandalone =
        window.matchMedia("(display-mode: standalone)").matches ||
        (window.navigator as unknown as { standalone?: boolean }).standalone === true;
      if (isStandalone) {
        setIsInstalled(true);
      }
    }

    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstall);
    window.addEventListener("appinstalled", handleAppInstalled);

    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstall);
      window.removeEventListener("appinstalled", handleAppInstalled);
    };
  }, []);

  useEffect(() => {
    let mounted = true;
    offlineDownloadManager
      .checkStatus(currentLanguage)
      .then((status) => {
        if (mounted) setPackStatus(status);
      })
      .catch(() => {});

    offlineDownloadManager
      .checkStatus("japanese")
      .then((status) => {
        if (mounted) setJapaneseHasUpdate(status.hasAudioUpdate);
      })
      .catch(() => {});

    const unsubscribe = offlineDownloadManager.subscribe((p) => {
      if (mounted) {
        setActiveProgress(p);
        if (p.stage === "completed" || p.stage === "error") {
          offlineDownloadManager.checkStatus(currentLanguage).then(setPackStatus).catch(() => {});
          offlineDownloadManager
            .checkStatus("japanese")
            .then((s) => setJapaneseHasUpdate(s.hasAudioUpdate))
            .catch(() => {});
        }
      }
    });

    return () => {
      mounted = false;
      unsubscribe();
    };
  }, [currentLanguage]);

  const handleInstallClick = () => {
    setShowInstallModal(true);
  };

  const isDownloading = activeProgress && activeProgress.stage === "downloading";
  const hasAudioUpdate = Boolean(
    packStatus?.hasAudioUpdate || (currentLanguage === "japanese" && japaneseHasUpdate)
  );
  const isOfflineReady = packStatus?.isTextComplete && packStatus?.isAudioComplete && !hasAudioUpdate;

  return (
    <>
      <header className="sticky top-0 z-40 bg-[var(--md-sys-color-surface-container-lowest)] border-b border-[var(--md-sys-color-outline-variant)]/60 transition-colors duration-200">
        <div className="max-w-[1280px] mx-auto px-2.5 sm:px-6 h-14 sm:h-[72px] flex items-center justify-between gap-1 sm:gap-4">
          {/* Brand Identity */}
          <div className="flex items-center gap-1.5 sm:gap-3 min-w-0">
            <Link href="/" className="flex items-center gap-1.5 sm:gap-2.5 group min-w-0">
              <div className="w-7 h-7 sm:w-9 sm:h-9 rounded-xl bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] flex items-center justify-center font-cjk font-bold text-xs sm:text-base shadow-xs group-hover:opacity-95 transition-opacity shrink-0">
                語
              </div>
              <div className="flex flex-col min-w-0">
                <span className="font-montserrat font-bold text-xs sm:text-lg text-[var(--md-sys-color-on-surface)] tracking-tight leading-none truncate">
                  Polyglot<span className="text-[var(--md-sys-color-primary)]">Reader</span>
                </span>
                <span className="text-[10px] font-medium text-[var(--md-sys-color-on-surface-variant)] leading-tight hidden md:inline">
                  Graded Language Stories
                </span>
              </div>
            </Link>
          </div>

          {/* Right Header Actions & Navigation */}
          <div className="flex items-center gap-1 sm:gap-2.5 shrink-0">
            {/* MD3 Language Segmented Switcher (Typographic Monograms, Zero Emojis) */}
            <div className="flex items-center bg-[var(--md-sys-color-surface-container-high)] p-0.5 sm:p-1 rounded-full shadow-xs">
              <button
                type="button"
                onClick={() => onLanguageChange("mandarin")}
                className={`flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3.5 py-1 sm:py-1.5 rounded-full text-xs font-bold transition-all duration-200 cursor-pointer min-h-[32px] sm:min-h-[36px] border-none ${
                  currentLanguage === "mandarin"
                    ? "bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] shadow-xs"
                    : "text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)]"
                }`}
                aria-pressed={currentLanguage === "mandarin"}
              >
                <span className="font-cjk font-black text-[11px] tracking-tighter">漢</span>
                <span className="hidden sm:inline">Mandarin (HSK)</span>
                <span className="hidden min-[360px]:inline sm:hidden text-[11px]">HSK</span>
              </button>
              <button
                type="button"
                onClick={() => onLanguageChange("japanese")}
                className={`flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3.5 py-1 sm:py-1.5 rounded-full text-xs font-bold transition-all duration-200 cursor-pointer min-h-[32px] sm:min-h-[36px] border-none ${
                  currentLanguage === "japanese"
                    ? "bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] shadow-xs"
                    : "text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)]"
                }`}
                aria-pressed={currentLanguage === "japanese"}
              >
                <span className="font-cjk font-black text-[11px] tracking-tighter">日</span>
                <span className="hidden sm:inline">Japanese (JLPT)</span>
                <span className="hidden min-[360px]:inline sm:hidden text-[11px]">JLPT</span>
              </button>
              <button
                type="button"
                onClick={() => onLanguageChange("russian")}
                className={`flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3.5 py-1 sm:py-1.5 rounded-full text-xs font-bold transition-all duration-200 cursor-pointer min-h-[32px] sm:min-h-[36px] border-none ${
                  currentLanguage === "russian"
                    ? "bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] shadow-xs"
                    : "text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)]"
                }`}
                aria-pressed={currentLanguage === "russian"}
              >
                <span className="font-montserrat font-black text-[10px] tracking-tighter">РУ</span>
                <span className="hidden sm:inline">Russian (ТРКИ)</span>
                <span className="hidden min-[360px]:inline sm:hidden text-[11px]">ТРКИ</span>
              </button>
            </div>

            {/* Primary Navigation Link: Progress Page vs Library */}
            {isOnProgressPage && (
              <Link
                href="/"
                className="flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3.5 py-1 sm:py-1.5 rounded-full text-xs font-bold tracking-tight transition-all duration-200 cursor-pointer min-h-[32px] sm:min-h-[36px] shadow-xs bg-[var(--md-sys-color-surface-container-high)] hover:bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-surface)] hover:text-[var(--md-sys-color-on-primary)]"
                aria-label="Return to Story Library"
              >
                <BookOpen className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden md:inline">Library</span>
              </Link>
            )}

            <Link
              href="/progress"
              className={`flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3.5 py-1 sm:py-1.5 rounded-full text-xs font-bold tracking-tight transition-all duration-200 cursor-pointer min-h-[32px] sm:min-h-[36px] shadow-xs active:scale-95 ${
                isOnProgressPage
                  ? "bg-[var(--md-sys-color-secondary)] text-[var(--md-sys-color-on-secondary)]"
                  : hasAnyActivity
                  ? "bg-[var(--md-sys-color-secondary)] text-[var(--md-sys-color-on-secondary)] hover:opacity-95"
                  : "bg-[var(--md-sys-color-surface-container-high)] hover:bg-[var(--md-sys-color-secondary)] text-[var(--md-sys-color-on-surface)] hover:text-[var(--md-sys-color-on-secondary)]"
              }`}
              aria-label="Navigate to Growth and Progress Page"
              aria-current={isOnProgressPage ? "page" : undefined}
              title="Observe your reading growth, charts, and vocabulary mastery"
            >
              {currentStreak > 0 ? (
                <Flame className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <BarChart3 className="w-3.5 h-3.5 shrink-0" />
              )}
              <span className="hidden md:inline">Progress</span>
              {hasAnyActivity ? (
                <span className="text-[11px] font-mono font-bold tabular-nums px-1.5 py-0.2 rounded-full bg-black/15">
                  {currentStreak > 0 ? `${currentStreak}D` : `${completedForLang}`}
                </span>
              ) : (
                <span className="hidden min-[360px]:inline md:hidden text-[11px]">Progress</span>
              )}
            </Link>

            {/* Install & Offline Pack Button */}
            <button
              type="button"
              onClick={handleInstallClick}
              className={`flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3.5 py-1 sm:py-1.5 rounded-full text-xs font-bold tracking-tight transition-all duration-200 cursor-pointer min-h-[32px] sm:min-h-[36px] shadow-xs active:scale-95 border-none ${
                isDownloading || isOfflineReady || isInstalled
                  ? "bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]"
                  : "bg-[var(--md-sys-color-surface-container-high)] hover:bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-surface)] hover:text-[var(--md-sys-color-on-primary-container)]"
              }`}
              aria-label="Install App and Offline Audio"
              title="Install App & Download Offline Audio"
            >
              {isDownloading ? (
                <>
                  <span className="w-2.5 h-2.5 rounded-full bg-[var(--md-sys-color-primary)] animate-ping shrink-0" />
                  <span className="hidden min-[360px]:inline text-[11px] tabular-nums">
                    {activeProgress ? `${activeProgress.percentage.toFixed(0)}%` : "Downloading"}
                  </span>
                </>
              ) : isOfflineReady ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[var(--md-sys-color-primary)] shrink-0" />
                  <span className="hidden sm:inline font-bold">Offline Ready</span>
                  <span className="hidden min-[360px]:inline sm:hidden text-[11px]">Ready</span>
                </>
              ) : isInstalled ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[var(--md-sys-color-primary)] shrink-0" />
                  <span className="hidden sm:inline font-bold">Installed</span>
                  <span className="hidden min-[360px]:inline sm:hidden text-[11px]">App</span>
                </>
              ) : (
                <>
                  <Download className="w-3.5 h-3.5 text-[var(--md-sys-color-primary)] shrink-0" />
                  <span className="hidden sm:inline">Install App</span>
                  <span className="hidden min-[360px]:inline sm:hidden text-[11px]">Install</span>
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      <InstallOfflineModal
        isOpen={showInstallModal}
        onClose={() => setShowInstallModal(false)}
        currentLanguage={currentLanguage}
        onLanguageChange={onLanguageChange}
        deferredPrompt={deferredPrompt}
        isAppInstalled={isInstalled}
        onAppInstalled={() => setIsInstalled(true)}
      />
    </>
  );
}
