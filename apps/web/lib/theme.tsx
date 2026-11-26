'use client';
import { useEffect, useState } from 'react';

export type ThemePref = 'light' | 'dark' | 'system';

export function applyTheme(pref: ThemePref) {
  const dark = pref === 'dark' || (pref === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}

export function useTheme(): [ThemePref, (p: ThemePref) => void] {
  const [pref, setPref] = useState<ThemePref>('system');
  useEffect(() => {
    try {
      setPref((localStorage.getItem('theme') as ThemePref) || 'system');
    } catch {
      /* storage unavailable */
    }
  }, []);
  const set = (p: ThemePref) => {
    setPref(p);
    try {
      localStorage.setItem('theme', p);
    } catch {
      /* ignore */
    }
    applyTheme(p);
  };
  return [pref, set];
}

/** Inline script that runs before paint to avoid a light/dark flash. */
export const themeScript = `(function(){try{var p=localStorage.getItem('theme')||'system';var d=p==='dark'||(p==='system'&&matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.dataset.theme=d?'dark':'light';}catch(e){}})();`;
