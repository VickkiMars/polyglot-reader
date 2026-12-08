"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import allStoriesData from "@/data/all_stories.json";
import playsCatalogData from "@/data/plays/plays_catalog.json";
import {
  progressManager,
  useProgressStore,
  formatDurationHuman,
  getLocalDateKey,
} from "@/lib/progressManager";
import type {
  Language,
  StoryCatalogItem,
  PlayCatalogItem,
  SavedVocabItem,
} from "@/types";
import {
  Flame,
  BookOpen,
  Headphones,
  GraduationCap,
  Check,
  Search,
  Download,
  Upload,
  Theater,
  Clock,
  Trash2,
  Play,
  ArrowUpRight,
  BarChart3,
  Layers,
  Activity,
} from "lucide-react";

type WorkspaceTab = "analytics" | "vocabulary" | "timeline";
type GaugeFocus = "catalog" | "vocabulary" | "consistency";

export default function ProgressPage() {
  const router = useRouter();
  const stories = allStoriesData as StoryCatalogItem[];
  const playsCatalog = playsCatalogData as unknown as PlayCatalogItem[];
  const store = useProgressStore();

  const [currentLanguage, setCurrentLanguage] = useState<Language>("mandarin");

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const saved = localStorage.getItem("polyglot_preferred_lang") as Language | null;
      if (saved === "mandarin" || saved === "japanese" || saved === "russian") {
        setCurrentLanguage(saved);
      }
    } catch {}
  }, []);

  const [activeWorkspace, setActiveWorkspace] = useState<WorkspaceTab>("analytics");
  const [gaugeFocus, setGaugeFocus] = useState<GaugeFocus>("catalog");
  const [selectedTierFilter, setSelectedTierFilter] = useState<string>("all");
  const [selectedDayIndex, setSelectedDayIndex] = useState<number>(13);
  const [inspectedStory, setInspectedStory] = useState<StoryCatalogItem | null>(null);
  const [vocabFilter, setVocabFilter] = useState<"all" | "learning" | "mastered">("all");
  const [vocabSearch, setVocabSearch] = useState("");
  const [timelineFilter, setTimelineFilter] = useState<"all" | "in_progress" | "completed">("all");
  const [backupStatus, setBackupStatus] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleLanguageChange = (lang: Language) => {
    setCurrentLanguage(lang);
    setSelectedTierFilter("all");
    setInspectedStory(null);
    if (typeof window !== "undefined") {
      try {
        localStorage.setItem("polyglot_preferred_lang", lang);
      } catch {}
    }
  };

  const streak = useMemo(() => {
    return progressManager.getStreakMetrics(new Date(), store);
  }, [store]);

  const overview = useMemo(() => {
    return progressManager.getLanguageOverview(currentLanguage, stories, playsCatalog, store);
  }, [store, currentLanguage, stories, playsCatalog]);

  const activeDaysLast14 = useMemo(() => {
    return streak.recentDays.filter(
      (d) =>
        d.secondsListened > 0 ||
        d.storiesCompleted > 0 ||
        d.storiesOpened > 0 ||
        d.vocabInteracted > 0
    ).length;
  }, [streak.recentDays]);

  const consistencyPct = Math.round((activeDaysLast14 / 14) * 100);
  const vocabMasteryPct =
    overview.totalVocabCount > 0
      ? Math.round((overview.masteredVocabCount / overview.totalVocabCount) * 100)
      : 0;
  const catalogActivePct =
    overview.totalStories > 0
      ? Math.min(
          100,
          Math.round(((overview.completedCount + overview.inProgressCount) / overview.totalStories) * 100)
        )
      : 0;

  // Filtered stories for the interactive Waffle Matrix
  const waffleStories = useMemo(() => {
    if (selectedTierFilter === "all") return stories;
    const lower = selectedTierFilter.toLowerCase();
    return stories.filter((story) => {
      if (currentLanguage === "mandarin") {
        return (
          story.hsk_tags?.some((t) => t.toLowerCase().includes(lower)) ||
          story.hsk?.toLowerCase().replace(/\s+/g, "") === lower
        );
      }
      if (currentLanguage === "japanese") {
        return story.jlpt?.toLowerCase() === lower;
      }
      return (
        story.torfl?.toLowerCase() === lower ||
        story.hsk_tags?.some((t) => t.toLowerCase() === lower)
      );
    });
  }, [stories, selectedTierFilter, currentLanguage]);

  const featuredInspectedStory = inspectedStory || waffleStories[0] || stories[0];
  const featuredInspectedProgress = featuredInspectedStory
    ? store.stories[`${currentLanguage}:${featuredInspectedStory.id}`]
    : undefined;

  // Vocabulary Atlas filtered items
  const langVocabList = useMemo(() => {
    const items = Object.values(store.vocabulary).filter((v) => v.language === currentLanguage);
    return items
      .filter((v) => {
        if (vocabFilter !== "all" && v.status !== vocabFilter) return false;
        if (vocabSearch.trim()) {
          const q = vocabSearch.toLowerCase();
          return (
            v.word.toLowerCase().includes(q) ||
            (v.pinyin && v.pinyin.toLowerCase().includes(q)) ||
            (v.reading && v.reading.toLowerCase().includes(q)) ||
            v.translation.toLowerCase().includes(q)
          );
        }
        return true;
      })
      .sort((a, b) => b.lastReviewedAt.localeCompare(a.lastReviewedAt));
  }, [store.vocabulary, currentLanguage, vocabFilter, vocabSearch]);

  // Reading Timeline items
  const trackedStories = useMemo(() => {
    const storyMap = new Map<number, StoryCatalogItem>();
    for (const s of stories) storyMap.set(s.id, s);

    const records = Object.values(store.stories)
      .filter((r) => r.language === currentLanguage && r.status !== "unread")
      .filter((r) => (timelineFilter === "all" ? true : r.status === timelineFilter))
      .sort((a, b) => b.lastAccessedAt.localeCompare(a.lastAccessedAt));

    return records
      .map((rec) => {
        const story = storyMap.get(rec.storyId);
        return story ? { rec, story } : null;
      })
      .filter((x): x is { rec: NonNullable<typeof x>["rec"]; story: StoryCatalogItem } => x !== null);
  }, [store.stories, currentLanguage, stories, timelineFilter]);

  const isMandarin = currentLanguage === "mandarin";
  const isJapanese = currentLanguage === "japanese";
  const isRussian = currentLanguage === "russian";

  // Concentric Radial SVG Math
  const outerR = 102;
  const outerC = 2 * Math.PI * outerR;
  const midR = 78;
  const midC = 2 * Math.PI * midR;
  const innerR = 54;
  const innerC = 2 * Math.PI * innerR;

  const outerCompletedDash = (overview.overallPercentage / 100) * outerC;
  const outerActiveDash = (catalogActivePct / 100) * outerC;
  const midMasteredDash = (vocabMasteryPct / 100) * midC;
  const innerConsistencyDash = (consistencyPct / 100) * innerC;

  // Radar Chart Polygon Math (5 or 6 axes)
  const radarGeometry = useMemo(() => {
    const tiers = overview.levelBreakdown;
    const count = tiers.length;
    const cx = 140;
    const cy = 132;
    const maxR = 86;

    const getPoint = (idx: number, fraction: number) => {
      const angle = (Math.PI * 2 * idx) / count - Math.PI / 2;
      const r = Math.max(0.08, Math.min(1, fraction)) * maxR;
      return {
        x: Math.round((cx + r * Math.cos(angle)) * 10) / 10,
        y: Math.round((cy + r * Math.sin(angle)) * 10) / 10,
        labelX: Math.round((cx + (maxR + 24) * Math.cos(angle)) * 10) / 10,
        labelY: Math.round((cy + (maxR + 20) * Math.sin(angle)) * 10) / 10,
        axisX: Math.round((cx + maxR * Math.cos(angle)) * 10) / 10,
        axisY: Math.round((cy + maxR * Math.sin(angle)) * 10) / 10,
      };
    };

    const gridRings = [0.25, 0.5, 0.75, 1].map((level) =>
      tiers
        .map((_, i) => {
          const pt = getPoint(i, level);
          return `${pt.x},${pt.y}`;
        })
        .join(" ")
    );

    const activePoints = tiers.map((t, i) => {
      const ratio = t.total > 0 ? (t.completed + t.inProgress) / t.total : 0;
      return { ...getPoint(i, ratio), tier: t };
    });

    const completedPoints = tiers.map((t, i) => {
      const ratio = t.total > 0 ? t.completed / t.total : 0;
      return { ...getPoint(i, ratio), tier: t };
    });

    return {
      cx,
      cy,
      gridRings,
      activePolygon: activePoints.map((p) => `${p.x},${p.y}`).join(" "),
      completedPolygon: completedPoints.map((p) => `${p.x},${p.y}`).join(" "),
      axes: completedPoints,
    };
  }, [overview.levelBreakdown]);

  // 14-Day SVG Area & Spline Chart Math
  const trendChart = useMemo(() => {
    const days = streak.recentDays;
    const scores = days.map(
      (d) =>
        Math.round((d.secondsListened / 60) * 10) / 10 +
        d.storiesCompleted * 12 +
        d.storiesOpened * 3 +
        d.vocabInteracted * 2
    );
    const maxScore = Math.max(10, ...scores);
    const width = 620;
    const height = 180;
    const padX = 28;
    const padTop = 22;
    const padBottom = 34;
    const plotW = width - padX * 2;
    const plotH = height - padTop - padBottom;

    const points = days.map((day, idx) => {
      const x = Math.round((padX + (idx / Math.max(1, days.length - 1)) * plotW) * 10) / 10;
      const ratio = Math.min(1, scores[idx] / maxScore);
      const y = Math.round((padTop + plotH - ratio * plotH) * 10) / 10;
      return { x, y, score: scores[idx], day, idx };
    });

    // Build smooth cubic bezier SVG path
    let linePath = "";
    if (points.length > 0) {
      linePath = `M ${points[0].x} ${points[0].y}`;
      for (let i = 0; i < points.length - 1; i++) {
        const curr = points[i];
        const next = points[i + 1];
        const midX = Math.round(((curr.x + next.x) / 2) * 10) / 10;
        linePath += ` C ${midX} ${curr.y}, ${midX} ${next.y}, ${next.x} ${next.y}`;
      }
    }

    const baselineY = padTop + plotH;
    const areaPath =
      points.length > 0
        ? `${linePath} L ${points[points.length - 1].x} ${baselineY} L ${points[0].x} ${baselineY} Z`
        : "";

    return {
      width,
      height,
      baselineY,
      padX,
      plotW,
      plotH,
      padTop,
      points,
      linePath,
      areaPath,
    };
  }, [streak.recentDays]);

  const activeDayDetail =
    streak.recentDays[selectedDayIndex] || streak.recentDays[streak.recentDays.length - 1];

  const handleExportBackup = () => {
    try {
      const json = progressManager.exportJson();
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `polyglot-reader-progress-${getLocalDateKey()}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setBackupStatus({ type: "success", text: "JSON progress archive exported." });
    } catch {
      setBackupStatus({ type: "error", text: "Unable to export progress archive." });
    }
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === "string" ? reader.result : "";
      const res = progressManager.importJson(content);
      if (res.success) {
        setBackupStatus({ type: "success", text: "Progress archive restored." });
      } else {
        setBackupStatus({ type: "error", text: res.error || "Invalid backup format." });
      }
      if (fileInputRef.current) fileInputRef.current.value = "";
    };
    reader.readAsText(file);
  };

  const handleToggleVocabMastery = (item: SavedVocabItem) => {
    const nextStatus = item.status === "mastered" ? "learning" : "mastered";
    progressManager.setVocabMastery(
      currentLanguage,
      {
        word: item.word,
        pinyin: item.pinyin,
        reading: item.reading,
        translation: item.translation,
        level: item.level,
      },
      nextStatus,
      item.storyId,
      item.storyTitle
    );
  };

  const handleRemoveVocab = (item: SavedVocabItem) => {
    progressManager.setVocabMastery(
      currentLanguage,
      { word: item.word, translation: item.translation },
      null
    );
  };

  const formatAudioTimestamp = (secs: number) => {
    if (!Number.isFinite(secs) || secs <= 0) return "0:00";
    const m = Math.floor(secs / 60);
    const s = Math.floor(secs % 60);
    return `${m}:${s < 10 ? "0" : ""}${s}`;
  };

  return (
    <div className="flex flex-col min-h-screen bg-[var(--md-sys-color-surface)] text-[var(--md-sys-color-on-surface)] transition-colors duration-200">
      <Header
        currentLanguage={currentLanguage}
        onLanguageChange={handleLanguageChange}
      />

      {/* First Viewport: Architectural Mastery Canvas & Concentric SVG Radial Chart */}
      <section className="bg-[var(--md-sys-color-surface-container-low)] border-b border-[var(--md-sys-color-outline-variant)]/50 pt-8 pb-10 sm:pt-12 sm:pb-14">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
            {/* Left 7 Columns: Monumental Typography, 3-Pillar Bold Telemetry & Workspace Navigation */}
            <div className="lg:col-span-7 space-y-6">
              <div className="flex items-center gap-3 flex-wrap">
                <span className="inline-flex items-center justify-center w-10 h-10 rounded-2xl bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] font-cjk font-black text-lg shadow-xs">
                  {isMandarin ? "漢" : isJapanese ? "日" : "РУ"}
                </span>
                <h1 className="text-3xl sm:text-5xl font-montserrat font-black text-[var(--md-sys-color-on-surface)] tracking-tight leading-[1.08]">
                  {isMandarin
                    ? "Mandarin HSK Growth & Mastery"
                    : isJapanese
                    ? "Japanese JLPT Growth & Mastery"
                    : "Russian ТРКИ Growth & Mastery"}
                </h1>
              </div>

              {/* 3-Pillar Bold Telemetry Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                {/* Pillar 1: Stories Mastered */}
                <div className="p-4 sm:p-5 rounded-3xl bg-[var(--md-sys-color-surface-container-lowest)] shadow-xs flex flex-col justify-between gap-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold uppercase tracking-wider text-[var(--md-sys-color-on-surface-variant)]">
                      Stories Read
                    </span>
                    <BookOpen className="w-4 h-4 text-[var(--md-sys-color-secondary)]" />
                  </div>
                  <div>
                    <div className="flex items-baseline gap-1.5">
                      <span className="text-3xl sm:text-4xl font-montserrat font-black tabular-nums text-[var(--md-sys-color-on-surface)]">
                        {overview.completedCount}
                      </span>
                      <span className="text-sm font-bold tabular-nums text-[var(--md-sys-color-on-surface-variant)]">
                        / {overview.totalStories}
                      </span>
                    </div>
                    <div className="mt-2.5 w-full h-2.5 rounded-full bg-[var(--md-sys-color-surface-container-high)] overflow-hidden flex">
                      <div
                        className="h-full bg-[var(--md-sys-color-secondary)] transition-all duration-700 ease-out"
                        style={{ width: `${overview.overallPercentage}%` }}
                      />
                      <div
                        className="h-full bg-[var(--md-sys-color-primary)] transition-all duration-700 ease-out"
                        style={{
                          width: `${Math.max(0, catalogActivePct - overview.overallPercentage)}%`,
                        }}
                      />
                    </div>
                    <div className="mt-2 flex items-center justify-between text-xs font-bold tabular-nums">
                      <span className="text-[var(--md-sys-color-primary)]">
                        {overview.inProgressCount} Active
                      </span>
                      <span className="text-[var(--md-sys-color-secondary)]">
                        {overview.overallPercentage}% Done
                      </span>
                    </div>
                  </div>
                </div>

                {/* Pillar 2: Lexicon Acquired */}
                <div className="p-4 sm:p-5 rounded-3xl bg-[var(--md-sys-color-surface-container-lowest)] shadow-xs flex flex-col justify-between gap-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold uppercase tracking-wider text-[var(--md-sys-color-on-surface-variant)]">
                      Lexicon Bank
                    </span>
                    <GraduationCap className="w-4 h-4 text-[var(--md-sys-color-primary)]" />
                  </div>
                  <div>
                    <div className="flex items-baseline gap-1.5">
                      <span className="text-3xl sm:text-4xl font-montserrat font-black tabular-nums text-[var(--md-sys-color-on-surface)]">
                        {overview.masteredVocabCount}
                      </span>
                      <span className="text-xs font-extrabold uppercase tracking-wide text-[var(--md-sys-color-secondary)]">
                        Mastered
                      </span>
                    </div>
                    <div className="mt-2.5 w-full h-2.5 rounded-full bg-[var(--md-sys-color-surface-container-high)] overflow-hidden flex">
                      <div
                        className="h-full bg-[var(--md-sys-color-secondary)] transition-all duration-700 ease-out"
                        style={{ width: `${vocabMasteryPct}%` }}
                      />
                      <div
                        className="h-full bg-[var(--md-sys-color-primary)] transition-all duration-700 ease-out"
                        style={{
                          width: `${overview.totalVocabCount > 0 ? 100 - vocabMasteryPct : 0}%`,
                        }}
                      />
                    </div>
                    <div className="mt-2 flex items-center justify-between text-xs font-bold tabular-nums">
                      <span className="text-[var(--md-sys-color-primary)]">
                        {overview.learningVocabCount} Learning
                      </span>
                      <span className="text-[var(--md-sys-color-on-surface-variant)]">
                        {overview.totalVocabLookups} Lookups
                      </span>
                    </div>
                  </div>
                </div>

                {/* Pillar 3: Audio Immersion */}
                <div className="p-4 sm:p-5 rounded-3xl bg-[var(--md-sys-color-surface-container-lowest)] shadow-xs flex flex-col justify-between gap-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold uppercase tracking-wider text-[var(--md-sys-color-on-surface-variant)]">
                      Audio Immersion
                    </span>
                    <Headphones className="w-4 h-4 text-[var(--md-sys-color-secondary)]" />
                  </div>
                  <div>
                    <div className="text-3xl sm:text-4xl font-montserrat font-black tabular-nums text-[var(--md-sys-color-on-surface)]">
                      {formatDurationHuman(overview.totalListenedSeconds)}
                    </div>
                    <div className="mt-2.5 w-full h-2.5 rounded-full bg-[var(--md-sys-color-surface-container-high)] overflow-hidden">
                      <div
                        className="h-full bg-[var(--md-sys-color-primary)] transition-all duration-700 ease-out"
                        style={{ width: `${consistencyPct}%` }}
                      />
                    </div>
                    <div className="mt-2 flex items-center justify-between text-xs font-bold tabular-nums">
                      <span className="text-[var(--md-sys-color-secondary)]">
                        {streak.currentStreak}D Streak
                      </span>
                      <span className="text-[var(--md-sys-color-on-surface-variant)]">
                        {streak.totalActiveDays} Active Days
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Workspace Switcher Navigation Pills */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setActiveWorkspace("analytics")}
                  className={`flex items-center gap-2 px-5 py-2.5 rounded-full text-xs sm:text-sm font-extrabold tracking-tight transition-all cursor-pointer min-h-[42px] border-none ${
                    activeWorkspace === "analytics"
                      ? "bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] shadow-sm"
                      : "bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)] hover:bg-[var(--md-sys-color-surface-container-highest)]"
                  }`}
                >
                  <BarChart3 className="w-4 h-4" />
                  <span>Charts &amp; Curriculum Matrix</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveWorkspace("vocabulary")}
                  className={`flex items-center gap-2 px-5 py-2.5 rounded-full text-xs sm:text-sm font-extrabold tracking-tight transition-all cursor-pointer min-h-[42px] border-none ${
                    activeWorkspace === "vocabulary"
                      ? "bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] shadow-sm"
                      : "bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)] hover:bg-[var(--md-sys-color-surface-container-highest)]"
                  }`}
                >
                  <GraduationCap className="w-4 h-4" />
                  <span>Vocabulary Atlas</span>
                  <span className="px-2 py-0.5 rounded-full text-xs font-mono tabular-nums bg-black/15">
                    {overview.totalVocabCount}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveWorkspace("timeline")}
                  className={`flex items-center gap-2 px-5 py-2.5 rounded-full text-xs sm:text-sm font-extrabold tracking-tight transition-all cursor-pointer min-h-[42px] border-none ${
                    activeWorkspace === "timeline"
                      ? "bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] shadow-sm"
                      : "bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)] hover:bg-[var(--md-sys-color-surface-container-highest)]"
                  }`}
                >
                  <Layers className="w-4 h-4" />
                  <span>Reading Timeline</span>
                  <span className="px-2 py-0.5 rounded-full text-xs font-mono tabular-nums bg-black/15">
                    {overview.completedCount + overview.inProgressCount}
                  </span>
                </button>
              </div>
            </div>

            {/* Right 5 Columns: Interactive Concentric Multi-Ring SVG Radial Mastery Gauge */}
            <div className="lg:col-span-5">
              <div className="p-6 rounded-3xl bg-[var(--md-sys-color-surface-container-lowest)] shadow-sm flex flex-col items-center">
                <div className="relative w-60 h-60 sm:w-64 sm:h-64 flex items-center justify-center">
                  <svg
                    viewBox="0 0 240 240"
                    className="w-full h-full -rotate-90 overflow-visible"
                    role="img"
                    aria-label="Concentric Radial Mastery Gauge"
                  >
                    {/* Outer Track: Catalog Progress */}
                    <circle
                      cx="120"
                      cy="120"
                      r={outerR}
                      fill="none"
                      stroke="var(--md-sys-color-surface-container-high)"
                      strokeWidth="14"
                    />
                    {/* Outer Active (Completed + In Progress) */}
                    <circle
                      cx="120"
                      cy="120"
                      r={outerR}
                      fill="none"
                      stroke="var(--md-sys-color-primary)"
                      strokeWidth="14"
                      strokeLinecap="round"
                      strokeDasharray={`${outerActiveDash} ${outerC}`}
                      className="transition-all duration-1000 ease-out opacity-45"
                    />
                    {/* Outer Completed */}
                    <circle
                      cx="120"
                      cy="120"
                      r={outerR}
                      fill="none"
                      stroke="var(--md-sys-color-secondary)"
                      strokeWidth="14"
                      strokeLinecap="round"
                      strokeDasharray={`${outerCompletedDash} ${outerC}`}
                      className="transition-all duration-1000 ease-out"
                    />

                    {/* Middle Track: Vocabulary Mastery */}
                    <circle
                      cx="120"
                      cy="120"
                      r={midR}
                      fill="none"
                      stroke="var(--md-sys-color-surface-container-high)"
                      strokeWidth="14"
                    />
                    <circle
                      cx="120"
                      cy="120"
                      r={midR}
                      fill="none"
                      stroke="var(--md-sys-color-secondary)"
                      strokeWidth="14"
                      strokeLinecap="round"
                      strokeDasharray={`${midMasteredDash} ${midC}`}
                      className="transition-all duration-1000 ease-out"
                    />

                    {/* Inner Track: 14-Day Study Cadence */}
                    <circle
                      cx="120"
                      cy="120"
                      r={innerR}
                      fill="none"
                      stroke="var(--md-sys-color-surface-container-high)"
                      strokeWidth="14"
                    />
                    <circle
                      cx="120"
                      cy="120"
                      r={innerR}
                      fill="none"
                      stroke="var(--md-sys-color-primary)"
                      strokeWidth="14"
                      strokeLinecap="round"
                      strokeDasharray={`${innerConsistencyDash} ${innerC}`}
                      className="transition-all duration-1000 ease-out"
                    />
                  </svg>

                  {/* Center Bold Telemetry Readout */}
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-8">
                    <span className="text-3xl sm:text-4xl font-montserrat font-black tabular-nums text-[var(--md-sys-color-on-surface)] leading-none">
                      {gaugeFocus === "catalog"
                        ? `${overview.overallPercentage}%`
                        : gaugeFocus === "vocabulary"
                        ? `${vocabMasteryPct}%`
                        : `${consistencyPct}%`}
                    </span>
                    <span className="mt-1 text-[11px] font-extrabold uppercase tracking-wider text-[var(--md-sys-color-primary)]">
                      {gaugeFocus === "catalog"
                        ? "Catalog Mastered"
                        : gaugeFocus === "vocabulary"
                        ? "Lexicon Mastered"
                        : "14-Day Cadence"}
                    </span>
                    <span className="mt-0.5 text-[11px] font-bold tabular-nums text-[var(--md-sys-color-on-surface-variant)]">
                      {gaugeFocus === "catalog"
                        ? `${overview.completedCount} / ${overview.totalStories} Stories`
                        : gaugeFocus === "vocabulary"
                        ? `${overview.masteredVocabCount} / ${overview.totalVocabCount} Words`
                        : `${activeDaysLast14} / 14 Days`}
                    </span>
                  </div>
                </div>

                {/* Interactive Ring Selector Legend */}
                <div className="mt-4 grid grid-cols-3 gap-2 w-full">
                  <button
                    type="button"
                    onMouseEnter={() => setGaugeFocus("catalog")}
                    onClick={() => setGaugeFocus("catalog")}
                    className={`p-2.5 rounded-2xl text-center transition-all cursor-pointer border-none ${
                      gaugeFocus === "catalog"
                        ? "bg-[var(--md-sys-color-secondary)] text-[var(--md-sys-color-on-secondary)] shadow-xs"
                        : "bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)]"
                    }`}
                  >
                    <div className="text-sm font-montserrat font-black tabular-nums">
                      {overview.overallPercentage}%
                    </div>
                    <div className="text-[10px] font-bold uppercase tracking-tight">
                      Outer · Stories
                    </div>
                  </button>

                  <button
                    type="button"
                    onMouseEnter={() => setGaugeFocus("vocabulary")}
                    onClick={() => setGaugeFocus("vocabulary")}
                    className={`p-2.5 rounded-2xl text-center transition-all cursor-pointer border-none ${
                      gaugeFocus === "vocabulary"
                        ? "bg-[var(--md-sys-color-secondary)] text-[var(--md-sys-color-on-secondary)] shadow-xs"
                        : "bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)]"
                    }`}
                  >
                    <div className="text-sm font-montserrat font-black tabular-nums">
                      {vocabMasteryPct}%
                    </div>
                    <div className="text-[10px] font-bold uppercase tracking-tight">
                      Mid · Lexicon
                    </div>
                  </button>

                  <button
                    type="button"
                    onMouseEnter={() => setGaugeFocus("consistency")}
                    onClick={() => setGaugeFocus("consistency")}
                    className={`p-2.5 rounded-2xl text-center transition-all cursor-pointer border-none ${
                      gaugeFocus === "consistency"
                        ? "bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] shadow-xs"
                        : "bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)]"
                    }`}
                  >
                    <div className="text-sm font-montserrat font-black tabular-nums">
                      {consistencyPct}%
                    </div>
                    <div className="text-[10px] font-bold uppercase tracking-tight">
                      Inner · Cadence
                    </div>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Main Content Workspace */}
      <main className="flex-grow max-w-[1280px] w-full mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-8 sm:space-y-10">
        {activeWorkspace === "analytics" && (
          <>
            {/* Section 1: Dual-Mode Proficiency Curriculum Chart (Radar Polygon + Vertical Columns) */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 animate-chart-reveal">
              {/* Left 5 Cols: SVG Polygon Radar Web Chart */}
              <div className="lg:col-span-5 p-6 rounded-3xl bg-[var(--md-sys-color-surface-container-low)] flex flex-col justify-between">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-lg sm:text-xl font-montserrat font-black text-[var(--md-sys-color-on-surface)]">
                    Proficiency Topology
                  </h2>
                  <span className="px-3 py-1 rounded-full text-xs font-extrabold bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]">
                    {isMandarin ? "HSK 1–6" : isJapanese ? "JLPT N5–N1" : "ТРКИ A1–C2"}
                  </span>
                </div>

                <div className="my-2 flex items-center justify-center">
                  <svg
                    viewBox="0 0 280 264"
                    className="w-full max-w-[300px] h-auto overflow-visible"
                    role="img"
                    aria-label="Proficiency Level Radar Chart"
                  >
                    {/* Concentric Web Rings */}
                    {radarGeometry.gridRings.map((pts, idx) => (
                      <polygon
                        key={idx}
                        points={pts}
                        fill="none"
                        stroke="var(--md-sys-color-outline-variant)"
                        strokeWidth="1"
                        strokeDasharray={idx < 3 ? "3 3" : undefined}
                        opacity={0.7}
                      />
                    ))}

                    {/* Axis Spokes */}
                    {radarGeometry.axes.map((ax, idx) => (
                      <line
                        key={idx}
                        x1={radarGeometry.cx}
                        y1={radarGeometry.cy}
                        x2={ax.axisX}
                        y2={ax.axisY}
                        stroke="var(--md-sys-color-outline-variant)"
                        strokeWidth="1"
                        opacity={0.7}
                      />
                    ))}

                    {/* Active Engagement Polygon (Completed + In Progress) */}
                    <polygon
                      points={radarGeometry.activePolygon}
                      fill="var(--md-sys-color-primary)"
                      fillOpacity="0.22"
                      stroke="var(--md-sys-color-primary)"
                      strokeWidth="2"
                      className="transition-all duration-700 ease-out"
                    />

                    {/* Completed Mastery Polygon */}
                    <polygon
                      points={radarGeometry.completedPolygon}
                      fill="var(--md-sys-color-secondary)"
                      fillOpacity="0.38"
                      stroke="var(--md-sys-color-secondary)"
                      strokeWidth="2.5"
                      className="transition-all duration-700 ease-out"
                    />

                    {/* Vertex Nodes & Bold Tier Labels */}
                    {radarGeometry.axes.map((ax) => (
                      <g key={ax.tier.level}>
                        <circle
                          cx={ax.x}
                          cy={ax.y}
                          r="4.5"
                          fill="var(--md-sys-color-secondary)"
                          stroke="var(--md-sys-color-surface-container-lowest)"
                          strokeWidth="2"
                        />
                        <text
                          x={ax.labelX}
                          y={ax.labelY}
                          textAnchor="middle"
                          dominantBaseline="middle"
                          className="fill-[var(--md-sys-color-on-surface)] font-montserrat font-black text-[11px]"
                        >
                          {ax.tier.level}
                        </text>
                      </g>
                    ))}
                  </svg>
                </div>

                <div className="flex items-center justify-center gap-5 text-xs font-extrabold pt-2">
                  <span className="flex items-center gap-2">
                    <span className="w-3 h-3 rounded-sm bg-[var(--md-sys-color-secondary)] inline-block" />
                    <span>Completed</span>
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="w-3 h-3 rounded-sm bg-[var(--md-sys-color-primary)] inline-block" />
                    <span>In Progress</span>
                  </span>
                </div>
              </div>

              {/* Right 7 Cols: Animated Vertical Stacked Column Chart */}
              <div className="lg:col-span-7 p-6 rounded-3xl bg-[var(--md-sys-color-surface-container-low)] flex flex-col justify-between gap-6">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <h2 className="text-lg sm:text-xl font-montserrat font-black text-[var(--md-sys-color-on-surface)]">
                    Tier Completion Columns
                  </h2>
                  <div className="flex items-center gap-2 text-xs font-bold text-[var(--md-sys-color-on-surface-variant)]">
                    <span>Click any column to filter the catalog matrix</span>
                  </div>
                </div>

                {/* Vertical Columns Grid */}
                <div
                  className={`grid gap-3 sm:gap-4 items-end pt-4 ${
                    overview.levelBreakdown.length === 5 ? "grid-cols-5" : "grid-cols-6"
                  }`}
                >
                  {overview.levelBreakdown.map((lvl) => {
                    const isSelected = selectedTierFilter === lvl.level;
                    const completedRatio =
                      lvl.total > 0 ? Math.min(100, Math.round((lvl.completed / lvl.total) * 100)) : 0;
                    const inProgRatio =
                      lvl.total > 0
                        ? Math.min(
                            100 - completedRatio,
                            Math.round((lvl.inProgress / lvl.total) * 100)
                          )
                        : 0;

                    return (
                      <button
                        key={lvl.level}
                        type="button"
                        onClick={() =>
                          setSelectedTierFilter(isSelected ? "all" : lvl.level)
                        }
                        className={`group flex flex-col items-center gap-2.5 p-2.5 sm:p-3 rounded-2xl transition-all cursor-pointer border-none ${
                          isSelected
                            ? "bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] shadow-xs"
                            : "bg-[var(--md-sys-color-surface-container-lowest)] hover:bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)]"
                        }`}
                      >
                        {/* Top Bold Fraction Readout */}
                        <div className="text-center">
                          <div className="text-sm sm:text-lg font-montserrat font-black tabular-nums leading-none">
                            {lvl.completed}
                            <span className="text-xs font-bold opacity-65">/{lvl.total}</span>
                          </div>
                          <div className="text-[10px] font-mono font-bold tabular-nums text-[var(--md-sys-color-secondary)] mt-0.5">
                            {lvl.percentage}%
                          </div>
                        </div>

                        {/* Vertical Bar Track */}
                        <div className="w-full max-w-[44px] h-36 sm:h-44 rounded-xl bg-[var(--md-sys-color-surface-container-high)] overflow-hidden flex flex-col justify-end p-1">
                          <div className="w-full flex flex-col justify-end h-full rounded-lg overflow-hidden">
                            {inProgRatio > 0 && (
                              <div
                                className="w-full bg-[var(--md-sys-color-primary)] transition-all duration-700 ease-out"
                                style={{ height: `${Math.max(8, inProgRatio)}%` }}
                              />
                            )}
                            {completedRatio > 0 && (
                              <div
                                className="w-full bg-[var(--md-sys-color-secondary)] transition-all duration-700 ease-out"
                                style={{ height: `${Math.max(8, completedRatio)}%` }}
                              />
                            )}
                          </div>
                        </div>

                        {/* Tier Label Pill */}
                        <span
                          className={`px-2.5 py-1 rounded-full text-xs font-extrabold tracking-tight ${
                            isSelected
                              ? "bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)]"
                              : "bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)]"
                          }`}
                        >
                          {lvl.level}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Section 2: 14-Day Immersion Area Chart & Streak Monument */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 animate-chart-reveal">
              {/* Left 4 Cols: Streak Monument & Vector Crest */}
              <div className="lg:col-span-4 p-6 rounded-3xl bg-[var(--md-sys-color-surface-container-low)] flex flex-col justify-between gap-6">
                <div className="flex items-center justify-between">
                  <h2 className="text-lg sm:text-xl font-montserrat font-black text-[var(--md-sys-color-on-surface)]">
                    Streak Momentum
                  </h2>
                  <span
                    className={`px-3 py-1 rounded-full text-xs font-extrabold ${
                      streak.activeToday
                        ? "bg-[var(--md-sys-color-secondary)] text-[var(--md-sys-color-on-secondary)]"
                        : "bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)]"
                    }`}
                  >
                    {streak.activeToday ? "Active Today" : "Awaiting Session"}
                  </span>
                </div>

                {/* Animated Vector Flame Crest & Giant Numeral */}
                <div className="flex items-center gap-5 py-2">
                  <div className="relative w-20 h-20 flex items-center justify-center shrink-0">
                    <div className="absolute inset-0 rounded-full bg-[var(--md-sys-color-primary)] animate-pulse-ring" />
                    <div className="relative w-16 h-16 rounded-2xl bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] flex items-center justify-center shadow-sm">
                      <Flame className="w-9 h-9" />
                    </div>
                  </div>
                  <div>
                    <div className="flex items-baseline gap-2">
                      <span className="text-5xl sm:text-6xl font-montserrat font-black tabular-nums text-[var(--md-sys-color-on-surface)] leading-none">
                        {streak.currentStreak}
                      </span>
                      <span className="text-sm font-extrabold uppercase tracking-wider text-[var(--md-sys-color-primary)]">
                        Days
                      </span>
                    </div>
                    <div className="mt-1 text-xs font-bold text-[var(--md-sys-color-on-surface-variant)]">
                      Consecutive Study Cadence
                    </div>
                  </div>
                </div>

                {/* Current vs Peak Streak Comparison Bar */}
                <div className="p-4 rounded-2xl bg-[var(--md-sys-color-surface-container-lowest)] space-y-2.5">
                  <div className="flex items-center justify-between text-xs font-extrabold tabular-nums">
                    <span>Current: {streak.currentStreak}D</span>
                    <span className="text-[var(--md-sys-color-secondary)]">
                      Record Peak: {streak.longestStreak}D
                    </span>
                  </div>
                  <div className="w-full h-3 rounded-full bg-[var(--md-sys-color-surface-container-high)] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[var(--md-sys-color-secondary)] transition-all duration-700 ease-out"
                      style={{
                        width: `${
                          streak.longestStreak > 0
                            ? Math.min(100, Math.round((streak.currentStreak / streak.longestStreak) * 100))
                            : 0
                        }%`,
                      }}
                    />
                  </div>
                </div>
              </div>

              {/* Right 8 Cols: 14-Day SVG Smooth Area & Activity Chart */}
              <div className="lg:col-span-8 p-6 rounded-3xl bg-[var(--md-sys-color-surface-container-low)] flex flex-col justify-between gap-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <Activity className="w-5 h-5 text-[var(--md-sys-color-primary)]" />
                    <h2 className="text-lg sm:text-xl font-montserrat font-black text-[var(--md-sys-color-on-surface)]">
                      14-Day Immersion Velocity
                    </h2>
                  </div>

                  {/* Live Day Callout Readout */}
                  {activeDayDetail && (
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="px-3 py-1 rounded-full text-xs font-mono font-extrabold bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)]">
                        {activeDayDetail.date}
                      </span>
                      <span className="px-3 py-1 rounded-full text-xs font-extrabold tabular-nums bg-[var(--md-sys-color-secondary)] text-[var(--md-sys-color-on-secondary)]">
                        {activeDayDetail.storiesCompleted} Completed
                      </span>
                      <span className="px-3 py-1 rounded-full text-xs font-extrabold tabular-nums bg-[var(--md-sys-color-surface-container-lowest)] text-[var(--md-sys-color-on-surface)]">
                        {formatDurationHuman(activeDayDetail.secondsListened)} Audio
                      </span>
                      <span className="px-3 py-1 rounded-full text-xs font-extrabold tabular-nums bg-[var(--md-sys-color-surface-container-lowest)] text-[var(--md-sys-color-on-surface)]">
                        {activeDayDetail.vocabInteracted} Vocab
                      </span>
                    </div>
                  )}
                </div>

                {/* Responsive SVG Spline Area Chart */}
                <div className="w-full overflow-x-auto no-scrollbar pt-2">
                  <svg
                    viewBox={`0 0 ${trendChart.width} ${trendChart.height}`}
                    className="w-full min-w-[460px] h-48 overflow-visible"
                    role="img"
                    aria-label="14-Day Immersion Area Chart"
                  >
                    <defs>
                      <linearGradient id="immersionAreaGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="var(--md-sys-color-primary)" stopOpacity="0.42" />
                        <stop offset="100%" stopColor="var(--md-sys-color-primary)" stopOpacity="0.02" />
                      </linearGradient>
                    </defs>

                    {/* Horizontal Reference Grid Lines */}
                    {[0.25, 0.5, 0.75, 1].map((frac, idx) => {
                      const y = Math.round(trendChart.padTop + trendChart.plotH * frac);
                      return (
                        <line
                          key={idx}
                          x1={trendChart.padX}
                          y1={y}
                          x2={trendChart.width - trendChart.padX}
                          y2={y}
                          stroke="var(--md-sys-color-outline-variant)"
                          strokeDasharray="4 4"
                          strokeWidth="1"
                          opacity={0.6}
                        />
                      );
                    })}

                    {/* Smooth Cubic Bezier Area Fill */}
                    {trendChart.areaPath && (
                      <path
                        d={trendChart.areaPath}
                        fill="url(#immersionAreaGrad)"
                        className="transition-all duration-700"
                      />
                    )}

                    {/* Smooth Cubic Bezier Top Curve */}
                    {trendChart.linePath && (
                      <path
                        d={trendChart.linePath}
                        fill="none"
                        stroke="var(--md-sys-color-primary)"
                        strokeWidth="3"
                        strokeLinecap="round"
                        className="transition-all duration-700"
                      />
                    )}

                    {/* Interactive Day Columns, Nodes & Labels */}
                    {trendChart.points.map((pt) => {
                      const isSelected = pt.idx === selectedDayIndex;
                      const hasCompleted = pt.day.storiesCompleted > 0;
                      const shortDate = pt.day.date.slice(5).replace("-", "/");
                      return (
                        <g
                          key={pt.day.date}
                          className="cursor-pointer"
                          onMouseEnter={() => setSelectedDayIndex(pt.idx)}
                          onClick={() => setSelectedDayIndex(pt.idx)}
                        >
                          {/* Vertical Guide Line on Selected Day */}
                          {isSelected && (
                            <line
                              x1={pt.x}
                              y1={trendChart.padTop}
                              x2={pt.x}
                              y2={trendChart.baselineY}
                              stroke="var(--md-sys-color-secondary)"
                              strokeWidth="1.5"
                              strokeDasharray="3 3"
                            />
                          )}

                          {/* Data Vertex Node */}
                          <circle
                            cx={pt.x}
                            cy={pt.y}
                            r={isSelected ? 7 : 5}
                            fill={
                              hasCompleted
                                ? "var(--md-sys-color-secondary)"
                                : pt.score > 0
                                ? "var(--md-sys-color-primary)"
                                : "var(--md-sys-color-surface-container-highest)"
                            }
                            stroke="var(--md-sys-color-surface-container-lowest)"
                            strokeWidth="2.5"
                          />

                          {/* Date Axis Label */}
                          <text
                            x={pt.x}
                            y={trendChart.height - 10}
                            textAnchor="middle"
                            className={`font-mono text-[10px] ${
                              isSelected
                                ? "fill-[var(--md-sys-color-primary)] font-black"
                                : "fill-[var(--md-sys-color-on-surface-variant)] font-bold"
                            }`}
                          >
                            {shortDate}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                </div>
              </div>
            </div>

            {/* Section 3: Interactive 206-Story Catalog Waffle Matrix */}
            <div className="p-6 rounded-3xl bg-[var(--md-sys-color-surface-container-low)] space-y-5 animate-chart-reveal">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="flex items-center gap-3 flex-wrap">
                  <h2 className="text-lg sm:text-xl font-montserrat font-black text-[var(--md-sys-color-on-surface)]">
                    Interactive Catalog Matrix
                  </h2>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setSelectedTierFilter("all")}
                      className={`px-3 py-1 rounded-full text-xs font-extrabold transition-all cursor-pointer border-none ${
                        selectedTierFilter === "all"
                          ? "bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)]"
                          : "bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)]"
                      }`}
                    >
                      All ({stories.length})
                    </button>
                    {overview.levelBreakdown.map((lvl) => (
                      <button
                        key={lvl.level}
                        type="button"
                        onClick={() =>
                          setSelectedTierFilter(
                            selectedTierFilter === lvl.level ? "all" : lvl.level
                          )
                        }
                        className={`px-3 py-1 rounded-full text-xs font-extrabold transition-all cursor-pointer border-none ${
                          selectedTierFilter === lvl.level
                            ? "bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)]"
                            : "bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)]"
                        }`}
                      >
                        {lvl.level}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Live Inspected Story Telemetry Bar */}
                {featuredInspectedStory && (
                  <div className="p-3 rounded-2xl bg-[var(--md-sys-color-surface-container-lowest)] flex items-center justify-between gap-4 shadow-2xs">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]">
                          {isMandarin
                            ? featuredInspectedStory.hsk
                            : isJapanese
                            ? `JLPT ${featuredInspectedStory.jlpt}`
                            : `ТРКИ ${featuredInspectedStory.torfl || "A1"}`}
                        </span>
                        <span className="font-montserrat font-black text-xs sm:text-sm text-[var(--md-sys-color-on-surface)] truncate">
                          {featuredInspectedStory.title}
                        </span>
                      </div>
                      <div className="text-xs font-bold text-[var(--md-sys-color-primary)] truncate mt-0.5">
                        {isMandarin
                          ? featuredInspectedStory.mandarin.character_preview.slice(0, 18)
                          : isJapanese
                          ? featuredInspectedStory.japanese?.title
                          : featuredInspectedStory.russian?.title}
                        {" · "}
                        {featuredInspectedProgress?.status === "completed"
                          ? "100% Mastered"
                          : featuredInspectedProgress?.status === "in_progress"
                          ? `${featuredInspectedProgress.completionPercentage}% In Progress`
                          : "Unread"}
                      </div>
                    </div>

                    <Link
                      href={`/?lang=${currentLanguage}&story=${featuredInspectedStory.id}`}
                      className="px-3.5 py-2 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-xs font-extrabold flex items-center gap-1 shrink-0 shadow-2xs hover:opacity-95"
                    >
                      <span>Open</span>
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </Link>
                  </div>
                )}
              </div>

              {/* Proportional Waffle Cells */}
              <div
                className="flex flex-wrap gap-1.5 sm:gap-2 pt-1"
                role="grid"
                aria-label="Story Completion Waffle Chart"
              >
                {waffleStories.map((story) => {
                  const rec = store.stories[`${currentLanguage}:${story.id}`];
                  const isDone = rec?.status === "completed";
                  const isActive = rec?.status === "in_progress";
                  const isFocused = featuredInspectedStory?.id === story.id;
                  return (
                    <button
                      key={story.id}
                      type="button"
                      onMouseEnter={() => setInspectedStory(story)}
                      onFocus={() => setInspectedStory(story)}
                      onClick={() => router.push(`/?lang=${currentLanguage}&story=${story.id}`)}
                      aria-label={`${story.title}: ${isDone ? "Completed" : isActive ? "In Progress" : "Unread"}`}
                      className={`w-6 h-6 sm:w-7 sm:h-7 rounded-lg transition-all duration-150 cursor-pointer border-none flex items-center justify-center text-[10px] font-mono font-black ${
                        isDone
                          ? "bg-[var(--md-sys-color-secondary)] text-[var(--md-sys-color-on-secondary)] shadow-2xs"
                          : isActive
                          ? "bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] shadow-2xs"
                          : "bg-[var(--md-sys-color-surface-container-highest)] text-[var(--md-sys-color-on-surface-variant)] hover:bg-[var(--md-sys-color-primary-container)]"
                      } ${isFocused ? "scale-125 ring-2 ring-[var(--md-sys-color-on-surface)] z-10" : "hover:scale-110"}`}
                    >
                      {isDone ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : isActive ? (
                        <span className="w-1.5 h-1.5 rounded-full bg-current" />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Section 4 (Japanese Track): Theatrical Play Stage Matrix */}
            {isJapanese && playsCatalog.length > 0 && (
              <div className="p-6 rounded-3xl bg-[var(--md-sys-color-surface-container-low)] space-y-5 animate-chart-reveal">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-2.5">
                    <Theater className="w-5 h-5 text-[var(--md-sys-color-primary)]" />
                    <h2 className="text-lg sm:text-xl font-montserrat font-black text-[var(--md-sys-color-on-surface)]">
                      Theatrical Script Rehearsal Matrix (戯曲の稽古)
                    </h2>
                  </div>
                  <span className="px-3.5 py-1 rounded-full text-xs font-extrabold tabular-nums bg-[var(--md-sys-color-secondary)] text-[var(--md-sys-color-on-secondary)]">
                    {overview.playsSummary.completedScenesCount} / {overview.playsSummary.totalScenesCount} Scenes Rehearsed
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {playsCatalog.map((play) => {
                    const pRec = store.plays[play.id];
                    const doneScenes = pRec?.completedScenes?.length || 0;
                    const sceneRatio =
                      play.scene_count > 0 ? Math.min(1, doneScenes / play.scene_count) : 0;
                    const ringR = 18;
                    const ringC = 2 * Math.PI * ringR;
                    const ringDash = sceneRatio * ringC;

                    return (
                      <Link
                        key={play.id}
                        href={`/?lang=japanese&play=${play.id}`}
                        className="p-4 rounded-2xl bg-[var(--md-sys-color-surface-container-lowest)] hover:bg-[var(--md-sys-color-surface-container-high)] transition-all flex items-center justify-between gap-4 shadow-2xs group"
                      >
                        <div className="space-y-1.5 min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]">
                              JLPT {play.jlpt_level}
                            </span>
                            <span className="font-cjk font-black text-base text-[var(--md-sys-color-on-surface)] truncate">
                              {play.title_ja}
                            </span>
                          </div>
                          <div className="text-xs font-bold text-[var(--md-sys-color-on-surface-variant)] truncate">
                            {play.title_en} · {play.author_ja}
                          </div>

                          {/* Scene-by-Scene Segmented Bar */}
                          <div className="flex items-center gap-1 pt-1">
                            {Array.from({ length: play.scene_count }).map((_, sIdx) => {
                              const sceneNum = sIdx + 1;
                              const isSceneDone = pRec?.completedScenes?.includes(sceneNum);
                              return (
                                <div
                                  key={sceneNum}
                                  className={`h-2 flex-1 rounded-full transition-all ${
                                    isSceneDone
                                      ? "bg-[var(--md-sys-color-secondary)]"
                                      : "bg-[var(--md-sys-color-surface-container-highest)]"
                                  }`}
                                  title={`Scene ${sceneNum}`}
                                />
                              );
                            })}
                          </div>
                        </div>

                        {/* Mini SVG Circular Meter */}
                        <div className="relative w-12 h-12 flex items-center justify-center shrink-0">
                          <svg viewBox="0 0 44 44" className="w-full h-full -rotate-90">
                            <circle
                              cx="22"
                              cy="22"
                              r={ringR}
                              fill="none"
                              stroke="var(--md-sys-color-surface-container-high)"
                              strokeWidth="4.5"
                            />
                            <circle
                              cx="22"
                              cy="22"
                              r={ringR}
                              fill="none"
                              stroke="var(--md-sys-color-secondary)"
                              strokeWidth="4.5"
                              strokeLinecap="round"
                              strokeDasharray={`${ringDash} ${ringC}`}
                            />
                          </svg>
                          <span className="absolute text-[10px] font-mono font-black tabular-nums">
                            {doneScenes}/{play.scene_count}
                          </span>
                        </div>
                      </Link>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        )}

        {activeWorkspace === "vocabulary" && (
          <div className="space-y-6 animate-chart-reveal">
            {/* Proportional Mastery Spectrum Bar Chart */}
            <div className="p-6 rounded-3xl bg-[var(--md-sys-color-surface-container-low)] space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <h2 className="text-lg sm:text-xl font-montserrat font-black text-[var(--md-sys-color-on-surface)]">
                  Lexicon Mastery Spectrum
                </h2>
                <div className="flex items-center gap-4 text-xs font-extrabold tabular-nums">
                  <span className="text-[var(--md-sys-color-secondary)]">
                    {overview.masteredVocabCount} Mastered ({vocabMasteryPct}%)
                  </span>
                  <span className="text-[var(--md-sys-color-primary)]">
                    {overview.learningVocabCount} Learning
                  </span>
                </div>
              </div>

              <div className="w-full h-5 rounded-full bg-[var(--md-sys-color-surface-container-high)] overflow-hidden flex">
                <div
                  className="h-full bg-[var(--md-sys-color-secondary)] transition-all duration-700 ease-out"
                  style={{ width: `${vocabMasteryPct}%` }}
                />
                <div
                  className="h-full bg-[var(--md-sys-color-primary)] transition-all duration-700 ease-out"
                  style={{
                    width: `${overview.totalVocabCount > 0 ? 100 - vocabMasteryPct : 0}%`,
                  }}
                />
              </div>

              {/* Filter & Search Controls */}
              <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2 flex-wrap">
                  {(
                    [
                      { id: "all", label: `All (${overview.totalVocabCount})` },
                      { id: "mastered", label: `Mastered (${overview.masteredVocabCount})` },
                      { id: "learning", label: `Learning (${overview.learningVocabCount})` },
                    ] as const
                  ).map((chip) => {
                    const active = vocabFilter === chip.id;
                    return (
                      <button
                        key={chip.id}
                        type="button"
                        onClick={() => setVocabFilter(chip.id)}
                        className={`px-4 py-2 rounded-full text-xs font-extrabold transition-all cursor-pointer min-h-[38px] border-none ${
                          active
                            ? chip.id === "mastered"
                              ? "bg-[var(--md-sys-color-secondary)] text-[var(--md-sys-color-on-secondary)] shadow-xs"
                              : "bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] shadow-xs"
                            : "bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)]"
                        }`}
                      >
                        {chip.label}
                      </button>
                    );
                  })}
                </div>

                <div className="relative flex-1 max-w-sm">
                  <Search className="w-4 h-4 text-[var(--md-sys-color-on-surface-variant)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={vocabSearch}
                    onChange={(e) => setVocabSearch(e.target.value)}
                    placeholder="Filter saved words or readings..."
                    className="w-full pl-10 pr-4 py-2 rounded-full bg-[var(--md-sys-color-surface-container-lowest)] text-xs font-bold text-[var(--md-sys-color-on-surface)] placeholder:text-[var(--md-sys-color-on-surface-variant)]/70 focus:outline-none focus:ring-2 focus:ring-[var(--md-sys-color-primary)] min-h-[38px]"
                  />
                </div>
              </div>
            </div>

            {/* Bold Typographic Flash-Grid */}
            {langVocabList.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {langVocabList.map((item) => {
                  const isMastered = item.status === "mastered";
                  const intensityBars = Math.min(5, Math.max(1, item.lookupCount));
                  return (
                    <div
                      key={item.key}
                      className="p-5 rounded-3xl bg-[var(--md-sys-color-surface-container-low)] flex flex-col justify-between gap-4 shadow-2xs"
                    >
                      <div className="space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div
                              className={`text-2xl sm:text-3xl font-black text-[var(--md-sys-color-on-surface)] leading-tight ${
                                isRussian ? "font-montserrat" : "font-cjk"
                              }`}
                            >
                              {item.word}
                            </div>
                            {(item.pinyin || item.reading) && (
                              <div className="font-mono text-xs font-extrabold text-[var(--md-sys-color-primary)] mt-0.5">
                                {item.pinyin || item.reading}
                              </div>
                            )}
                          </div>

                          <div className="flex flex-col items-end gap-1.5">
                            {item.level && (
                              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]">
                                {item.level}
                              </span>
                            )}
                            {/* 5-Bar Visual Lookup Frequency Meter */}
                            <div
                              className="flex items-end gap-0.5 h-3"
                              title={`Inspected ${item.lookupCount} times`}
                            >
                              {[1, 2, 3, 4, 5].map((bar) => (
                                <span
                                  key={bar}
                                  className={`w-1 rounded-full ${
                                    bar <= intensityBars
                                      ? isMastered
                                        ? "bg-[var(--md-sys-color-secondary)]"
                                        : "bg-[var(--md-sys-color-primary)]"
                                      : "bg-[var(--md-sys-color-surface-container-highest)]"
                                  }`}
                                  style={{ height: `${4 + bar * 1.6}px` }}
                                />
                              ))}
                            </div>
                          </div>
                        </div>

                        <p className="text-sm font-bold text-[var(--md-sys-color-on-surface-variant)] leading-snug">
                          {item.translation}
                        </p>
                      </div>

                      <div className="pt-3 border-t border-[var(--md-sys-color-outline-variant)]/30 flex items-center justify-between gap-2">
                        {item.storyId ? (
                          <Link
                            href={`/?lang=${currentLanguage}&story=${item.storyId}`}
                            className="text-xs font-extrabold text-[var(--md-sys-color-primary)] hover:underline truncate max-w-[160px] flex items-center gap-1"
                          >
                            <span className="truncate">{item.storyTitle || "Source Story"}</span>
                            <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
                          </Link>
                        ) : (
                          <span className="text-xs font-bold text-[var(--md-sys-color-on-surface-variant)]">
                            Lexicon Entry
                          </span>
                        )}

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleToggleVocabMastery(item)}
                            className={`px-3 py-1.5 rounded-full text-xs font-extrabold transition-all cursor-pointer flex items-center gap-1 border-none ${
                              isMastered
                                ? "bg-[var(--md-sys-color-secondary)] text-[var(--md-sys-color-on-secondary)]"
                                : "bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)] hover:bg-[var(--md-sys-color-secondary)] hover:text-[var(--md-sys-color-on-secondary)]"
                            }`}
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>{isMastered ? "Mastered" : "Promote"}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveVocab(item)}
                            className="p-2 rounded-full bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface-variant)] hover:bg-[var(--md-sys-color-error-container)] hover:text-[var(--md-sys-color-on-error-container)] transition-colors cursor-pointer border-none"
                            aria-label={`Remove ${item.word}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="p-12 rounded-3xl bg-[var(--md-sys-color-surface-container-low)] text-center space-y-3">
                <GraduationCap className="w-10 h-10 text-[var(--md-sys-color-primary)] mx-auto" />
                <h3 className="text-lg font-montserrat font-black text-[var(--md-sys-color-on-surface)]">
                  Your Vocabulary Atlas Is Ready
                </h3>
                <p className="text-xs sm:text-sm font-bold text-[var(--md-sys-color-on-surface-variant)] max-w-md mx-auto">
                  Tap any word in the story reader to populate your mastery spectrum and track lookup frequency.
                </p>
                <div className="pt-2">
                  <Link
                    href="/"
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-xs font-extrabold shadow-xs"
                  >
                    <BookOpen className="w-4 h-4" />
                    <span>Explore Story Library</span>
                  </Link>
                </div>
              </div>
            )}
          </div>
        )}

        {activeWorkspace === "timeline" && (
          <div className="space-y-5 animate-chart-reveal">
            {/* Timeline Filter Controls */}
            <div className="flex items-center gap-2 flex-wrap">
              {(
                [
                  {
                    id: "all",
                    label: `All Active (${overview.completedCount + overview.inProgressCount})`,
                  },
                  { id: "in_progress", label: `In Progress (${overview.inProgressCount})` },
                  { id: "completed", label: `Completed (${overview.completedCount})` },
                ] as const
              ).map((chip) => {
                const active = timelineFilter === chip.id;
                return (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => setTimelineFilter(chip.id)}
                    className={`px-4 py-2 rounded-full text-xs font-extrabold transition-all cursor-pointer min-h-[38px] border-none ${
                      active
                        ? chip.id === "completed"
                          ? "bg-[var(--md-sys-color-secondary)] text-[var(--md-sys-color-on-secondary)] shadow-xs"
                          : "bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] shadow-xs"
                        : "bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)]"
                    }`}
                  >
                    {chip.label}
                  </button>
                );
              })}
            </div>

            {trackedStories.length > 0 ? (
              <div className="space-y-3">
                {trackedStories.map(({ rec, story }) => {
                  const isCompleted = rec.status === "completed";
                  const targetTitle = isMandarin
                    ? story.mandarin.character_preview.slice(0, 16)
                    : isJapanese
                    ? story.japanese?.title || story.title
                    : story.russian?.title || story.title;
                  const levelBadge = isMandarin
                    ? story.hsk
                    : isJapanese
                    ? `JLPT ${story.jlpt}`
                    : story.torfl
                    ? `ТРКИ ${story.torfl}`
                    : story.level;

                  return (
                    <div
                      key={rec.storyId}
                      className="p-5 rounded-3xl bg-[var(--md-sys-color-surface-container-low)] flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-2xs"
                    >
                      <div className="space-y-2 min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="px-2.5 py-0.5 rounded-full text-xs font-extrabold bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)]">
                            {levelBadge}
                          </span>
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-xs font-extrabold tabular-nums ${
                              isCompleted
                                ? "bg-[var(--md-sys-color-secondary)] text-[var(--md-sys-color-on-secondary)]"
                                : "bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)]"
                            }`}
                          >
                            {isCompleted ? "100% Mastered" : `${rec.completionPercentage}% Read`}
                          </span>
                          {rec.listenedSeconds > 0 && (
                            <span className="px-2.5 py-0.5 rounded-full text-xs font-bold tabular-nums bg-[var(--md-sys-color-surface-container-lowest)] text-[var(--md-sys-color-on-surface)] flex items-center gap-1">
                              <Clock className="w-3 h-3 text-[var(--md-sys-color-primary)]" />
                              {formatDurationHuman(rec.listenedSeconds)}
                            </span>
                          )}
                          {!isCompleted && rec.lastAudioPosition > 3 && (
                            <span className="text-xs font-mono font-bold tabular-nums text-[var(--md-sys-color-on-surface-variant)]">
                              Resume @ {formatAudioTimestamp(rec.lastAudioPosition)}
                            </span>
                          )}
                        </div>

                        <div className="flex items-baseline gap-3 flex-wrap">
                          <h3 className="text-base sm:text-lg font-montserrat font-black text-[var(--md-sys-color-on-surface)]">
                            {story.title}
                          </h3>
                          <span
                            className={`text-sm font-bold text-[var(--md-sys-color-primary)] ${
                              isRussian ? "font-montserrat" : "font-cjk"
                            }`}
                          >
                            {targetTitle}
                          </span>
                        </div>

                        {/* Visual Progress Bar */}
                        <div className="w-full max-w-md h-2 rounded-full bg-[var(--md-sys-color-surface-container-high)] overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-500 ${
                              isCompleted
                                ? "bg-[var(--md-sys-color-secondary)]"
                                : "bg-[var(--md-sys-color-primary)]"
                            }`}
                            style={{ width: `${rec.completionPercentage}%` }}
                          />
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            progressManager.toggleStoryCompleted(currentLanguage, story.id)
                          }
                          className={`px-4 py-2 rounded-full text-xs font-extrabold transition-all cursor-pointer min-h-[40px] border-none ${
                            isCompleted
                              ? "bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-on-surface)]"
                              : "bg-[var(--md-sys-color-secondary)] text-[var(--md-sys-color-on-secondary)]"
                          }`}
                        >
                          {isCompleted ? "Set In Progress" : "Mark Complete"}
                        </button>

                        <Link
                          href={`/?lang=${currentLanguage}&story=${story.id}`}
                          className="px-4 py-2 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-xs font-extrabold flex items-center gap-1.5 min-h-[40px] shadow-xs hover:opacity-95"
                        >
                          <Play className="w-3.5 h-3.5 fill-current" />
                          <span>{isCompleted ? "Review" : "Continue"}</span>
                        </Link>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="p-12 rounded-3xl bg-[var(--md-sys-color-surface-container-low)] text-center space-y-3">
                <BookOpen className="w-10 h-10 text-[var(--md-sys-color-primary)] mx-auto" />
                <h3 className="text-lg font-montserrat font-black text-[var(--md-sys-color-on-surface)]">
                  No Stories Logged in This View
                </h3>
                <p className="text-xs sm:text-sm font-bold text-[var(--md-sys-color-on-surface-variant)] max-w-md mx-auto">
                  Start any graded story from the library to record your audio position, listening duration, and mastery timeline.
                </p>
                <div className="pt-2">
                  <Link
                    href="/"
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] text-xs font-extrabold shadow-xs"
                  >
                    <BookOpen className="w-4 h-4" />
                    <span>Browse Graded Library</span>
                  </Link>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Data Portability & JSON Archive Bar */}
        <div className="p-5 sm:p-6 rounded-3xl bg-[var(--md-sys-color-surface-container-low)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h3 className="text-sm sm:text-base font-montserrat font-black text-[var(--md-sys-color-on-surface)]">
              Local Data Ownership &amp; JSON Archive
            </h3>
            <p className="text-xs font-bold text-[var(--md-sys-color-on-surface-variant)]">
              Export your complete reading, play rehearsal, and vocabulary telemetry as a portable JSON file.
            </p>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap shrink-0">
            <button
              type="button"
              onClick={handleExportBackup}
              className="px-4 py-2.5 rounded-full bg-[var(--md-sys-color-surface-container-high)] hover:bg-[var(--md-sys-color-surface-container-highest)] text-[var(--md-sys-color-on-surface)] text-xs font-extrabold transition-colors cursor-pointer flex items-center gap-1.5 min-h-[40px] border-none"
            >
              <Download className="w-3.5 h-3.5 text-[var(--md-sys-color-primary)]" />
              <span>Export JSON</span>
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="px-4 py-2.5 rounded-full bg-[var(--md-sys-color-secondary)] text-[var(--md-sys-color-on-secondary)] text-xs font-extrabold hover:opacity-95 transition-opacity cursor-pointer flex items-center gap-1.5 min-h-[40px] border-none shadow-2xs"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Import JSON</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleImportFile}
              className="hidden"
            />
          </div>
        </div>

        {backupStatus && (
          <div
            className={`p-4 rounded-2xl text-xs font-extrabold flex items-center justify-between ${
              backupStatus.type === "success"
                ? "bg-[var(--md-sys-color-secondary-container)] text-[var(--md-sys-color-on-secondary-container)]"
                : "bg-[var(--md-sys-color-error-container)] text-[var(--md-sys-color-on-error-container)]"
            }`}
          >
            <span>{backupStatus.text}</span>
            <button
              type="button"
              onClick={() => setBackupStatus(null)}
              className="px-3 py-1 rounded-full bg-black/10 text-current cursor-pointer border-none"
            >
              Dismiss
            </button>
          </div>
        )}
      </main>

      <Footer />
    </div>
  );
}
