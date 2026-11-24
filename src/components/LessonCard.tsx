"use client";

import React from "react";
import { Headphones, BookOpen, Check, Clock } from "lucide-react";
import { StoryCatalogItem, StoryProgressRecord, Language } from "@/types";

interface LessonCardProps {
  story: StoryCatalogItem;
  language: Language;
  onSelect: (story: StoryCatalogItem) => void;
  progress?: StoryProgressRecord;
}

export default function LessonCard({ story, language, onSelect, progress }: LessonCardProps) {
  const isMandarin = language === "mandarin";
  const isJapanese = language === "japanese";
  const isRussian = language === "russian";

  const isCompleted = progress?.status === "completed";
  const isInProgress = progress?.status === "in_progress";
  const completionPct = isCompleted
    ? 100
    : isInProgress
    ? Math.min(99, Math.max(5, progress?.completionPercentage || 5))
    : 0;

  const displayTitle = isMandarin
    ? story.title
    : isJapanese
    ? story.japanese?.title || story.title
    : story.russian?.title || story.title;

  const secondaryTitle = isMandarin
    ? story.mandarin.character_preview
    : isJapanese
    ? story.title
    : story.russian?.character_preview || story.title;

  const previewReading = isMandarin
    ? story.mandarin.pinyin_preview
    : isJapanese
    ? story.japanese?.reading_preview
    : story.russian?.reading_preview;

  const vocabCount = isMandarin
    ? story.mandarin.vocab_count
    : isJapanese
    ? story.japanese?.vocab_count || 0
    : story.russian?.vocab_count || 0;

  const levelBadge = isMandarin
    ? story.hsk
    : isJapanese
    ? `JLPT ${story.jlpt}`
    : story.torfl
    ? `ТРКИ ${story.torfl}`
    : story.level;

  return (
    <article
      onClick={() => onSelect(story)}
      className="group bg-[var(--md-sys-color-surface-container-lowest)] rounded-2xl border border-[var(--md-sys-color-outline-variant)]/60 overflow-hidden transition-all duration-200 hover:border-[var(--md-sys-color-primary)]/60 hover:shadow-md hover:bg-[var(--md-sys-color-surface-container-low)] flex flex-col h-full cursor-pointer active:scale-[0.99]"
    >
      {/* Stylized Typographic Banner */}
      <div
        className="relative w-full aspect-video min-h-[145px] sm:min-h-[175px] overflow-hidden bg-gradient-to-br from-[var(--md-sys-color-surface-container-high)] to-[var(--md-sys-color-surface-container-lowest)] flex flex-col items-center justify-center p-4 sm:p-6 text-center select-none shrink-0"
      >
        {/* Subtle background seal watermarking */}
        <span className={`absolute -right-4 -bottom-4 text-6xl sm:text-7xl font-bold text-[var(--md-sys-color-primary)]/5 pointer-events-none ${isRussian ? 'font-montserrat' : 'font-cjk'}`}>
          {isMandarin ? "汉语" : isJapanese ? "日本語" : "Русский"}
        </span>
        <span className={`text-lg sm:text-2xl font-bold text-[var(--md-sys-color-on-surface)] tracking-wide line-clamp-1 ${isRussian ? 'font-montserrat' : 'font-cjk'}`}>
          {isMandarin
            ? story.mandarin.character_preview.slice(0, 8)
            : isJapanese
            ? story.japanese?.title
            : story.russian?.title || story.title}
        </span>
        <span className="text-xs text-[var(--md-sys-color-on-surface-variant)] mt-1.5 font-roboto italic line-clamp-1">
          {story.title}
        </span>

        {/* Audio Narration Pill Badge */}
        <div className="absolute top-2.5 right-2.5 sm:top-3 sm:right-3 bg-black/60 backdrop-blur-xs text-white px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-full text-[11px] sm:text-xs font-medium flex items-center gap-1.5 shadow-xs">
          <Headphones className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[var(--md-sys-color-tertiary-container)]" />
          <span className="text-[10px] sm:text-[11px]">Audio</span>
        </div>

        {/* Level Tag & Reading Progress Badge (Top Left) */}
        <div className="absolute top-2.5 left-2.5 sm:top-3 sm:left-3 flex items-center gap-1.5 flex-wrap">
          <span className="inline-flex items-center px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-full text-[11px] sm:text-xs font-semibold bg-[var(--md-sys-color-primary-container)] text-[var(--md-sys-color-on-primary-container)] shadow-xs">
            {levelBadge}
          </span>
          {isCompleted && (
            <span className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-full text-[11px] sm:text-xs font-semibold bg-[var(--md-sys-color-secondary)] text-[var(--md-sys-color-on-secondary)] shadow-xs">
              <Check className="w-3 h-3" />
              <span>Completed</span>
            </span>
          )}
          {isInProgress && (
            <span className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-full text-[11px] sm:text-xs font-semibold bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] shadow-xs">
              <Clock className="w-3 h-3" />
              <span>In Progress · {completionPct}%</span>
            </span>
          )}
        </div>

        {/* Bottom Progress Bar Indicator */}
        {(isCompleted || isInProgress) && (
          <div className="absolute bottom-0 left-0 right-0 h-1.5 bg-[var(--md-sys-color-surface-container-highest)] overflow-hidden">
            <div
              className={`h-full transition-all duration-300 ${
                isCompleted
                  ? "bg-[var(--md-sys-color-secondary)]"
                  : "bg-[var(--md-sys-color-primary)]"
              }`}
              style={{ width: `${completionPct}%` }}
            />
          </div>
        )}
      </div>

      {/* Card Content */}
      <div className="p-4 sm:p-5 flex flex-col flex-grow justify-between gap-3 sm:gap-4">
        <div>
          {/* Main Title */}
          <h3 className="font-montserrat font-semibold text-base sm:text-lg text-[var(--md-sys-color-on-surface)] group-hover:text-[var(--md-sys-color-primary)] transition-colors leading-snug line-clamp-1">
            {displayTitle}
          </h3>

          {/* Secondary Title / Preview */}
          <p className={`mt-1 text-sm text-[var(--md-sys-color-primary)] line-clamp-1 font-medium ${isRussian ? 'font-montserrat' : 'font-cjk'}`}>
            {secondaryTitle}
          </p>

          {/* Phonetic / Reading Preview */}
          {previewReading && (
            <p className="mt-1 text-xs text-[var(--md-sys-color-on-surface-variant)] line-clamp-1 italic font-roboto">
              {previewReading}
            </p>
          )}
        </div>

        {/* Card Footer: Metadata and Action Button */}
        <div className="pt-3 border-t border-[var(--md-sys-color-outline-variant)]/40 flex items-center justify-between text-xs text-[var(--md-sys-color-on-surface-variant)]">
          <div className="flex items-center gap-2">
            <span className="text-[var(--md-sys-color-on-surface-variant)] font-medium">
              {vocabCount} words
            </span>
            <span>•</span>
            <span className="text-[var(--md-sys-color-on-surface-variant)]">
              {story.level}
            </span>
          </div>

          {/* Read / Continue / Review Button */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onSelect(story);
            }}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all cursor-pointer min-h-[36px] border-none ${
              isCompleted
                ? "bg-[var(--md-sys-color-secondary)] text-[var(--md-sys-color-on-secondary)] hover:opacity-95 shadow-2xs"
                : isInProgress
                ? "bg-[var(--md-sys-color-primary)] text-[var(--md-sys-color-on-primary)] hover:opacity-95 shadow-2xs"
                : "bg-[var(--md-sys-color-surface-container-high)] text-[var(--md-sys-color-primary)] hover:bg-[var(--md-sys-color-primary)] hover:text-[var(--md-sys-color-on-primary)]"
            }`}
          >
            {isCompleted ? (
              <>
                <Check className="w-3.5 h-3.5" />
                <span>Review</span>
              </>
            ) : (
              <>
                <BookOpen className="w-3.5 h-3.5" />
                <span>{isInProgress ? "Continue" : "Read"}</span>
              </>
            )}
          </button>
        </div>
      </div>
    </article>
  );
}
