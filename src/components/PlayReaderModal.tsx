"use client";

import React, { useState, useEffect, useRef } from "react";
import {
  X,
  Play,
  Pause,
  RotateCcw,
  Volume2,
  VolumeX,
  ChevronRight,
  ChevronLeft,
  Users,
  Theater,
  Languages,
  BookOpen,
  Sparkles,
  CheckCircle2,
  Mic,
  SkipForward,
  SkipBack,
  Info,
  Check,
  SlidersHorizontal,
} from "lucide-react";
import { PlayMetadata, PlayCatalogItem } from "@/types";
import { convertRubyHtmlToRomaji } from "@/lib/japaneseRomaji";
import { progressManager, useProgressStore } from "@/lib/progressManager";
import { useModalDialog } from "@/lib/useModalDialog";

interface PlayReaderModalProps {
  play: PlayMetadata;
  isOpen: boolean;
  onClose: () => void;
  availablePlays?: PlayCatalogItem[];
  onSelectPlay?: (playId: string) => void;
}

type RehearsalMode = "chunk" | "roleplay" | "continuous";
type CharacterRole = string;

export default function PlayReaderModal({
  play,
  isOpen,
  onClose,
  availablePlays,
  onSelectPlay,
}: PlayReaderModalProps) {
  // Navigation State
  const [activeSceneIndex, setActiveSceneIndex] = useState(0);
  const currentScene = play.scenes[activeSceneIndex] || play.scenes[0];

  // Abstraction & Playback Modes
  const [mode, setMode] = useState<RehearsalMode>("chunk");
  const [userRole, setUserRole] = useState<CharacterRole>("all");
  const [shadowingPause, setShadowingPause] = useState<number>(1.5); // seconds after chunk ends

  // Chunk State
  const [activeChunkIndex, setActiveChunkIndex] = useState(0);
  const activeChunk = currentScene.chunks[activeChunkIndex] || currentScene.chunks[0];
  const [isWaitingForUserSpeech, setIsWaitingForUserSpeech] = useState(false);

  // Audio Engine State
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(currentScene?.duration || 0);
  const [playbackSpeed, setPlaybackSpeed] = useState(1.0);
  const [isMuted, setIsMuted] = useState(false);

  // Play Rehearsal Progress State
  const progressStore = useProgressStore();
  const playProgress = progressStore.plays[play.id];
  const isCurrentSceneCompleted = Boolean(
    playProgress?.completedScenes?.includes(currentScene.scene_number)
  );
  const lastRehearsalTickRef = useRef<number | null>(null);

  // Display Settings
  const [showEnglish, setShowEnglish] = useState(true);
  const [showReading, setShowReading] = useState(true);
  const [japaneseReadingMode, setJapaneseReadingMode] = useState<"furigana" | "romaji">("furigana");
  const [showSettingInfo, setShowSettingInfo] = useState(false);
  const [isDisplayMenuOpen, setIsDisplayMenuOpen] = useState(false);
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);
  const dialogContainerRef = useRef<HTMLDivElement | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);

  useModalDialog(dialogContainerRef, isOpen);

  const triggerFeedback = (msg: string) => {
    setStatusFeedback(msg);
    if (feedbackTimerRef.current) {
      window.clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = window.setTimeout(() => {
      setStatusFeedback(null);
    }, 2400);
  };

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) {
        window.clearTimeout(feedbackTimerRef.current);
      }
    };
  }, []);

  // Card list ref for auto-scrolling
  const cardRefs = useRef<(HTMLDivElement | null)[]>([]);

  // Reset state when play changes
  useEffect(() => {
    setActiveSceneIndex(0);
    setActiveChunkIndex(0);
    setUserRole("all");
    setIsWaitingForUserSpeech(false);
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      setIsPlaying(false);
    }
  }, [play.id]);

  // Reset chunk when scene changes
  useEffect(() => {
    setActiveChunkIndex(0);
    setIsWaitingForUserSpeech(false);
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      setIsPlaying(false);
    }
  }, [activeSceneIndex]);

  // Sync audio source when scene changes (supporting Cloudflare R2 CDN base URL)
  useEffect(() => {
    if (audioRef.current && currentScene) {
      const rawAudioBase = process.env.NEXT_PUBLIC_AUDIO_BASE_URL?.replace(/\/$/, "") || "";
      const src = currentScene.audio_url?.startsWith("http")
        ? currentScene.audio_url
        : `${rawAudioBase}${currentScene.audio_url}`;
      audioRef.current.src = src;
      audioRef.current.load();
    }
  }, [currentScene]);

  // Auto-scroll active chunk into view
  useEffect(() => {
    if (cardRefs.current[activeChunkIndex]) {
      cardRefs.current[activeChunkIndex]?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    }
  }, [activeChunkIndex]);

  // Audio time update handler with CHUNK CLAMPING
  const handleTimeUpdate = () => {
    if (!audioRef.current) return;
    const curr = audioRef.current.currentTime;
    setCurrentTime(curr);

    if (!audioRef.current.paused) {
      const now = performance.now();
      if (lastRehearsalTickRef.current !== null) {
        const deltaSec = (now - lastRehearsalTickRef.current) / 1000;
        if (deltaSec >= 1.0) {
          const isFinalChunkDone =
            activeChunkIndex === currentScene.chunks.length - 1 &&
            curr >= activeChunk.end - 0.3;
          progressManager.recordPlayProgress(
            play.id,
            play.total_scenes,
            currentScene.scene_number,
            Math.min(deltaSec, 5),
            isFinalChunkDone
          );
          lastRehearsalTickRef.current = now;
        }
      } else {
        lastRehearsalTickRef.current = now;
      }
    }

    if (mode === "chunk") {
      // Clamped playback: pause as soon as active chunk ends
      if (curr >= activeChunk.end) {
        audioRef.current.pause();
        setIsPlaying(false);
        lastRehearsalTickRef.current = null;
        if (activeChunkIndex === currentScene.chunks.length - 1) {
          progressManager.recordPlayProgress(
            play.id,
            play.total_scenes,
            currentScene.scene_number,
            0,
            true
          );
        }
        // Optional auto-advance with shadowing pause
        if (shadowingPause > 0 && activeChunkIndex < currentScene.chunks.length - 1) {
          // trigger timeout for next chunk
        }
      }
    } else if (mode === "roleplay") {
      // Roleplay partner mode
      if (curr >= activeChunk.end) {
        audioRef.current.pause();
        setIsPlaying(false);
        lastRehearsalTickRef.current = null;

        // Check if NEXT chunk is the user's role
        const nextIdx = activeChunkIndex + 1;
        if (nextIdx < currentScene.chunks.length) {
          const nextChunk = currentScene.chunks[nextIdx];
          if (nextChunk.speaker === userRole) {
            setActiveChunkIndex(nextIdx);
            setIsWaitingForUserSpeech(true);
          } else {
            setActiveChunkIndex(nextIdx);
            setIsWaitingForUserSpeech(false);
          }
        } else {
          progressManager.recordPlayProgress(
            play.id,
            play.total_scenes,
            currentScene.scene_number,
            0,
            true
          );
        }
      }
    } else if (mode === "continuous") {
      // Continuous playback: advance active chunk marker to match audio
      const matchingIdx = currentScene.chunks.findIndex(
        (c) => curr >= c.start && curr <= c.end + 0.2
      );
      if (matchingIdx !== -1 && matchingIdx !== activeChunkIndex) {
        setActiveChunkIndex(matchingIdx);
      }
    }
  };

  // Play a specific chunk (Level 1 interaction)
  const playChunk = (index: number) => {
    if (!audioRef.current) return;
    const chunk = currentScene.chunks[index];
    if (!chunk) return;

    setActiveChunkIndex(index);
    setIsWaitingForUserSpeech(false);

    audioRef.current.currentTime = chunk.start;
    audioRef.current
      .play()
      .then(() => setIsPlaying(true))
      .catch(console.error);
  };

  // Toggle Play / Pause
  const togglePlay = () => {
    if (!audioRef.current) return;
    if (isPlaying) {
      audioRef.current.pause();
      setIsPlaying(false);
    } else {
      if (mode === "chunk") {
        audioRef.current.currentTime = activeChunk.start;
      }
      audioRef.current
        .play()
        .then(() => setIsPlaying(true))
        .catch(console.error);
    }
  };

  // Replay current chunk
  const replayCurrentChunk = () => {
    playChunk(activeChunkIndex);
  };

  // Navigate Chunks
  const goToPreviousChunk = () => {
    if (activeChunkIndex > 0) {
      const prevIdx = activeChunkIndex - 1;
      setActiveChunkIndex(prevIdx);
      if (mode === "chunk" || mode === "roleplay") {
        playChunk(prevIdx);
      } else if (audioRef.current) {
        audioRef.current.currentTime = currentScene.chunks[prevIdx].start;
      }
    }
  };

  const goToNextChunk = () => {
    if (activeChunkIndex < currentScene.chunks.length - 1) {
      const nextIdx = activeChunkIndex + 1;
      setActiveChunkIndex(nextIdx);
      setIsWaitingForUserSpeech(false);
      if (mode === "chunk" || mode === "roleplay") {
        playChunk(nextIdx);
      } else if (audioRef.current) {
        audioRef.current.currentTime = currentScene.chunks[nextIdx].start;
      }
    }
  };

  // User confirmed their speech turn in roleplay mode
  const handleUserSpokeLine = () => {
    setIsWaitingForUserSpeech(false);
    goToNextChunk();
  };

  // Global Scrubber seek (Level 2 interaction)
  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const time = parseFloat(e.target.value);
    setCurrentTime(time);
    if (audioRef.current) {
      audioRef.current.currentTime = time;
    }
    // Find matching chunk
    const matchingIdx = currentScene.chunks.findIndex(
      (c) => time >= c.start && time <= c.end
    );
    if (matchingIdx !== -1) {
      setActiveChunkIndex(matchingIdx);
    }
  };

  // Keyboard Navigation
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!isOpen) return;
      if (e.key === "Escape") {
        if (isDisplayMenuOpen) {
          e.preventDefault();
          setIsDisplayMenuOpen(false);
          return;
        }
        onClose();
      } else if (e.key === " " && e.target === document.body) {
        e.preventDefault();
        if (isWaitingForUserSpeech) {
          handleUserSpokeLine();
        } else {
          togglePlay();
        }
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        goToPreviousChunk();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        goToNextChunk();
      } else if (e.key.toLowerCase() === "r") {
        e.preventDefault();
        replayCurrentChunk();
      } else if (e.key.toLowerCase() === "t") {
        e.preventDefault();
        setShowEnglish((prev) => !prev);
      } else if (e.key.toLowerCase() === "f") {
        e.preventDefault();
        setShowReading((prev) => !prev);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, isDisplayMenuOpen, activeChunkIndex, isPlaying, isWaitingForUserSpeech]);

  if (!isOpen) return null;

  const formatTime = (secs: number) => {
    if (isNaN(secs)) return "0:00";
    const m = Math.floor(secs / 60);
    const s = Math.floor(secs % 60);
    return `${m}:${s < 10 ? "0" : ""}${s}`;
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="play-modal-title"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-md flex items-center justify-center p-0 sm:p-4 overflow-hidden modal-scroll-contain"
    >
      <div
        ref={dialogContainerRef}
        tabIndex={-1}
        onClick={(e) => {
          e.stopPropagation();
          setIsDisplayMenuOpen(false);
        }}
        className="bg-[var(--md-sys-color-surface)] text-[var(--md-sys-color-on-surface)] w-full max-w-5xl h-full sm:h-auto sm:max-h-[92vh] rounded-none sm:rounded-3xl flex flex-col shadow-2xl border-0 sm:border border-[var(--md-sys-color-outline-variant)]/60 overflow-hidden animate-in fade-in zoom-in-95 duration-200 relative outline-none"
      >
        
        {/* Hidden Audio Element */}
        <audio
          ref={audioRef}
          src={currentScene.audio_url}
          preload="auto"
          onPlay={() => {
            lastRehearsalTickRef.current = performance.now();
          }}
          onPause={() => {
            lastRehearsalTickRef.current = null;
          }}
          onTimeUpdate={handleTimeUpdate}
          onLoadedMetadata={() => setDuration(audioRef.current?.duration || currentScene.duration)}
          onEnded={() => {
            setIsPlaying(false);
            lastRehearsalTickRef.current = null;
            progressManager.recordPlayProgress(
              play.id,
              play.total_scenes,
              currentScene.scene_number,
              0,
              true
            );
          }}
        />

        {/* Polite live status banner for scene completion */}
        <div className="sr-only" role="status" aria-live="polite">
          {statusFeedback || ""}
        </div>
        {statusFeedback && (
          <div className="pointer-events-none fixed bottom-20 left-1/2 -translate-x-1/2 z-[60] px-4 py-2 rounded-full bg-[var(--md-sys-color-secondary)] text-[var(--md-sys-color-on-secondary)] text-xs font-semibold shadow-lg flex items-center gap-1.5 animate-in fade-in slide-in-from-bottom-2 duration-150">
            <Check className="w-3.5 h-3.5" />
            <span>{statusFeedback}</span>
          </div>
        )}

        {/* 1. Modal Top Bar: Play Identity */}
        <div className="bg-[var(--md-sys-color-surface-container-high)] px-3 sm:px-6 py-2 sm:py-3 border-b border-[var(--md-sys-color-outline-variant)]/60 flex items-center justify-between gap-2 sm:gap-3 shrink-0">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
            <div className="hidden sm:flex w-10 h-10 rounded-2xl bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] items-center justify-center shrink-0 shadow-sm">
              <Theater className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 min-w-0">
                <h2
                  id="play-modal-title"
                  className="text-sm sm:text-lg font-bold tracking-tight truncate"
                >
                  {play.title_ja}
                </h2>
                <span className="hidden sm:inline-block text-xs px-2 py-0.5 rounded-full bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] font-medium whitespace-nowrap shrink-0">
                  {play.title_en}
                </span>
                <span className="text-[11px] sm:text-xs px-2 py-0.5 rounded-full bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] font-semibold whitespace-nowrap shrink-0">
                  JLPT {play.jlpt_level}
                </span>
              </div>
              <p className="text-[11px] sm:text-xs text-[var(--md-sys-color-on-surface-variant)] truncate">
                <span className="sm:hidden">{play.title_en} · {play.author_ja}</span>
                <span className="hidden sm:inline">{play.author_ja} ({play.author_en}) · {play.year}年 · {play.total_scenes}場構成</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {availablePlays && availablePlays.length > 1 && onSelectPlay && (
              <select
                value={play.id}
                onChange={(e) => onSelectPlay(e.target.value)}
                aria-label="Switch theatrical play"
                className="hidden sm:block text-xs bg-[var(--md-sys-color-surface-container-lowest)] text-[var(--md-sys-color-on-surface)] border-none rounded-full px-3 min-h-[44px] font-medium cursor-pointer focus:outline-none max-w-[200px] truncate"
                title="Switch Play"
              >
                {availablePlays.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title_ja}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={() => setShowSettingInfo(!showSettingInfo)}
              aria-expanded={showSettingInfo}
              aria-label="Setting and Characters Dossier"
              className={`min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center transition-colors cursor-pointer border-none ${
                showSettingInfo
                  ? "bg-[var(--md-sys-color-secondary)] text-[var(--md-sys-color-on-secondary)]"
                  : "bg-[var(--md-sys-color-surface-container)] text-[var(--md-sys-color-on-surface)] hover:bg-[var(--md-sys-color-surface-container-highest)]"
              }`}
              title="Setting & Characters Dossier"
            >
              <Info className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="min-w-[44px] min-h-[44px] text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)] rounded-full hover:bg-[var(--md-sys-color-surface-container-highest)] flex items-center justify-center transition-colors cursor-pointer border-none"
              aria-label="Close Play Modal"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Setting Dossier Accordion */}
        {showSettingInfo && (
          <div className="bg-[var(--md-sys-color-surface-container)] px-4 sm:px-6 py-3 border-b border-[var(--md-sys-color-outline-variant)]/50 text-xs grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4 animate-in slide-in-from-top-2 shrink-0 max-h-[40vh] overflow-y-auto">
            {availablePlays && availablePlays.length > 1 && onSelectPlay && (
              <div className="sm:hidden space-y-1">
                <span className="font-semibold text-[var(--md-sys-color-primary)]">Switch Play:</span>
                <select
                  value={play.id}
                  onChange={(e) => onSelectPlay(e.target.value)}
                  aria-label="Switch theatrical play"
                  className="w-full text-xs bg-[var(--md-sys-color-surface-container-lowest)] text-[var(--md-sys-color-on-surface)] border-none rounded-xl px-3 min-h-[44px] font-medium cursor-pointer"
                >
                  {availablePlays.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title_ja} ({p.title_en})
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <span className="font-semibold text-[var(--md-sys-color-primary)]">登場人物 (Dramatis Personae):</span>
              <ul className="mt-1 space-y-1">
                {play.characters.map((c) => (
                  <li key={c.name_ja} className="flex gap-2 flex-wrap">
                    <span className={`px-1.5 py-0.5 rounded font-bold ${c.gender === 'male' ? 'bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]' : 'bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)]'}`}>
                      {c.name_ja} ({c.name_en})
                    </span>
                    <span className="text-[var(--md-sys-color-on-surface-variant)]">{c.role_description}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <span className="font-semibold text-[var(--md-sys-color-primary)]">時と場所 (Setting &amp; Stage):</span>
              <p className="mt-1 text-[var(--md-sys-color-on-surface-variant)]">
                <strong>時:</strong> {play.setting.time_ja} ({play.setting.time_en})<br/>
                <strong>所:</strong> {play.setting.place_ja} ({play.setting.place_en})
              </p>
            </div>
          </div>
        )}

        {/* 2. Scene Tabs & Display Settings Anchor (Zero Hidden Overflow) */}
        <div className="relative z-20 bg-[var(--md-sys-color-surface-container-low)] px-3 sm:px-6 py-1.5 sm:py-2 border-b border-[var(--md-sys-color-outline-variant)]/60 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5 flex-wrap min-w-0">
            {play.scenes.map((scene, idx) => {
              const isSelected = idx === activeSceneIndex;
              const isSceneDone = Boolean(
                playProgress?.completedScenes?.includes(scene.scene_number)
              );
              return (
                <button
                  key={scene.id}
                  type="button"
                  onClick={() => setActiveSceneIndex(idx)}
                  aria-pressed={isSelected}
                  className={`px-3 min-h-[44px] sm:min-h-[38px] rounded-full text-xs sm:text-sm font-medium transition-all flex items-center gap-1.5 whitespace-nowrap cursor-pointer border-none ${
                    isSelected
                      ? "bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] shadow-xs font-semibold"
                      : isSceneDone
                      ? "bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] font-semibold"
                      : "bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)] hover:bg-[var(--md-sys-color-surface-container-highest)]"
                  }`}
                >
                  {isSceneDone && <Check className="w-3.5 h-3.5 shrink-0" />}
                  <span>第{scene.scene_number}場</span>
                  <span className="opacity-85 hidden lg:inline text-xs font-normal max-w-[140px] truncate">
                    {scene.title_en.split(":")[1] || scene.title_en}
                  </span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setIsDisplayMenuOpen((prev) => !prev);
            }}
            aria-expanded={isDisplayMenuOpen}
            aria-controls="play-display-popover"
            className={`px-3.5 min-h-[44px] sm:min-h-[38px] rounded-full text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer border-none whitespace-nowrap shrink-0 ${
              isDisplayMenuOpen
                ? "bg-[var(--md-sys-color-secondary)] text-[var(--md-sys-color-on-secondary)] shadow-xs"
                : "bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)] hover:bg-[var(--md-sys-color-surface-container-highest)]"
            }`}
          >
            <SlidersHorizontal className="w-4 h-4" />
            <span>Display</span>
          </button>

          {/* Display Settings Popover */}
          {isDisplayMenuOpen && (
            <div
              id="play-display-popover"
              onClick={(e) => e.stopPropagation()}
              className="absolute left-3 right-3 sm:left-auto sm:right-6 top-full mt-2 sm:w-80 rounded-2xl bg-[var(--md-sys-color-surface-container-lowest)] shadow-2xl p-4 space-y-4 z-30 max-h-[65vh] overflow-y-auto ring-1 ring-[var(--md-sys-color-outline-variant)]/50"
            >
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--md-sys-color-on-surface-variant)]">
                  Reading Alphabet
                </div>
                <div className="grid grid-cols-2 gap-1.5 bg-[var(--md-sys-color-surface-container-high)] p-1 rounded-full">
                  <button
                    type="button"
                    onClick={() => setJapaneseReadingMode("furigana")}
                    aria-pressed={japaneseReadingMode === "furigana"}
                    className={`min-h-[44px] rounded-full text-xs font-semibold transition-all cursor-pointer border-none ${
                      japaneseReadingMode === "furigana"
                        ? "bg-[var(--md-sys-color-surface-container-lowest)] text-[var(--md-sys-color-on-surface)] shadow-xs"
                        : "text-[var(--md-sys-color-on-surface-variant)]"
                    }`}
                  >
                    Furigana
                  </button>
                  <button
                    type="button"
                    onClick={() => setJapaneseReadingMode("romaji")}
                    aria-pressed={japaneseReadingMode === "romaji"}
                    className={`min-h-[44px] rounded-full text-xs font-semibold transition-all cursor-pointer border-none ${
                      japaneseReadingMode === "romaji"
                        ? "bg-[var(--md-sys-color-surface-container-lowest)] text-[var(--md-sys-color-on-surface)] shadow-xs"
                        : "text-[var(--md-sys-color-on-surface-variant)]"
                    }`}
                  >
                    Romaji
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--md-sys-color-on-surface-variant)]">
                  Script &amp; Translation
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setShowReading(!showReading)}
                    aria-pressed={showReading}
                    title="Toggle phonetic readings on/off (Shortcut: F)"
                    className={`px-3.5 min-h-[44px] rounded-full text-xs font-semibold transition-all cursor-pointer border-none ${
                      showReading
                        ? "bg-[var(--md-sys-color-secondary)] text-[var(--md-sys-color-on-secondary)] shadow-xs"
                        : "bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)]"
                    }`}
                  >
                    {showReading ? "Readings: On" : "Readings: Off (Kanji)"}
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowEnglish(!showEnglish)}
                    aria-pressed={showEnglish}
                    title="Toggle English translation on/off (Shortcut: T)"
                    className={`px-3.5 min-h-[44px] rounded-full text-xs font-semibold transition-all cursor-pointer border-none ${
                      showEnglish
                        ? "bg-[var(--md-sys-color-secondary)] text-[var(--md-sys-color-on-secondary)] shadow-xs"
                        : "bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)]"
                    }`}
                  >
                    {showEnglish ? "English: On" : "English: Off"}
                  </button>
                </div>
              </div>

              {availablePlays && availablePlays.length > 1 && onSelectPlay && (
                <div className="space-y-1.5 sm:hidden">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--md-sys-color-on-surface-variant)]">
                    Switch Play
                  </div>
                  <select
                    value={play.id}
                    onChange={(e) => {
                      onSelectPlay(e.target.value);
                      setIsDisplayMenuOpen(false);
                    }}
                    aria-label="Switch theatrical play"
                    className="w-full text-xs bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)] border-none rounded-xl px-3 min-h-[44px] font-medium cursor-pointer"
                  >
                    {availablePlays.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title_ja}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}
        </div>

        {/* 3. Rehearsal Mode Bar & Role Selector Sub-bar */}
        <div className="bg-[var(--md-sys-color-surface-container-lowest)] px-3 sm:px-6 py-1.5 sm:py-2 border-b border-[var(--md-sys-color-outline-variant)]/40 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--md-sys-color-on-surface-variant)] shrink-0">
          <div className="flex items-center gap-1 bg-[var(--md-sys-color-surface-container-high)] p-1 rounded-full w-full sm:w-auto justify-between sm:justify-start">
            <button
              type="button"
              onClick={() => { setMode("chunk"); setIsWaitingForUserSpeech(false); }}
              aria-pressed={mode === "chunk"}
              className={`flex-1 sm:flex-initial px-3 min-h-[40px] sm:min-h-[34px] rounded-full text-xs font-semibold transition-all cursor-pointer border-none whitespace-nowrap ${
                mode === "chunk"
                  ? "bg-[var(--md-sys-color-surface-container-lowest)] text-[var(--md-sys-color-on-surface)] shadow-xs"
                  : "text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)]"
              }`}
            >
              <span className="sm:hidden">Rehearse</span>
              <span className="hidden sm:inline">Rehearse (Chunk)</span>
            </button>
            <button
              type="button"
              onClick={() => { setMode("roleplay"); }}
              aria-pressed={mode === "roleplay"}
              className={`flex-1 sm:flex-initial px-3 min-h-[40px] sm:min-h-[34px] rounded-full text-xs font-semibold transition-all flex items-center justify-center gap-1.5 cursor-pointer border-none whitespace-nowrap ${
                mode === "roleplay"
                  ? "bg-[var(--md-sys-color-secondary)] text-[var(--md-sys-color-on-secondary)] shadow-xs"
                  : "text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)]"
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>Roleplay</span>
            </button>
            <button
              type="button"
              onClick={() => { setMode("continuous"); setIsWaitingForUserSpeech(false); }}
              aria-pressed={mode === "continuous"}
              className={`flex-1 sm:flex-initial px-3 min-h-[40px] sm:min-h-[34px] rounded-full text-xs font-semibold transition-all cursor-pointer border-none whitespace-nowrap ${
                mode === "continuous"
                  ? "bg-[var(--md-sys-color-surface-container-lowest)] text-[var(--md-sys-color-on-surface)] shadow-xs"
                  : "text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)]"
              }`}
            >
              Full Audio
            </button>
          </div>

          {mode === "roleplay" && (
            <div className="flex items-center gap-1.5 bg-[var(--md-sys-color-secondary-container)] px-3 py-1 rounded-full shadow-2xs flex-wrap">
              <span className="font-semibold text-[var(--md-sys-color-on-secondary-container)]">My Role:</span>
              <button
                type="button"
                onClick={() => setUserRole("all")}
                aria-pressed={userRole === "all"}
                className={`px-2.5 min-h-[36px] rounded-full text-xs font-medium transition-all cursor-pointer border-none ${userRole === "all" ? "bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] font-bold shadow-xs" : "bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface-variant)]"}`}
              >
                None
              </button>
              {play.characters.map((c) => (
                <button
                  key={c.name_ja}
                  type="button"
                  onClick={() => setUserRole(c.name_ja)}
                  aria-pressed={userRole === c.name_ja}
                  className={`px-2.5 min-h-[36px] rounded-full text-xs font-medium transition-all cursor-pointer border-none ${
                    userRole === c.name_ja
                      ? c.gender === "male"
                        ? "bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] font-bold shadow-xs"
                        : "bg-[var(--md-sys-color-secondary)] text-[var(--md-sys-color-on-secondary)] font-bold shadow-xs"
                      : c.gender === "male"
                      ? "bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] hover:opacity-90"
                      : "bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)] hover:opacity-90"
                  }`}
                >
                  {c.name_ja} ({c.name_en})
                </button>
              ))}
            </div>
          )}

          <div className="hidden md:flex items-center gap-2 text-xs text-[var(--md-sys-color-on-surface-variant)] min-w-0">
            <span className="font-semibold text-[var(--md-sys-color-on-surface)] truncate max-w-[240px]">
              {currentScene.title_ja}
            </span>
            <span>·</span>
            <span className="whitespace-nowrap">{currentScene.chunks.length} turns</span>
          </div>
        </div>

        {/* 3. Main Script Dialogue Flow (Level 1: Chunks) */}
        <div className="flex-1 overflow-y-auto px-3 sm:px-8 py-4 sm:py-6 modal-scroll-contain">
          <div className="max-w-3xl mx-auto space-y-4">
          {currentScene.chunks.map((chunk, index) => {
            const isActive = index === activeChunkIndex;
            const isUserTurn = mode === "roleplay" && chunk.speaker === userRole;
            const isStage = chunk.type === "stage_direction";
            const hasDistinctDirectionEn =
              Boolean(chunk.direction_en) &&
              chunk.direction_en?.trim() !== chunk.text_en?.trim();

            if (isStage) {
              return (
                <div
                  key={chunk.id}
                  ref={(el) => { cardRefs.current[index] = el; }}
                  onClick={() => playChunk(index)}
                  className={`py-2.5 px-4 rounded-xl text-center cursor-pointer transition-all ${
                    isActive
                      ? "bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] shadow-2xs"
                      : "text-[var(--md-sys-color-on-surface-variant)] hover:bg-[var(--md-sys-color-surface-container)]"
                  }`}
                >
                  <span className="italic text-xs sm:text-sm font-serif">
                    ［ト書き：{chunk.direction_ja}］
                  </span>
                  {showEnglish && chunk.direction_en && (
                    <div className="text-xs italic text-[var(--md-sys-color-on-surface-variant)] mt-0.5">
                      ({chunk.direction_en})
                    </div>
                  )}
                </div>
              );
            }

            const charMeta = play.characters.find((c) => c.name_ja === chunk.speaker);
            const isMale = charMeta?.gender === "male";
            const speakerColor = isMale
              ? "bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]"
              : "bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)]";

            return (
              <div
                key={chunk.id}
                ref={(el) => { cardRefs.current[index] = el; }}
                onClick={() => playChunk(index)}
                className={`p-3.5 sm:p-4 rounded-2xl transition-all cursor-pointer relative group ${
                  isActive
                    ? "bg-[var(--md-sys-color-surface-container-high)] shadow-md ring-2 ring-[var(--md-sys-color-primary)]"
                    : "bg-[var(--md-sys-color-surface-container-lowest)] hover:bg-[var(--md-sys-color-surface-container-low)] shadow-2xs"
                } ${isUserTurn && isWaitingForUserSpeech && isActive ? "ring-2 ring-[var(--md-sys-color-secondary)] animate-pulse bg-[var(--md-sys-color-secondary-container)]/30" : ""}`}
              >
                {/* Turn Header: Speaker & Action Direction */}
                <div className="flex items-center justify-between gap-2 mb-2">
                  <div className="flex items-center gap-2 flex-wrap min-w-0">
                    <span className={`px-2.5 py-0.5 rounded-md text-xs font-bold whitespace-nowrap ${speakerColor}`}>
                      {chunk.speaker} ({chunk.speaker_en})
                    </span>
                    {chunk.direction_ja && (
                      <span className="text-xs italic text-[var(--md-sys-color-on-surface-variant)] font-serif">
                        （{chunk.direction_ja}）
                      </span>
                    )}
                    {isUserTurn && (
                      <span className="px-2 py-0.5 rounded-full bg-[var(--md-sys-color-secondary)] text-[var(--md-sys-color-on-secondary)] text-[10px] font-bold tracking-wide uppercase shadow-2xs">
                        Your Turn
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <span className="text-[11px] text-[var(--md-sys-color-on-surface-variant)] font-mono tabular-nums">
                      {formatTime(chunk.start)}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        playChunk(index);
                      }}
                      className="min-w-[44px] min-h-[44px] rounded-full hover:bg-[var(--md-sys-color-surface-container-highest)] text-[var(--md-sys-color-primary)] flex items-center justify-center transition-colors cursor-pointer border-none"
                      title="Replay this chunk"
                      aria-label={`Replay turn ${index + 1}`}
                    >
                      <RotateCcw className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Original Japanese Text (with Furigana, Romaji, or Pure Kanji) */}
                <div
                  className={`text-base sm:text-lg text-[var(--md-sys-color-on-surface)] font-medium ${
                    showReading && chunk.ruby ? "leading-[2.55] pt-1" : "leading-relaxed"
                  }`}
                >
                  {showReading && chunk.ruby ? (
                    <div
                      className="inline-reading-content"
                      dangerouslySetInnerHTML={{
                        __html:
                          japaneseReadingMode === "romaji"
                            ? chunk.ruby_romaji || convertRubyHtmlToRomaji(chunk.ruby)
                            : chunk.ruby,
                      }}
                    />
                  ) : (
                    <span>{chunk.text_ja}</span>
                  )}
                </div>

                {/* Romaji Transcription Line (Visible in Romaji mode) */}
                {showReading && japaneseReadingMode === "romaji" && chunk.romaji && (
                  <div className="mt-1.5 text-xs text-[var(--md-sys-color-primary)] font-mono leading-relaxed">
                    {chunk.romaji}
                  </div>
                )}

                {/* English Theatrical Translation */}
                {showEnglish && chunk.text_en && (
                  <div className="mt-2 text-xs sm:text-sm text-[var(--md-sys-color-on-surface-variant)] border-t border-[var(--md-sys-color-outline-variant)]/30 pt-1.5 leading-relaxed">
                    {hasDistinctDirectionEn && (
                      <span className="italic mr-1.5 text-[var(--md-sys-color-on-surface-variant)]">
                        ({chunk.direction_en})
                      </span>
                    )}
                    <span>{chunk.text_en}</span>
                  </div>
                )}

                {/* Roleplay Active Speech Prompt */}
                {isUserTurn && isWaitingForUserSpeech && isActive && (
                  <div className="mt-3 p-3 rounded-xl bg-[var(--md-sys-color-secondary-container)] flex flex-wrap items-center justify-between gap-3 animate-in fade-in shadow-xs">
                    <div className="flex items-center gap-2 text-xs text-[var(--md-sys-color-on-secondary-container)] font-semibold">
                      <Mic className="w-4 h-4 text-[var(--md-sys-color-secondary)] animate-pulse" />
                      <span>Speak your line aloud! (Shadow or rehearse character)</span>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleUserSpokeLine();
                      }}
                      className="px-3.5 min-h-[44px] bg-[var(--md-sys-color-secondary)] text-[var(--md-sys-color-on-secondary)] rounded-full text-xs font-bold hover:opacity-90 transition-opacity shadow-xs cursor-pointer border-none"
                    >
                      Line Spoken (Next) [Space]
                    </button>
                  </div>
                )}
              </div>
            );
          })}
          </div>
        </div>

        {/* 4. Global Scrubber Timeline (Level 2: Full Audio) */}
        <div className="bg-[var(--md-sys-color-surface-container)] px-3 sm:px-6 py-0.5 sm:py-1 border-t border-[var(--md-sys-color-outline-variant)]/60 shrink-0">
          <div className="flex items-center gap-2 sm:gap-3">
            <span className="text-xs font-mono text-[var(--md-sys-color-on-surface-variant)] w-10 text-right tabular-nums">
              {formatTime(currentTime)}
            </span>
            <div className="flex-1 h-11 flex items-center">
              <input
                type="range"
                aria-label="Scene audio progress"
                min="0"
                max={duration || 100}
                step="0.1"
                value={currentTime}
                onChange={handleSeek}
                className="w-full h-1.5 bg-[var(--md-sys-color-surface-container-highest)] accent-[var(--md-sys-color-primary)] rounded-lg cursor-pointer"
              />
            </div>
            <span className="text-xs font-mono text-[var(--md-sys-color-on-surface-variant)] w-10 tabular-nums">
              {formatTime(duration)}
            </span>
          </div>
        </div>

        {/* 5. Sticky Bottom Rehearsal Transport Bar (Fitts's Law Core) */}
        <div className="bg-[var(--md-sys-color-surface-container-high)] px-2.5 sm:px-6 py-2 sm:py-3 border-t border-[var(--md-sys-color-outline-variant)] flex items-center justify-between gap-1.5 sm:gap-4 shrink-0 safe-bottom">
          {/* Left: Progress info */}
          <div className="hidden md:flex flex-col shrink-0">
            <span className="text-xs font-semibold text-[var(--md-sys-color-on-surface)]">
              Chunk {activeChunkIndex + 1} of {currentScene.chunks.length}
            </span>
            <span className="text-[11px] text-[var(--md-sys-color-on-surface-variant)]">
              {Math.round(((activeChunkIndex + 1) / currentScene.chunks.length) * 100)}% Scene Progress
            </span>
          </div>

          {/* Center: Main Rehearsal Controls (Touch target >= 44pt) */}
          <div className="flex items-center gap-1 sm:gap-2.5 md:mx-auto">
            <button
              type="button"
              onClick={goToPreviousChunk}
              disabled={activeChunkIndex === 0}
              aria-label="Previous chunk"
              className="rounded-full hover:bg-[var(--md-sys-color-surface-container-highest)] disabled:opacity-40 cursor-pointer min-w-[44px] min-h-[44px] flex items-center justify-center transition-colors border-none"
              title="Previous Chunk (Left Arrow)"
            >
              <SkipBack className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={replayCurrentChunk}
              aria-label="Replay active chunk"
              className="rounded-full hover:bg-[var(--md-sys-color-surface-container-highest)] text-[var(--md-sys-color-primary)] cursor-pointer min-w-[44px] min-h-[44px] flex items-center justify-center transition-colors border-none"
              title="Replay Active Chunk (R)"
            >
              <RotateCcw className="w-5 h-5" />
            </button>

            <button
              type="button"
              onClick={togglePlay}
              aria-label={isPlaying ? "Pause chunk" : "Play chunk"}
              className="px-3.5 sm:px-5 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] hover:opacity-95 cursor-pointer min-h-[44px] flex items-center gap-1.5 sm:gap-2 font-bold shadow-md transition-all active:scale-95 whitespace-nowrap border-none"
              title="Play / Pause (Spacebar)"
            >
              {isPlaying ? (
                <>
                  <Pause className="w-4 h-4 sm:w-5 sm:h-5 fill-current shrink-0" />
                  <span className="text-xs sm:text-sm">Pause</span>
                </>
              ) : (
                <>
                  <Play className="w-4 h-4 sm:w-5 sm:h-5 fill-current shrink-0" />
                  <span className="text-xs sm:text-sm sm:hidden">Play</span>
                  <span className="text-xs sm:text-sm hidden sm:inline">Play Chunk</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={goToNextChunk}
              disabled={activeChunkIndex >= currentScene.chunks.length - 1}
              aria-label="Next chunk"
              className="rounded-full hover:bg-[var(--md-sys-color-surface-container-highest)] disabled:opacity-40 cursor-pointer min-w-[44px] min-h-[44px] flex items-center justify-center transition-colors border-none"
              title="Next Chunk (Right Arrow)"
            >
              <SkipForward className="w-5 h-5" />
            </button>
          </div>

          {/* Right: Scene Rehearsal Completion Toggle & Audio Speed Selector */}
          <div className="flex items-center gap-1 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                const nextDone = !isCurrentSceneCompleted;
                progressManager.togglePlaySceneCompleted(
                  play.id,
                  play.total_scenes,
                  currentScene.scene_number
                );
                triggerFeedback(
                  nextDone
                    ? `Scene ${currentScene.scene_number} marked rehearsed`
                    : `Scene ${currentScene.scene_number} marked in progress`
                );
              }}
              aria-pressed={isCurrentSceneCompleted}
              aria-label={isCurrentSceneCompleted ? "Scene rehearsed" : "Mark scene rehearsed"}
              className={`px-2.5 sm:px-3.5 rounded-full text-xs font-semibold transition-all cursor-pointer flex items-center gap-1 min-h-[44px] whitespace-nowrap border-none ${
                isCurrentSceneCompleted
                  ? "bg-[var(--md-sys-color-secondary)] text-[var(--md-sys-color-on-secondary)] shadow-2xs"
                  : "bg-[var(--md-sys-color-surface-container-lowest)] text-[var(--md-sys-color-on-surface)] hover:bg-[var(--md-sys-color-secondary)] hover:text-[var(--md-sys-color-on-secondary)]"
              }`}
              title="Mark this scene as rehearsed"
            >
              <Check className="w-3.5 h-3.5 shrink-0" />
              <span className="md:hidden">{isCurrentSceneCompleted ? "Done" : "Mark"}</span>
              <span className="hidden md:inline">
                {isCurrentSceneCompleted ? "Scene Rehearsed" : "Mark Rehearsed"}
              </span>
            </button>

            <select
              value={String(playbackSpeed)}
              onChange={(e) => {
                const spd = parseFloat(e.target.value);
                setPlaybackSpeed(spd);
                if (audioRef.current) audioRef.current.playbackRate = spd;
              }}
              aria-label="Audio playback speed"
              className="bg-[var(--md-sys-color-surface-container-lowest)] border-none text-xs font-semibold rounded-full px-2 sm:px-3 min-h-[44px] text-[var(--md-sys-color-on-surface)] cursor-pointer shrink-0"
            >
              <option value="0.75">0.75x</option>
              <option value="1">1.0x</option>
              <option value="1.25">1.25x</option>
            </select>
          </div>

        </div>

      </div>
    </div>
  );
}
