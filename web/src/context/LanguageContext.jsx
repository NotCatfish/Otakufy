"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import enTranslations from "../i18n/en.json";

const LanguageContext = createContext({
  lang: "en",
  setLang: () => {},
  toggleLang: () => {},
  t: (key, fallback) => key || fallback || "",
});

const TRANSLATION_CACHE = {
  en: enTranslations,
  ja: null,
};

async function loadJapaneseTranslations() {
  if (!TRANSLATION_CACHE.ja) {
    const mod = await import("../i18n/ja.json");
    TRANSLATION_CACHE.ja = mod.default || mod;
  }
  return TRANSLATION_CACHE.ja;
}

export function LanguageProvider({ children }) {
  const [lang, setLangState] = useState(() => {
    if (typeof window !== "undefined") {
      try {
        const saved = localStorage.getItem("app_lang");
        if (saved === "ja" || saved === "en") return saved;
      } catch {}
    }
    return "en";
  });
  const [jaDict, setJaDict] = useState(() => TRANSLATION_CACHE.ja);

  useEffect(() => {
    document.documentElement.setAttribute("lang", lang);
    if (lang === "ja" && !jaDict) {
      let active = true;
      loadJapaneseTranslations().then((dict) => {
        if (active) setJaDict(dict);
      });
      return () => {
        active = false;
      };
    }
  }, [lang, jaDict]);

  const setLang = useCallback((newLang) => {
    setLangState(newLang);
    try {
      localStorage.setItem("app_lang", newLang);
    } catch {}
    document.documentElement.setAttribute("lang", newLang);
    if (newLang === "ja" && !TRANSLATION_CACHE.ja) {
      loadJapaneseTranslations().then((dict) => setJaDict(dict));
    }
  }, []);

  const toggleLang = useCallback(() => {
    setLang(lang === "en" ? "ja" : "en");
  }, [lang, setLang]);

  const t = useCallback(
    (key) => {
      if (!key) return "";
      if (lang === "ja" && jaDict?.[key] !== undefined) {
        return jaDict[key];
      }
      return enTranslations[key] || key;
    },
    [lang, jaDict]
  );

  const value = useMemo(
    () => ({ lang, setLang, toggleLang, t }),
    [lang, setLang, toggleLang, t]
  );

  return (
    <LanguageContext.Provider value={value}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage() {
  return useContext(LanguageContext);
}
