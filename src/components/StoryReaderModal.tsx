"use client";

import React, { useState, useEffect, useRef } from "react";
import {
  X,
  Play,
  Pause,
  RotateCcw,
  Volume2,
  VolumeX,
  BookOpen,
  Check,
  Loader2,
  AlignLeft,
  Layers,
  SlidersHorizontal,
} from "lucide-react";
import { StoryCatalogItem, StoryDetail, VocabularyItem, Language } from "@/types";
import { kanaToRomaji, convertRubyHtmlToRomaji } from "@/lib/japaneseRomaji";
import { progressManager, useProgressStore } from "@/lib/progressManager";
import { useModalDialog } from "@/lib/useModalDialog";

interface StoryReaderModalProps {
  story: StoryCatalogItem | null;
  language: Language;
  onClose: () => void;
}

export default function StoryReaderModal({
  story,
  language,
  onClose,
}: StoryReaderModalProps) {
  const isMandarin = language === "mandarin";
  const isJapanese = language === "japanese";
  const isRussian = language === "russian";

  const [detail, setDetail] = useState<StoryDetail | null>(null);
  const [loading, setLoading] = useState(true);

  // Audio state
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isAudioBuffering, setIsAudioBuffering] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackSpeed, setPlaybackSpeed] = useState(1.0);
  const [isMuted, setIsMuted] = useState(false);

  // Progress & listening time tracking refs
  const progressStore = useProgressStore();
  const storyProgress = story ? progressStore.stories[`${language}:${story.id}`] : undefined;
  const isStoryCompleted = storyProgress?.status === "completed";
  const pendingResumeTimeRef = useRef<number>(0);
  const lastPlaybackTickRef = useRef<number | null>(null);

  // Reader settings
  const [showReading, setShowReading] = useState(true); // Pinyin / Reading
  const [japaneseReadingMode, setJapaneseReadingMode] = useState<"furigana" | "romaji">("furigana");
  const [isTraditional, setIsTraditional] = useState(false);
  const [isSpaceOn, setIsSpaceOn] = useState(true);
  const [showTranslation, setShowTranslation] = useState(true);
  const [activeTab, setActiveTab] = useState<"story" | "vocabulary">("story");
  const [fontSize, setFontSize] = useState<"normal" | "large" | "xlarge">("large");
  const [isDisplayMenuOpen, setIsDisplayMenuOpen] = useState(false);
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);
  const dialogContainerRef = useRef<HTMLDivElement | null>(null);
  const readerBodyRef = useRef<HTMLDivElement | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);

  useModalDialog(dialogContainerRef, Boolean(story));

  // Word Tooltip state with on-screen collision clamping and directional arrow
  const [tooltip, setTooltip] = useState<{
    x: number;
    y: number;
    arrowX: number;
    placement: "top" | "bottom";
    width: number;
    pinyin: string;
    reading: string;
    translation: string;
    level: string;
    visible: boolean;
    targetWord?: string;
  }>({
    x: 0,
    y: 0,
    arrowX: 16,
    placement: "top",
    width: 280,
    pinyin: "",
    reading: "",
    translation: "",
    level: "",
    visible: false,
    targetWord: undefined,
  });

  // Interactive Sentence Chunking State
  const [playbackMode, setPlaybackMode] = useState<"continuous" | "chunk">("continuous");
  const [activeChunkIndex, setActiveChunkIndex] = useState<number>(0);
  const [layoutMode, setLayoutMode] = useState<"flow" | "cards">("flow");
  const cardRefs = useRef<(HTMLDivElement | null)[]>([]);

  const hasChunks = Boolean(detail?.chunks && detail.chunks.length > 0);
  const activeChunk = hasChunks && detail?.chunks ? detail.chunks[activeChunkIndex] : null;

  // Memoize rendered chunks with on-the-fly Romaji transliteration for Japanese
  const renderedChunks = React.useMemo(() => {
    if (!detail?.chunks) return [];
    if (isJapanese && japaneseReadingMode === "romaji") {
      return detail.chunks.map((c) => ({
        ...c,
        ruby: convertRubyHtmlToRomaji(c.ruby),
      }));
    }
    return detail.chunks;
  }, [detail?.chunks, isJapanese, japaneseReadingMode]);

  // Group chunks by paragraph for natural reading flow
  const groupedParagraphChunks = React.useMemo(() => {
    if (!renderedChunks || renderedChunks.length === 0) return [];
    const groups: (typeof renderedChunks)[] = [];
    renderedChunks.forEach((chunk) => {
      const pIdx = chunk.paragraph_index ?? 0;
      if (!groups[pIdx]) groups[pIdx] = [];
      groups[pIdx].push(chunk);
    });
    return groups;
  }, [renderedChunks]);

  // Memoize ruby paragraphs with on-the-fly Romaji transliteration for Japanese
  // Kept unconditionally at the top level to strictly adhere to React Rules of Hooks
  const renderedParagraphs = React.useMemo(() => {
    const raw =
      detail?.ruby_paragraphs && detail.ruby_paragraphs.length > 0
        ? detail.ruby_paragraphs
        : isMandarin
        ? (isTraditional ? detail?.traditional_paragraphs : detail?.simplified_paragraphs) || []
        : isJapanese
        ? detail?.japanese_paragraphs || []
        : detail?.russian_paragraphs || [];

    if (isJapanese && japaneseReadingMode === "romaji") {
      return raw.map((p) => convertRubyHtmlToRomaji(p));
    }
    return raw;
  }, [detail, isMandarin, isJapanese, isTraditional, japaneseReadingMode]);

  // Fetch full story details & reset audio state on story/language change
  useEffect(() => {
    if (!story) return;

    const initialRec = progressManager.markStoryOpened(language, story.id);
    pendingResumeTimeRef.current =
      initialRec.status === "in_progress" && initialRec.lastAudioPosition > 3
        ? initialRec.lastAudioPosition
        : 0;
    lastPlaybackTickRef.current = null;

    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      // Proactively trigger eager buffer load for the story under consideration
      audioRef.current.load();
    }
    setIsPlaying(false);
    setIsAudioBuffering(false);
    setCurrentTime(0);
    setDuration(0);

    setLoading(true);
    fetch(`/api/stories/${story.id}?lang=${language}`)
      .then((res) => {
        if (!res.ok) {
          // Fallback to static JSON file on CDN
          return fetch(`/stories/${language}/${story.id}.json`).then((r) => {
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            return r.json();
          });
        }
        return res.json();
      })
      .then((data: StoryDetail) => {
        setDetail(data);
        setLoading(false);
      })
      .catch((err) => {
        console.error("Failed to load story detail:", err);
        setLoading(false);
      });
  }, [story, language]);

  // Pause audio and cleanup when modal is closed / unmounted
  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) {
        window.clearTimeout(feedbackTimerRef.current);
      }
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.removeAttribute("src");
        audioRef.current.load();
      }
    };
  }, []);

  // Keyboard shortcut: ESC closes popover/tooltip before modal, Space toggles audio
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (isDisplayMenuOpen) {
          e.preventDefault();
          setIsDisplayMenuOpen(false);
          return;
        }
        if (tooltip.visible) {
          e.preventDefault();
          closeTooltip();
          return;
        }
        onClose();
      } else if (e.key === " " && e.target === document.body) {
        e.preventDefault();
        togglePlay();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isPlaying, isDisplayMenuOpen, tooltip.visible]);

  // Auto-scroll active card into view in Cards mode
  useEffect(() => {
    if (layoutMode === "cards" && activeChunkIndex !== null && cardRefs.current[activeChunkIndex]) {
      cardRefs.current[activeChunkIndex]?.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
      });
    }
  }, [activeChunkIndex, layoutMode]);

  // Audio event handlers
  const togglePlay = () => {
    if (!audioRef.current) return;
    if (isPlaying) {
      audioRef.current.pause();
      setIsPlaying(false);
      setIsAudioBuffering(false);
    } else {
      if (hasChunks && playbackMode === "chunk" && activeChunk) {
        if (currentTime < activeChunk.start || currentTime >= activeChunk.end) {
          audioRef.current.currentTime = activeChunk.start;
        }
      }
      if (audioRef.current.readyState < 3) {
        setIsAudioBuffering(true);
      }
      audioRef.current
        .play()
        .then(() => {
          setIsPlaying(true);
          setIsAudioBuffering(false);
        })
        .catch((err) => {
          console.error("Audio playback error:", err);
          setIsPlaying(false);
          setIsAudioBuffering(false);
        });
    }
  };

  const playChunk = (index: number, forceChunkMode: boolean = false) => {
    if (!audioRef.current || !detail?.chunks) return;
    const chunk = detail.chunks[index];
    if (!chunk) return;

    setActiveChunkIndex(index);
    if (forceChunkMode) {
      setPlaybackMode("chunk");
    }

    audioRef.current.currentTime = chunk.start;
    audioRef.current
      .play()
      .then(() => setIsPlaying(true))
      .catch(console.error);
  };

  const handleTimeUpdate = () => {
    if (!audioRef.current) return;
    const curr = audioRef.current.currentTime;
    const dur = audioRef.current.duration || duration;
    setCurrentTime(curr);

    if (story && !audioRef.current.paused) {
      const now = performance.now();
      if (lastPlaybackTickRef.current !== null) {
        const deltaSec = (now - lastPlaybackTickRef.current) / 1000;
        if (deltaSec >= 1.0) {
          progressManager.updateAudioProgress(
            language,
            story.id,
            curr,
            dur,
            Math.min(deltaSec, 5)
          );
          lastPlaybackTickRef.current = now;
        }
      } else {
        lastPlaybackTickRef.current = now;
      }
    }

    if (hasChunks && detail?.chunks) {
      if (playbackMode === "chunk") {
        const chunk = detail.chunks[activeChunkIndex];
        if (chunk && curr >= chunk.end) {
          audioRef.current.pause();
          setIsPlaying(false);
        }
      } else if (playbackMode === "continuous") {
        const matchingIdx = detail.chunks.findIndex(
          (c) => curr >= c.start && curr <= c.end + 0.15
        );
        if (matchingIdx !== -1 && matchingIdx !== activeChunkIndex) {
          setActiveChunkIndex(matchingIdx);
        }
      }
    }
  };

  const handleLoadedMetadata = () => {
    if (audioRef.current) {
      const dur = audioRef.current.duration;
      setDuration(dur);
      if (
        pendingResumeTimeRef.current > 3 &&
        Number.isFinite(dur) &&
        pendingResumeTimeRef.current < dur - 2
      ) {
        audioRef.current.currentTime = pendingResumeTimeRef.current;
        setCurrentTime(pendingResumeTimeRef.current);
      }
      pendingResumeTimeRef.current = 0;
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const time = parseFloat(e.target.value);
    setCurrentTime(time);
    if (audioRef.current) {
      audioRef.current.currentTime = time;
      if (story) {
        progressManager.updateAudioProgress(
          language,
          story.id,
          time,
          audioRef.current.duration || duration,
          0
        );
      }
    }
  };

  const handleSpeedChange = (speed: number) => {
    setPlaybackSpeed(speed);
    if (audioRef.current) {
      audioRef.current.playbackRate = speed;
    }
  };

  const SPEED_OPTIONS = [0.75, 1.0, 1.25, 1.5];

  const cycleSpeed = () => {
    const idx = SPEED_OPTIONS.indexOf(playbackSpeed);
    const next = SPEED_OPTIONS[(idx + 1) % SPEED_OPTIONS.length];
    handleSpeedChange(next);
  };

  const toggleMute = () => {
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    if (audioRef.current) {
      audioRef.current.muted = nextMuted;
    }
  };

  const triggerFeedback = (msg: string) => {
    setStatusFeedback(msg);
    if (feedbackTimerRef.current) {
      window.clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = window.setTimeout(() => {
      setStatusFeedback(null);
    }, 2400);
  };

  const formatTime = (seconds: number) => {
    if (isNaN(seconds)) return "0:00";
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs < 10 ? "0" : ""}${secs}`;
  };

  // Tooltip interaction for vocabulary in the text with airtight on-screen clamping
  const handleWordInteraction = (
    e: React.MouseEvent<HTMLElement> | React.TouchEvent<HTMLElement>,
    vocabList: VocabularyItem[]
  ) => {
    const target = e.target as HTMLElement;
    const ruby = target.closest("ruby");
    if (!ruby) {
      setTooltip((prev) => ({ ...prev, visible: false }));
      return;
    }

    e.stopPropagation();

    const py = ruby.getAttribute("data-py") || "";
    const defn = ruby.getAttribute("data-defn") || "";
    const hsk = ruby.getAttribute("data-hsk") || "";
    const wordText =
      ruby.querySelector(".si")?.textContent ||
      ruby.textContent?.replace(ruby.querySelector("rt")?.textContent || "", "").trim() ||
      "";

    let pinyin = py;
    let reading = wordText;
    let translation = defn;
    let level = hsk;
    if (isRussian && level && !level.startsWith("ТРКИ")) {
      level = `ТРКИ ${level}`;
    }

    if (!pinyin && !translation) {
      // Search in vocab list fallback
      const found = vocabList.find(
        (v) =>
          (wordText && (v.word.includes(wordText) || wordText.includes(v.word))) ||
          (v.pinyin && wordText.includes(v.pinyin))
      );
      if (found) {
        pinyin = found.pinyin || found.reading || "";
        reading = found.word;
        translation = found.translation;
        level = isRussian
          ? (found.torfl ? `ТРКИ ${found.torfl}` : found.hsk ? `ТРКИ ${found.hsk}` : "")
          : found.hsk || (found.jlpt ? `JLPT ${found.jlpt}` : "");
      }
    }

    if (!pinyin && !translation && !reading) {
      return;
    }

    if (isJapanese && japaneseReadingMode === "romaji") {
      pinyin = kanaToRomaji(py || wordText, defn, wordText);
    }

    // Toggle off if tapping the already open word on mobile
    if (tooltip.visible && tooltip.targetWord === wordText && e.type === "click") {
      setTooltip((prev) => ({ ...prev, visible: false, targetWord: undefined }));
      return;
    }

    // Automatically log vocabulary lookup only on explicit click/tap (never on passive mouseover)
    if (story && e.type === "click") {
      const targetWordKey = (reading || wordText).trim();
      if (targetWordKey) {
        progressManager.recordVocabLookup(
          language,
          {
            word: targetWordKey,
            pinyin,
            reading: targetWordKey,
            translation,
            level,
          },
          story.id,
          story.title
        );
      }
    }

    const rect = ruby.getBoundingClientRect();
    const rtEl = ruby.querySelector("rt");
    const rtRect =
      rtEl && getComputedStyle(rtEl).display !== "none" && rtEl.textContent?.trim()
        ? rtEl.getBoundingClientRect()
        : null;
    const topBoundary = rtRect ? Math.min(rect.top, rtRect.top) : rect.top;
    const bodyTop = readerBodyRef.current
      ? readerBodyRef.current.getBoundingClientRect().top
      : 200;
    const vw = typeof window !== "undefined" ? window.innerWidth : 375;
    const vh = typeof window !== "undefined" ? window.innerHeight : 667;
    const padding = 12; // 12px safe boundary from viewport edges
    const tooltipWidth = Math.min(vw - padding * 2, 280);

    const targetX = rect.left + rect.width / 2;
    const idealLeft = targetX - tooltipWidth / 2;
    // Guaranteed on-screen clamping: left is strictly bounded between padding and vw - tooltipWidth - padding
    const clampedLeft = Math.max(padding, Math.min(vw - tooltipWidth - padding, idealLeft));
    // Arrow points directly at the center of the character, clamped to card body
    const arrowX = Math.max(16, Math.min(tooltipWidth - 16, targetX - clampedLeft));

    // Vertical collision detection: flip below word if placing above would cross sticky header/audio bars
    const estimatedHeight = 152;
    let placement: "top" | "bottom" = "top";
    let y = topBoundary - 10;

    if (topBoundary - estimatedHeight - 12 < bodyTop) {
      placement = "bottom";
      y = Math.min(vh - estimatedHeight - padding, rect.bottom + 10);
    }

    setTooltip({
      x: clampedLeft,
      y,
      arrowX,
      placement,
      width: tooltipWidth,
      pinyin,
      reading,
      translation,
      level,
      visible: true,
      targetWord: wordText,
    });
  };

  const closeTooltip = () => {
    if (tooltip.visible) {
      setTooltip((prev) => ({ ...prev, visible: false, targetWord: undefined }));
    }
  };

  if (!story) return null;

  const rawAudioPath = isMandarin
    ? story.audio?.mandarin
    : isJapanese
    ? story.audio?.japanese
    : story.audio?.russian || `/audio/russian/${story.id}_${story.slug}.mp3`;

  const rawAudioBase = process.env.NEXT_PUBLIC_AUDIO_BASE_URL?.replace(/\/$/, "") || "";
  const audioBaseUrl = rawAudioBase.includes("r2.dev") ? "" : rawAudioBase;
  const audioSrc = rawAudioPath ? `${audioBaseUrl}${rawAudioPath}` : "";

  // Font size class mapping
  const fontSizeClass =
    fontSize === "normal"
      ? `text-base sm:text-lg ${showReading ? "leading-[2.6]" : "leading-relaxed"}`
      : fontSize === "large"
      ? `text-lg sm:text-2xl ${showReading ? "leading-[2.6]" : "leading-relaxed"}`
      : `text-xl sm:text-3xl ${showReading ? "leading-[2.65]" : "leading-relaxed"}`;

  const primaryTitle = isMandarin
    ? story.title
    : isJapanese
    ? story.japanese?.title || story.title
    : story.russian?.title || story.title;
  const subtitleText =
    primaryTitle !== story.title ? `${story.title} · ${story.level}` : story.level;
  const vocabCount =
    detail?.vocabulary?.length ||
    (isRussian
      ? story.russian?.vocab_count || 0
      : isJapanese
      ? story.japanese?.vocab_count || 0
      : story.mandarin?.vocab_count || 0);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="story-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-xs transition-opacity modal-scroll-contain"
      onClick={onClose}
    >
      <div
        ref={dialogContainerRef}
        tabIndex={-1}
        className="bg-[var(--md-sys-color-surface-container-lowest)] border-0 sm:border border-[var(--md-sys-color-outline-variant)] rounded-none sm:rounded-2xl w-full max-w-4xl h-full sm:h-auto sm:max-h-[92vh] flex flex-col shadow-2xl overflow-hidden transition-all duration-200 relative outline-none"
        onClick={(e) => {
          e.stopPropagation();
          closeTooltip();
          setIsDisplayMenuOpen(false);
        }}
      >
        {/* Modal Top App Bar */}
        <div className="px-3 py-1.5 sm:px-5 sm:py-2.5 bg-[var(--md-sys-color-surface-container-low)] border-b border-[var(--md-sys-color-outline-variant)]/60 flex items-center justify-between gap-2 sm:gap-3 shrink-0">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] shrink-0 whitespace-nowrap">
              {isMandarin
                ? story.hsk
                : isJapanese
                ? `JLPT ${story.jlpt}`
                : detail?.torfl_level
                ? `ТРКИ ${detail.torfl_level}`
                : story.torfl
                ? `ТРКИ ${story.torfl}`
                : story.level || "A1"}
            </span>
            <div className="min-w-0">
              <h2
                id="story-modal-title"
                className="font-montserrat font-bold text-sm sm:text-lg text-[var(--md-sys-color-on-surface)] truncate"
              >
                {primaryTitle}
              </h2>
              <p className="text-[11px] sm:text-xs text-[var(--md-sys-color-on-surface-variant)] truncate">
                {subtitleText}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                const nextCompleted = !isStoryCompleted;
                progressManager.toggleStoryCompleted(language, story.id);
                triggerFeedback(
                  nextCompleted ? "Story marked completed" : "Moved back to in progress"
                );
              }}
              aria-pressed={isStoryCompleted}
              aria-label={isStoryCompleted ? "Completed — click to mark in progress" : "Mark story complete"}
              className={`px-3 sm:px-3.5 py-2 rounded-full text-xs font-semibold transition-all cursor-pointer min-h-[44px] flex items-center gap-1.5 border-none whitespace-nowrap ${
                isStoryCompleted
                  ? "bg-[var(--md-sys-color-secondary)] text-[var(--md-sys-color-on-secondary)] shadow-xs"
                  : "bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)] hover:bg-[var(--md-sys-color-secondary)] hover:text-[var(--md-sys-color-on-secondary)]"
              }`}
              title={isStoryCompleted ? "Story completed (click to mark in progress)" : "Mark this story as completed"}
            >
              <Check className="w-4 h-4 shrink-0" />
              <span className="sm:hidden">{isStoryCompleted ? "Done" : "Complete"}</span>
              <span className="hidden sm:inline">
                {isStoryCompleted ? "Completed" : "Mark Complete"}
              </span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-2 text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)] hover:bg-[var(--md-sys-color-surface-container-high)] rounded-full transition-colors cursor-pointer min-w-[44px] min-h-[44px] flex items-center justify-center shrink-0 border-none"
              aria-label="Close reader"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Polite live status banner for completion milestone */}
        <div className="sr-only" role="status" aria-live="polite">
          {statusFeedback || ""}
        </div>
        {statusFeedback && (
          <div className="pointer-events-none fixed bottom-6 left-1/2 -translate-x-1/2 z-[60] px-4 py-2 rounded-full bg-[var(--md-sys-color-secondary)] text-[var(--md-sys-color-on-secondary)] text-xs font-semibold shadow-lg flex items-center gap-1.5 animate-in fade-in slide-in-from-bottom-2 duration-150">
            <Check className="w-3.5 h-3.5" />
            <span>{statusFeedback}</span>
          </div>
        )}

        {/* Embedded Neural Audio Player Bar */}
        <div className="px-3 py-1.5 sm:px-5 sm:py-2 bg-[var(--md-sys-color-surface-container)] border-b border-[var(--md-sys-color-outline-variant)]/40 shrink-0">
          <audio
            ref={audioRef}
            src={audioSrc}
            preload="auto"
            onPlay={() => {
              setIsPlaying(true);
              lastPlaybackTickRef.current = performance.now();
            }}
            onPause={() => {
              setIsPlaying(false);
              lastPlaybackTickRef.current = null;
              if (audioRef.current) {
                progressManager.updateAudioProgress(
                  language,
                  story.id,
                  audioRef.current.currentTime,
                  audioRef.current.duration || duration,
                  0
                );
              }
            }}
            onWaiting={() => setIsAudioBuffering(true)}
            onPlaying={() => {
              setIsAudioBuffering(false);
              lastPlaybackTickRef.current = performance.now();
            }}
            onTimeUpdate={handleTimeUpdate}
            onLoadedMetadata={handleLoadedMetadata}
            onCanPlay={() => {
              setIsAudioBuffering(false);
              if (audioRef.current && audioRef.current.duration) {
                setDuration(audioRef.current.duration);
              }
            }}
            onEnded={() => {
              setIsPlaying(false);
              setIsAudioBuffering(false);
              lastPlaybackTickRef.current = null;
              const finalDur = audioRef.current?.duration || duration || 100;
              progressManager.updateAudioProgress(language, story.id, finalDur, finalDur, 0);
            }}
            onError={() => {
              setIsAudioBuffering(false);
              if (rawAudioPath && audioRef.current && audioRef.current.src !== window.location.origin + rawAudioPath) {
                console.warn("Audio load error on primary src, falling back to local:", rawAudioPath);
                audioRef.current.src = rawAudioPath;
                audioRef.current.load();
              }
            }}
          />

          <div className="flex items-center justify-between gap-2 sm:gap-3">
            <div className="flex items-center gap-2 sm:gap-3 flex-1 min-w-0">
              <button
                type="button"
                onClick={togglePlay}
                className="w-11 h-11 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] flex items-center justify-center hover:opacity-90 shadow-xs cursor-pointer transition-transform active:scale-95 shrink-0 border-none"
                aria-label={isAudioBuffering ? "Buffering audio" : isPlaying ? "Pause audio" : "Play audio"}
              >
                {isAudioBuffering ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : isPlaying ? (
                  <Pause className="w-4 h-4" />
                ) : (
                  <Play className="w-4 h-4 ml-0.5" />
                )}
              </button>

              {/* Progress Slider with 44px touch wrapper */}
              <div className="flex-1 min-w-[60px] h-11 flex items-center">
                <input
                  type="range"
                  aria-label="Audio playback progress"
                  min="0"
                  max={duration || 100}
                  step="0.1"
                  value={currentTime}
                  onChange={handleSeek}
                  className="w-full h-1.5 bg-[var(--md-sys-color-outline-variant)] rounded-lg appearance-none cursor-pointer"
                />
              </div>

              <div className="text-xs font-mono text-[var(--md-sys-color-on-surface-variant)] shrink-0 tabular-nums">
                <span>{formatTime(currentTime)}</span>
                <span> / </span>
                <span>{formatTime(duration)}</span>
              </div>
            </div>

            {/* Mute, Playback Mode & Speed Controls */}
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <button
                type="button"
                onClick={toggleMute}
                aria-pressed={isMuted}
                aria-label={isMuted ? "Unmute audio" : "Mute audio"}
                className={`w-11 h-11 rounded-full flex items-center justify-center transition-colors cursor-pointer border-none shrink-0 ${
                  isMuted
                    ? "bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]"
                    : "bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)] hover:bg-[var(--md-sys-color-surface-container-highest)]"
                }`}
                title={isMuted ? "Unmute audio" : "Mute audio"}
              >
                {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>

              {/* Mobile Speed Cycler (< md) */}
              <button
                type="button"
                onClick={cycleSpeed}
                aria-label={`Playback speed ${playbackSpeed}x, tap to cycle`}
                className="md:hidden min-w-[44px] min-h-[44px] px-2.5 rounded-full bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)] text-xs font-bold flex items-center justify-center cursor-pointer border-none whitespace-nowrap"
                title="Tap to change playback speed"
              >
                {playbackSpeed}×
              </button>

              {/* Desktop Playback Mode & Speed Tracks (md+) */}
              {hasChunks && (
                <div className="hidden md:flex items-center gap-1 bg-[var(--md-sys-color-surface-container-high)] p-1 rounded-full">
                  <button
                    type="button"
                    onClick={() => setPlaybackMode("continuous")}
                    aria-pressed={playbackMode === "continuous"}
                    className={`px-3 min-h-[36px] rounded-full text-xs font-semibold transition-all cursor-pointer border-none whitespace-nowrap ${
                      playbackMode === "continuous"
                        ? "bg-[var(--md-sys-color-surface-container-lowest)] text-[var(--md-sys-color-on-surface)] shadow-xs"
                        : "text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)]"
                    }`}
                    title="Continuous playback across entire story"
                  >
                    Continuous
                  </button>
                  <button
                    type="button"
                    onClick={() => setPlaybackMode("chunk")}
                    aria-pressed={playbackMode === "chunk"}
                    className={`px-3 min-h-[36px] rounded-full text-xs font-semibold transition-all cursor-pointer border-none whitespace-nowrap ${
                      playbackMode === "chunk"
                        ? "bg-[var(--md-sys-color-surface-container-lowest)] text-[var(--md-sys-color-on-surface)] shadow-xs"
                        : "text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)]"
                    }`}
                    title="Pause after each sentence for shadowing rehearsal"
                  >
                    Sentence Focus
                  </button>
                </div>
              )}

              <div className="hidden md:flex items-center gap-1 bg-[var(--md-sys-color-surface-container-high)] p-1 rounded-full">
                {SPEED_OPTIONS.map((speed) => (
                  <button
                    key={speed}
                    type="button"
                    onClick={() => handleSpeedChange(speed)}
                    aria-pressed={playbackSpeed === speed}
                    className={`px-2.5 min-h-[36px] rounded-full text-xs font-semibold transition-all cursor-pointer border-none whitespace-nowrap ${
                      playbackSpeed === speed
                        ? "bg-[var(--md-sys-color-surface-container-lowest)] text-[var(--md-sys-color-on-surface)] shadow-xs"
                        : "text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)]"
                    }`}
                  >
                    {speed}×
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Reader Action Ribbon & Display Popover Anchor */}
        <div className="relative z-20 px-3 py-1.5 sm:px-5 sm:py-2 bg-[var(--md-sys-color-surface-container-low)] border-b border-[var(--md-sys-color-outline-variant)]/40 shrink-0">
          <div className="flex items-center justify-between gap-2 text-xs">
            {/* Shared Segmented Primary View Tabs (Mobile & Desktop) */}
            <div className="flex items-center gap-1 bg-[var(--md-sys-color-surface-container-high)] p-1 rounded-full shrink-0">
              <button
                type="button"
                onClick={() => setActiveTab("story")}
                aria-pressed={activeTab === "story"}
                className={`px-3.5 min-h-[44px] sm:min-h-[38px] rounded-full font-semibold transition-all cursor-pointer border-none whitespace-nowrap ${
                  activeTab === "story"
                    ? "bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] shadow-xs"
                    : "text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)]"
                }`}
              >
                <span className="sm:hidden">Story</span>
                <span className="hidden sm:inline">Story Reading</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab("vocabulary");
                  setIsDisplayMenuOpen(false);
                }}
                aria-pressed={activeTab === "vocabulary"}
                className={`px-3.5 min-h-[44px] sm:min-h-[38px] rounded-full font-semibold transition-all cursor-pointer border-none whitespace-nowrap ${
                  activeTab === "vocabulary"
                    ? "bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] shadow-xs"
                    : "text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)]"
                }`}
              >
                <span className="sm:hidden">Vocab ({vocabCount})</span>
                <span className="hidden sm:inline">Vocabulary ({vocabCount})</span>
              </button>
            </div>

            {/* Right Controls: Desktop Inline Flow/Cards + Display Popover Trigger */}
            {activeTab === "story" && (
              <div className="flex items-center gap-2 shrink-0">
                {hasChunks && (
                  <div className="hidden sm:flex items-center rounded-full bg-[var(--md-sys-color-surface-container-high)] p-1 border-none">
                    <button
                      type="button"
                      onClick={() => setLayoutMode("flow")}
                      aria-pressed={layoutMode === "flow"}
                      className={`px-3 min-h-[36px] rounded-full text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer border-none whitespace-nowrap ${
                        layoutMode === "flow"
                          ? "bg-[var(--md-sys-color-surface-container-lowest)] text-[var(--md-sys-color-on-surface)] shadow-xs"
                          : "text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)]"
                      }`}
                      title="Paragraph Flow View"
                    >
                      <AlignLeft className="w-3.5 h-3.5" />
                      <span>Flow</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setLayoutMode("cards")}
                      aria-pressed={layoutMode === "cards"}
                      className={`px-3 min-h-[36px] rounded-full text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer border-none whitespace-nowrap ${
                        layoutMode === "cards"
                          ? "bg-[var(--md-sys-color-surface-container-lowest)] text-[var(--md-sys-color-on-surface)] shadow-xs"
                          : "text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)]"
                      }`}
                      title="Sentence Rehearsal Cards"
                    >
                      <Layers className="w-3.5 h-3.5" />
                      <span>Cards</span>
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setIsDisplayMenuOpen((prev) => !prev);
                  }}
                  aria-expanded={isDisplayMenuOpen}
                  aria-controls="story-display-popover"
                  className={`px-3.5 min-h-[44px] sm:min-h-[38px] rounded-full font-semibold flex items-center gap-1.5 transition-all cursor-pointer border-none whitespace-nowrap ${
                    isDisplayMenuOpen
                      ? "bg-[var(--md-sys-color-secondary)] text-[var(--md-sys-color-on-secondary)] shadow-xs"
                      : "bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)] hover:bg-[var(--md-sys-color-surface-container-highest)]"
                  }`}
                >
                  <SlidersHorizontal className="w-4 h-4" />
                  <span>Display</span>
                </button>
              </div>
            )}
          </div>

          {/* Display Settings Popover (on-demand disclosure — zero horizontal overflow) */}
          {activeTab === "story" && isDisplayMenuOpen && (
            <div
              id="story-display-popover"
              onClick={(e) => e.stopPropagation()}
              className="absolute left-3 right-3 sm:left-auto sm:right-5 top-full mt-2 sm:w-80 rounded-2xl bg-[var(--md-sys-color-surface-container-lowest)] shadow-2xl p-4 space-y-4 z-30 max-h-[65vh] overflow-y-auto ring-1 ring-[var(--md-sys-color-outline-variant)]/50"
            >
              {/* Reading View & Audio Playback Mode */}
              {hasChunks && (
                <div className="space-y-3">
                  <div className="space-y-1.5 sm:hidden">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--md-sys-color-on-surface-variant)]">
                      Reading View
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 bg-[var(--md-sys-color-surface-container-high)] p-1 rounded-full">
                      <button
                        type="button"
                        onClick={() => setLayoutMode("flow")}
                        aria-pressed={layoutMode === "flow"}
                        className={`min-h-[44px] rounded-full text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer border-none ${
                          layoutMode === "flow"
                            ? "bg-[var(--md-sys-color-surface-container-lowest)] text-[var(--md-sys-color-on-surface)] shadow-xs"
                            : "text-[var(--md-sys-color-on-surface-variant)]"
                        }`}
                      >
                        <AlignLeft className="w-3.5 h-3.5" />
                        <span>Flow</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setLayoutMode("cards")}
                        aria-pressed={layoutMode === "cards"}
                        className={`min-h-[44px] rounded-full text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer border-none ${
                          layoutMode === "cards"
                            ? "bg-[var(--md-sys-color-surface-container-lowest)] text-[var(--md-sys-color-on-surface)] shadow-xs"
                            : "text-[var(--md-sys-color-on-surface-variant)]"
                        }`}
                      >
                        <Layers className="w-3.5 h-3.5" />
                        <span>Cards</span>
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5 md:hidden">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--md-sys-color-on-surface-variant)]">
                      Audio Playback
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 bg-[var(--md-sys-color-surface-container-high)] p-1 rounded-full">
                      <button
                        type="button"
                        onClick={() => setPlaybackMode("continuous")}
                        aria-pressed={playbackMode === "continuous"}
                        className={`min-h-[44px] rounded-full text-xs font-semibold transition-all cursor-pointer border-none ${
                          playbackMode === "continuous"
                            ? "bg-[var(--md-sys-color-surface-container-lowest)] text-[var(--md-sys-color-on-surface)] shadow-xs"
                            : "text-[var(--md-sys-color-on-surface-variant)]"
                        }`}
                      >
                        Continuous
                      </button>
                      <button
                        type="button"
                        onClick={() => setPlaybackMode("chunk")}
                        aria-pressed={playbackMode === "chunk"}
                        className={`min-h-[44px] rounded-full text-xs font-semibold transition-all cursor-pointer border-none ${
                          playbackMode === "chunk"
                            ? "bg-[var(--md-sys-color-surface-container-lowest)] text-[var(--md-sys-color-on-surface)] shadow-xs"
                            : "text-[var(--md-sys-color-on-surface-variant)]"
                        }`}
                      >
                        By Sentence
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Script / Alphabet Mode Selector */}
              {(isMandarin || isJapanese) && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--md-sys-color-on-surface-variant)]">
                    {isMandarin ? "Character Script" : "Reading Alphabet"}
                  </div>
                  {isMandarin ? (
                    <div className="grid grid-cols-2 gap-1.5 bg-[var(--md-sys-color-surface-container-high)] p-1 rounded-full">
                      <button
                        type="button"
                        onClick={() => setIsTraditional(false)}
                        aria-pressed={!isTraditional}
                        className={`min-h-[44px] rounded-full text-xs font-semibold transition-all cursor-pointer border-none ${
                          !isTraditional
                            ? "bg-[var(--md-sys-color-surface-container-lowest)] text-[var(--md-sys-color-on-surface)] shadow-xs"
                            : "text-[var(--md-sys-color-on-surface-variant)]"
                        }`}
                      >
                        Simplified
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsTraditional(true)}
                        aria-pressed={isTraditional}
                        className={`min-h-[44px] rounded-full text-xs font-semibold transition-all cursor-pointer border-none ${
                          isTraditional
                            ? "bg-[var(--md-sys-color-surface-container-lowest)] text-[var(--md-sys-color-on-surface)] shadow-xs"
                            : "text-[var(--md-sys-color-on-surface-variant)]"
                        }`}
                      >
                        Traditional
                      </button>
                    </div>
                  ) : (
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
                  )}
                </div>
              )}

              {/* Boolean Annotations & Translation Toggles (Deep Jade On-state) */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--md-sys-color-on-surface-variant)]">
                  Annotations &amp; Translation
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setShowReading(!showReading)}
                    aria-pressed={showReading}
                    className={`px-3.5 min-h-[44px] rounded-full text-xs font-semibold transition-all cursor-pointer border-none ${
                      showReading
                        ? "bg-[var(--md-sys-color-secondary)] text-[var(--md-sys-color-on-secondary)] shadow-xs"
                        : "bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)]"
                    }`}
                  >
                    {isMandarin
                      ? showReading
                        ? "Pinyin: On"
                        : "Pinyin: Off"
                      : isJapanese
                      ? showReading
                        ? "Readings: On"
                        : "Readings: Off"
                      : showReading
                      ? "Translit: On"
                      : "Translit: Off"}
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsSpaceOn(!isSpaceOn)}
                    aria-pressed={isSpaceOn}
                    className={`px-3.5 min-h-[44px] rounded-full text-xs font-semibold transition-all cursor-pointer border-none ${
                      isSpaceOn
                        ? "bg-[var(--md-sys-color-secondary)] text-[var(--md-sys-color-on-secondary)] shadow-xs"
                        : "bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)]"
                    }`}
                  >
                    {isSpaceOn ? "Spaces: On" : "Spaces: Off"}
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowTranslation(!showTranslation)}
                    aria-pressed={showTranslation}
                    className={`px-3.5 min-h-[44px] rounded-full text-xs font-semibold transition-all cursor-pointer border-none ${
                      showTranslation
                        ? "bg-[var(--md-sys-color-secondary)] text-[var(--md-sys-color-on-secondary)] shadow-xs"
                        : "bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)]"
                    }`}
                  >
                    {showTranslation ? "Translation: On" : "Translation: Off"}
                  </button>
                </div>
              </div>

              {/* Font Size Selector */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--md-sys-color-on-surface-variant)]">
                  Text Size
                </div>
                <div className="grid grid-cols-3 gap-1.5 bg-[var(--md-sys-color-surface-container-high)] p-1 rounded-full">
                  {(
                    [
                      { key: "normal", label: "A", title: "Normal font size" },
                      { key: "large", label: "A+", title: "Large font size" },
                      { key: "xlarge", label: "A++", title: "Extra large font size" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setFontSize(opt.key)}
                      aria-pressed={fontSize === opt.key}
                      title={opt.title}
                      className={`min-h-[44px] rounded-full text-xs font-semibold transition-all cursor-pointer border-none ${
                        fontSize === opt.key
                          ? "bg-[var(--md-sys-color-surface-container-lowest)] text-[var(--md-sys-color-on-surface)] shadow-xs"
                          : "text-[var(--md-sys-color-on-surface-variant)]"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Scrollable Reader Body */}
        <div
          ref={readerBodyRef}
          className="flex-1 overflow-y-auto overflow-x-hidden px-4 py-5 sm:p-8 safe-bottom modal-scroll-contain"
          onScroll={() => closeTooltip()}
        >
          {loading ? (
            <div className="py-20 flex flex-col items-center justify-center gap-3 text-[var(--md-sys-color-on-surface-variant)]">
              <div className="w-8 h-8 border-2 border-[var(--md-sys-color-primary)] border-t-transparent rounded-full animate-spin" />
              <p className="text-sm">Loading authentic reading text &amp; vocabulary...</p>
            </div>
          ) : activeTab === "story" ? (
            <div
              className={`max-w-2xl mx-auto story-ruby-interactive ${isRussian ? 'font-montserrat' : 'font-cjk'} ${fontSizeClass} text-[var(--md-sys-color-on-surface)] space-y-8 select-text ${
                !showReading ? "hide-readings pinyin-off" : ""
              } ${!isSpaceOn ? "space-off" : ""} ${isTraditional ? "traditional" : ""}`}
              onClick={(e) => handleWordInteraction(e, detail?.vocabulary || [])}
              onMouseOver={(e) => {
                if (typeof window !== "undefined" && window.matchMedia("(hover: hover)").matches) {
                  handleWordInteraction(e, detail?.vocabulary || []);
                }
              }}
              onMouseOut={(e) => {
                if (typeof window !== "undefined" && window.matchMedia("(hover: hover)").matches) {
                  if ((e.target as HTMLElement).closest("ruby")) {
                    closeTooltip();
                  }
                }
              }}
            >
              {hasChunks && layoutMode === "cards" ? (
                /* Sentence Rehearsal Card View */
                <div className="space-y-3.5">
                  {renderedChunks.map((chunk, idx) => {
                    const isActive = activeChunkIndex === idx;
                    return (
                      <div
                        key={chunk.id}
                        ref={(el) => {
                          cardRefs.current[idx] = el;
                        }}
                        onClick={(e) => {
                          if ((e.target as HTMLElement).closest("ruby")) return;
                          playChunk(idx, playbackMode === "chunk");
                        }}
                        className={`p-3.5 sm:p-4 rounded-2xl transition-all cursor-pointer relative border-none ${
                          isActive
                            ? "bg-[var(--md-sys-color-surface-container-high)] shadow-md ring-2 ring-[var(--md-sys-color-primary)]"
                            : "bg-[var(--md-sys-color-surface-container-low)] hover:bg-[var(--md-sys-color-surface-container)] shadow-2xs"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex-1 min-w-0 space-y-1.5">
                            <div
                              className={`text-base sm:text-xl font-medium tracking-wide text-[var(--md-sys-color-on-surface)] ${
                                showReading ? "leading-[2.55] pt-1" : "leading-relaxed"
                              }`}
                              dangerouslySetInnerHTML={{ __html: chunk.ruby }}
                            />
                            {showReading && (chunk.reading || chunk.transliteration || chunk.romaji) && (
                              <div className="text-xs sm:text-sm font-mono text-[var(--md-sys-color-primary)] leading-normal pt-0.5">
                                {isJapanese && japaneseReadingMode === "romaji"
                                  ? chunk.romaji || kanaToRomaji(chunk.reading || chunk.text)
                                  : isJapanese
                                  ? chunk.reading
                                  : chunk.transliteration}
                              </div>
                            )}
                            {showTranslation && chunk.text_en && (
                              <p className="text-xs sm:text-sm text-[var(--md-sys-color-on-surface-variant)] font-roboto leading-relaxed pt-0.5">
                                {chunk.text_en}
                              </p>
                            )}
                          </div>

                          <div className="flex flex-col items-end gap-1.5 shrink-0">
                            <span className="font-mono text-[11px] text-[var(--md-sys-color-on-surface-variant)] px-2 py-0.5 rounded-full bg-[var(--md-sys-color-surface-container-highest)]">
                              {formatTime(chunk.start)}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                playChunk(idx, true);
                              }}
                              className={`w-11 h-11 rounded-full flex items-center justify-center transition-transform active:scale-95 border-none cursor-pointer ${
                                isActive && isPlaying
                                  ? "bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)]"
                                  : "bg-[var(--md-sys-color-surface-container-highest)] text-[var(--md-sys-color-primary)] hover:bg-[var(--md-sys-color-primary-container)]"
                              }`}
                              title="Play sentence audio"
                              aria-label={`Play sentence ${idx + 1}`}
                            >
                              {isActive && isPlaying ? (
                                <Pause className="w-4 h-4" />
                              ) : (
                                <Play className="w-4 h-4 ml-0.5" />
                              )}
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : hasChunks && layoutMode === "flow" ? (
                /* Interactive Paragraph Flow View */
                groupedParagraphChunks.map((paraChunks, pIdx) => (
                  <div key={pIdx} className="space-y-3">
                    <div className="text-[var(--md-sys-color-on-surface)] font-medium tracking-wide">
                      {paraChunks.map((chunk) => {
                        const isActive = activeChunkIndex === chunk.chunk_index;
                        return (
                          <span
                            key={chunk.id}
                            onClick={(e) => {
                              if ((e.target as HTMLElement).closest("ruby")) return;
                              playChunk(chunk.chunk_index, playbackMode === "chunk");
                            }}
                            className={`group/chunk inline rounded-lg transition-all duration-150 px-1.5 py-0.5 cursor-pointer relative ${
                              isActive
                                ? "bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] font-semibold shadow-2xs"
                                : "hover:bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)]"
                            }`}
                            title="Click sentence to listen"
                          >
                            <span dangerouslySetInnerHTML={{ __html: chunk.ruby }} />
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                playChunk(chunk.chunk_index, true);
                              }}
                              className={`inline-flex items-center justify-center w-6 h-6 mx-1 rounded-full border-none align-middle cursor-pointer transition-opacity ${
                                isActive
                                  ? "bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] opacity-100 shadow-2xs"
                                  : "bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-primary)] opacity-75 sm:opacity-0 sm:group-hover/chunk:opacity-95"
                              }`}
                              title={isActive && isPlaying ? "Replay sentence" : "Play sentence"}
                              aria-label={`Play sentence ${chunk.chunk_index + 1}`}
                            >
                              {isActive && isPlaying ? (
                                <RotateCcw className="w-3 h-3" />
                              ) : (
                                <Play className="w-3 h-3 ml-0.5" />
                              )}
                            </button>
                          </span>
                        );
                      })}
                    </div>
                    {showTranslation && detail?.english_paragraphs?.[pIdx] && (
                      <div className="p-3 sm:p-3.5 bg-[var(--md-sys-color-surface-container)] rounded-xl border-none text-xs sm:text-sm text-[var(--md-sys-color-on-surface-variant)] font-roboto leading-relaxed">
                        {detail.english_paragraphs[pIdx]}
                      </div>
                    )}
                  </div>
                ))
              ) : (
                /* Fallback Full Paragraph View (Mandarin / non-chunked stories) */
                renderedParagraphs.map((para, idx) => (
                  <div key={idx} className="space-y-3">
                    <div
                      className="text-[var(--md-sys-color-on-surface)] font-medium tracking-wide cursor-pointer touch-manipulation"
                      dangerouslySetInnerHTML={{ __html: para }}
                    />
                    {showTranslation && detail?.english_paragraphs?.[idx] && (
                      <div className="p-3 sm:p-3.5 bg-[var(--md-sys-color-surface-container)] rounded-xl border-none text-xs sm:text-sm text-[var(--md-sys-color-on-surface-variant)] font-roboto leading-relaxed">
                        {detail.english_paragraphs[idx]}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          ) : (
            // Vocabulary View: Responsive Card List on Mobile, Table on Tablet/Desktop
            <div className="space-y-4">
              {/* Vocabulary Mastery Header Bar */}
              {(detail?.vocabulary || []).length > 0 && (
                <div className="p-3 sm:p-3.5 rounded-2xl bg-[var(--md-sys-color-surface-container-low)] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="text-xs text-[var(--md-sys-color-on-surface-variant)]">
                    <span className="font-semibold text-[var(--md-sys-color-on-surface)]">
                      Story Lexicon Mastery:
                    </span>{" "}
                    Save unfamiliar words to your learning bank or mark words you know as Mastered.
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      progressManager.markStoryVocabMastered(
                        language,
                        detail?.vocabulary || [],
                        story.id,
                        story.title
                      )
                    }
                    className="self-start sm:self-auto px-4 py-2 rounded-full text-xs font-semibold bg-[var(--md-sys-color-secondary)] text-[var(--md-sys-color-on-secondary)] hover:opacity-95 transition-opacity cursor-pointer flex items-center gap-1.5 min-h-[44px] shadow-2xs border-none shrink-0"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Mark All Mastered</span>
                  </button>
                </div>
              )}

              {/* Mobile View (< sm): Touch-Friendly Cards */}
              <div className="sm:hidden space-y-2.5">
                {(detail?.vocabulary || []).map((item, idx) => {
                  const wordKey = (item.word || (item as unknown as { word_simplified?: string }).word_simplified || "").trim();
                  const savedItem = wordKey ? progressStore.vocabulary[`${language}:${wordKey}`] : undefined;
                  const isMastered = savedItem?.status === "mastered";
                  const isLearning = savedItem?.status === "learning";
                  const itemLevel = isRussian
                    ? item.torfl
                      ? `ТРКИ ${item.torfl}`
                      : item.hsk
                      ? `ТРКИ ${item.hsk}`
                      : ""
                    : isJapanese
                    ? item.jlpt
                      ? `JLPT ${item.jlpt}`
                      : ""
                    : item.hsk || "";

                  return (
                    <div
                      key={idx}
                      className="p-3 rounded-2xl bg-[var(--md-sys-color-surface-container-low)] border border-[var(--md-sys-color-outline-variant)]/40 flex flex-col gap-2 shadow-2xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-baseline gap-2 flex-wrap">
                          <span className={`font-bold text-lg text-[var(--md-sys-color-on-surface)] ${isRussian ? 'font-montserrat' : 'font-cjk'}`}>
                            {wordKey || "—"}
                          </span>
                          {isMandarin && (item as unknown as { word_traditional?: string }).word_traditional && (item as unknown as { word_traditional?: string }).word_traditional !== item.word && (
                            <span className="font-cjk text-xs text-[var(--md-sys-color-on-surface-variant)]">
                              ({(item as unknown as { word_traditional?: string }).word_traditional})
                            </span>
                          )}
                          <span className="font-mono text-xs font-semibold text-[var(--md-sys-color-primary)]">
                            {isJapanese && japaneseReadingMode === "romaji"
                              ? kanaToRomaji(item.pinyin || item.reading || item.word, item.translation, item.word)
                              : item.pinyin || item.reading || "—"}
                          </span>
                        </div>
                        <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] shrink-0">
                          {itemLevel || "—"}
                        </span>
                      </div>
                      <p className="text-xs text-[var(--md-sys-color-on-surface-variant)] leading-relaxed">
                        {item.translation}
                      </p>
                      {wordKey && (
                        <div className="pt-1 flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              progressManager.setVocabMastery(
                                language,
                                {
                                  word: wordKey,
                                  pinyin: item.pinyin || item.reading,
                                  reading: item.reading || item.pinyin,
                                  translation: item.translation,
                                  level: itemLevel,
                                },
                                isLearning ? null : "learning",
                                story.id,
                                story.title
                              )
                            }
                            className={`px-3.5 min-h-[44px] rounded-full text-xs font-semibold transition-all cursor-pointer border-none ${
                              isLearning
                                ? "bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] shadow-2xs"
                                : "bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)]"
                            }`}
                          >
                            {isLearning ? "Learning" : "Save"}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              progressManager.setVocabMastery(
                                language,
                                {
                                  word: wordKey,
                                  pinyin: item.pinyin || item.reading,
                                  reading: item.reading || item.pinyin,
                                  translation: item.translation,
                                  level: itemLevel,
                                },
                                isMastered ? "learning" : "mastered",
                                story.id,
                                story.title
                              )
                            }
                            className={`px-3.5 min-h-[44px] rounded-full text-xs font-semibold transition-all cursor-pointer flex items-center gap-1 border-none ${
                              isMastered
                                ? "bg-[var(--md-sys-color-secondary)] text-[var(--md-sys-color-on-secondary)] shadow-2xs"
                                : "bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)]"
                            }`}
                          >
                            {isMastered && <Check className="w-3 h-3" />}
                            <span>Mastered</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Tablet & Desktop View (sm+): Semantic Table */}
              <div className="hidden sm:block overflow-x-auto no-scrollbar">
                <table className="w-full text-left text-sm border-collapse">
                  <thead>
                    <tr className="border-b border-[var(--md-sys-color-outline-variant)] text-xs uppercase tracking-wider text-[var(--md-sys-color-on-surface-variant)] bg-[var(--md-sys-color-surface-container-low)]">
                      <th className="py-3 px-4 font-semibold">{isMandarin ? "Simplified" : isJapanese ? "Word" : "Cyrillic Word"}</th>
                      {isMandarin && <th className="py-3 px-4 font-semibold">Traditional</th>}
                      <th className="py-3 px-4 font-semibold">{isMandarin ? "Pinyin" : isJapanese ? "Reading" : "Transliteration"}</th>
                      <th className="py-3 px-4 font-semibold">English Meaning</th>
                      <th className="py-3 px-4 font-semibold">Level</th>
                      <th className="py-3 px-4 font-semibold text-right">Mastery</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--md-sys-color-outline-variant)]/40 font-roboto">
                    {(detail?.vocabulary || []).map((item, idx) => {
                      const wordKey = (item.word || (item as unknown as { word_simplified?: string }).word_simplified || "").trim();
                      const savedItem = wordKey ? progressStore.vocabulary[`${language}:${wordKey}`] : undefined;
                      const isMastered = savedItem?.status === "mastered";
                      const isLearning = savedItem?.status === "learning";
                      const itemLevel = isRussian
                        ? item.torfl
                          ? `ТРКИ ${item.torfl}`
                          : item.hsk
                          ? `ТРКИ ${item.hsk}`
                          : ""
                        : isJapanese
                        ? item.jlpt
                          ? `JLPT ${item.jlpt}`
                          : ""
                        : item.hsk || "";

                      return (
                        <tr
                          key={idx}
                          className="hover:bg-[var(--md-sys-color-surface-container)] transition-colors"
                        >
                          <td className={`py-3 px-4 font-semibold text-base text-[var(--md-sys-color-on-surface)] ${isRussian ? 'font-montserrat' : 'font-cjk'}`}>
                            {wordKey || "—"}
                          </td>
                          {isMandarin && (
                            <td className="py-3 px-4 font-cjk font-semibold text-base text-[var(--md-sys-color-on-surface)]">
                              {(item as unknown as { word_traditional?: string }).word_traditional || item.word || "—"}
                            </td>
                          )}
                          <td className="py-3 px-4 font-mono text-xs text-[var(--md-sys-color-primary)] font-semibold">
                            {isJapanese && japaneseReadingMode === "romaji"
                              ? kanaToRomaji(item.pinyin || item.reading || item.word, item.translation, item.word)
                              : item.pinyin || item.reading || "—"}
                          </td>
                          <td className="py-3 px-4 text-xs sm:text-sm text-[var(--md-sys-color-on-surface-variant)]">
                            {item.translation}
                          </td>
                          <td className="py-3 px-4">
                            <span className="inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)]">
                              {itemLevel || "—"}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right">
                            {wordKey && (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    progressManager.setVocabMastery(
                                      language,
                                      {
                                        word: wordKey,
                                        pinyin: item.pinyin || item.reading,
                                        reading: item.reading || item.pinyin,
                                        translation: item.translation,
                                        level: itemLevel,
                                      },
                                      isLearning ? null : "learning",
                                      story.id,
                                      story.title
                                    )
                                  }
                                  className={`px-2.5 py-1 rounded-full text-[11px] font-semibold transition-all cursor-pointer border-none ${
                                    isLearning
                                      ? "bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] shadow-2xs"
                                      : "bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)] hover:bg-[var(--md-sys-color-surface-container-highest)]"
                                  }`}
                                >
                                  {isLearning ? "Learning" : "Save"}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    progressManager.setVocabMastery(
                                      language,
                                      {
                                        word: wordKey,
                                        pinyin: item.pinyin || item.reading,
                                        reading: item.reading || item.pinyin,
                                        translation: item.translation,
                                        level: itemLevel,
                                      },
                                      isMastered ? "learning" : "mastered",
                                      story.id,
                                      story.title
                                    )
                                  }
                                  className={`px-2.5 py-1 rounded-full text-[11px] font-semibold transition-all cursor-pointer inline-flex items-center gap-1 border-none ${
                                    isMastered
                                      ? "bg-[var(--md-sys-color-secondary)] text-[var(--md-sys-color-on-secondary)] shadow-2xs"
                                      : "bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)] hover:bg-[var(--md-sys-color-secondary)] hover:text-[var(--md-sys-color-on-secondary)]"
                                  }`}
                                >
                                  {isMastered && <Check className="w-3 h-3" />}
                                  <span>Mastered</span>
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Floating Vocabulary Tooltip with Guaranteed On-Screen Clamping & Indicator Arrow */}
        {tooltip.visible && (
          <div
            className={`fixed z-50 px-3.5 py-2.5 bg-[var(--md-sys-color-surface-container-highest)] border border-[var(--md-sys-color-outline-variant)] text-[var(--md-sys-color-on-surface)] rounded-2xl shadow-2xl text-xs pointer-events-auto transition-all animate-in fade-in zoom-in-95 duration-150 ${
              tooltip.placement === "top" ? "-translate-y-full" : ""
            }`}
            style={{
              left: `${tooltip.x}px`,
              top: `${tooltip.y}px`,
              width: `${tooltip.width}px`,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Directional Pointing Arrow */}
            <div
              className={`absolute w-3 h-3 bg-[var(--md-sys-color-surface-container-highest)] border-[var(--md-sys-color-outline-variant)] rotate-45 pointer-events-none ${
                tooltip.placement === "top"
                  ? "-bottom-1.5 border-r border-b"
                  : "-top-1.5 border-l border-t"
              }`}
              style={{ left: `${tooltip.arrowX - 6}px` }}
            />

            {/* Header: Pronunciation, Level Badge, and Close Button */}
            <div className="flex items-center justify-between gap-2 relative z-10">
              <span className="font-mono font-bold text-[var(--md-sys-color-primary)] text-sm tracking-tight truncate">
                {tooltip.pinyin}
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                {tooltip.level && (
                  <span className="inline-block px-2 py-0.5 rounded-full bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] font-semibold text-[10px]">
                    {isRussian && !tooltip.level.startsWith("ТРКИ")
                      ? `ТРКИ ${tooltip.level}`
                      : tooltip.level}
                  </span>
                )}
                <button
                  type="button"
                  onClick={closeTooltip}
                  className="w-8 h-8 -mr-1 rounded-full flex items-center justify-center text-[var(--md-sys-color-on-surface-variant)] hover:text-[var(--md-sys-color-on-surface)] hover:bg-[var(--md-sys-color-surface-container)] cursor-pointer border-none"
                  aria-label="Close word details"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Character / Word Reading */}
            {tooltip.reading && tooltip.reading !== tooltip.pinyin && (
              <div className={`font-semibold text-xs text-[var(--md-sys-color-on-surface)] mt-0.5 relative z-10 ${isRussian ? 'font-montserrat' : 'font-cjk'}`}>
                {tooltip.reading}
              </div>
            )}

            {/* English Definition */}
            <div className="mt-1 text-[var(--md-sys-color-on-surface-variant)] leading-snug font-roboto text-[11px] sm:text-xs relative z-10">
              {tooltip.translation}
            </div>

            {/* Interactive Vocabulary Mastery Bar inside Tooltip */}
            {(tooltip.reading || tooltip.targetWord) && (() => {
              const wKey = (tooltip.reading || tooltip.targetWord || "").trim();
              const savedVocab = wKey ? progressStore.vocabulary[`${language}:${wKey}`] : undefined;
              const isMastered = savedVocab?.status === "mastered";
              const isLearning = savedVocab?.status === "learning";
              return (
                <div className="mt-2 pt-2 border-t border-[var(--md-sys-color-outline-variant)]/40 flex items-center justify-between gap-1.5 relative z-10">
                  <span className="text-[10px] text-[var(--md-sys-color-on-surface-variant)] font-medium">
                    {isMastered ? "In Mastered Bank" : isLearning ? "Saved as Learning" : "Word Status:"}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        progressManager.setVocabMastery(
                          language,
                          {
                            word: wKey,
                            pinyin: tooltip.pinyin,
                            reading: wKey,
                            translation: tooltip.translation,
                            level: tooltip.level,
                          },
                          "learning",
                          story.id,
                          story.title
                        )
                      }
                      className={`px-3 min-h-[36px] rounded-full text-[11px] font-semibold transition-all cursor-pointer border-none ${
                        isLearning
                          ? "bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)]"
                          : "bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)]"
                      }`}
                    >
                      Learning
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        progressManager.setVocabMastery(
                          language,
                          {
                            word: wKey,
                            pinyin: tooltip.pinyin,
                            reading: wKey,
                            translation: tooltip.translation,
                            level: tooltip.level,
                          },
                          isMastered ? "learning" : "mastered",
                          story.id,
                          story.title
                        )
                      }
                      className={`px-3 min-h-[36px] rounded-full text-[11px] font-semibold transition-all cursor-pointer flex items-center gap-1 border-none ${
                        isMastered
                          ? "bg-[var(--md-sys-color-secondary)] text-[var(--md-sys-color-on-secondary)]"
                          : "bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)] hover:bg-[var(--md-sys-color-secondary)] hover:text-[var(--md-sys-color-on-secondary)]"
                      }`}
                    >
                      {isMastered && <Check className="w-2.5 h-2.5" />}
                      <span>Mastered</span>
                    </button>
                  </div>
                </div>
              );
            })()}
          </div>
        )}
      </div>
    </div>
  );
}
