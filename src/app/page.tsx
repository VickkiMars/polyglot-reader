"use client";

import React, { useState, useEffect } from "react";
import Header from "@/components/Header";
import AudioUpdateBanner from "@/components/AudioUpdateBanner";
import Hero from "@/components/Hero";
import LessonGrid from "@/components/LessonGrid";
import Footer from "@/components/Footer";
import allStoriesData from "@/data/all_stories.json";
import { StoryCatalogItem, Language } from "@/types";

export default function HomePage() {
  const stories = allStoriesData as StoryCatalogItem[];
  const [currentLanguage, setCurrentLanguage] = useState<Language>(() => {
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem("polyglot_preferred_lang") as Language;
      if (saved === "mandarin" || saved === "japanese" || saved === "russian") {
        return saved;
      }
    }
    return "mandarin";
  });
  const [externalOpenModal, setExternalOpenModal] = useState(false);
  const [targetModalLang, setTargetModalLang] = useState<Language>("japanese");
  const [externalSelectedStory, setExternalSelectedStory] = useState<StoryCatalogItem | null>(null);
  const [externalSelectedPlayId, setExternalSelectedPlayId] = useState<string | null>(null);

  const handleLanguageChange = (lang: Language) => {
    setCurrentLanguage(lang);
    if (typeof window !== "undefined") {
      try {
        localStorage.setItem("polyglot_preferred_lang", lang);
      } catch {}
    }
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const langParam = params.get("lang") as Language | null;
    if (langParam === "mandarin" || langParam === "japanese" || langParam === "russian") {
      setCurrentLanguage(langParam);
      try {
        localStorage.setItem("polyglot_preferred_lang", langParam);
      } catch {}
    }

    const storyParam = params.get("story");
    if (storyParam) {
      const targetId = Number(storyParam);
      const found = stories.find((s) => s.id === targetId);
      if (found) {
        setExternalSelectedStory(found);
      }
    }

    const playParam = params.get("play");
    if (playParam) {
      setCurrentLanguage("japanese");
      setExternalSelectedPlayId(playParam);
    }

    if (langParam || storyParam || playParam) {
      window.history.replaceState({}, "", "/");
    }
  }, [stories]);

  const handleOpenUpdateModal = (lang: Language) => {
    setTargetModalLang(lang);
    setExternalOpenModal(true);
  };

  return (
    <div className="flex flex-col min-h-screen bg-[var(--md-sys-color-surface)] text-[var(--md-sys-color-on-surface)] transition-colors duration-200">
      <Header
        currentLanguage={currentLanguage}
        onLanguageChange={handleLanguageChange}
        externalOpenModal={externalOpenModal}
        onExternalModalHandled={() => setExternalOpenModal(false)}
        targetModalLang={targetModalLang}
      />
      <AudioUpdateBanner
        currentLanguage={currentLanguage}
        onOpenUpdateModal={handleOpenUpdateModal}
      />
      <Hero
        currentLanguage={currentLanguage}
        totalStories={stories.length}
      />
      <main className="flex-grow">
        <LessonGrid
          initialStories={stories}
          language={currentLanguage}
          externalSelectedStory={externalSelectedStory}
          onExternalStoryHandled={() => setExternalSelectedStory(null)}
          externalSelectedPlayId={externalSelectedPlayId}
          onExternalPlayHandled={() => setExternalSelectedPlayId(null)}
        />
      </main>
      <Footer />
    </div>
  );
}
