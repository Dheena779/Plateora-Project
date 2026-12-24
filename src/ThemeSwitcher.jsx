import React, { useEffect, useState } from 'react';
import { Sun, Moon, Palette } from 'lucide-react';
import './themes.css';
import StyledSelect from './StyledSelect.jsx';

const DEFAULT_THEME = 'plateora';
export const THEME_STORAGE_KEY = 'plateora-application-theme';
export const APPLICATION_THEMES = Object.freeze([
  { id: 'plateora', label: 'Plateora' },
  { id: 'white', label: 'White' },
  { id: 'current', label: 'Current' },
  { id: 'blue-white', label: 'Blue & White' },
  { id: 'black-white', label: 'Black & White' },
  { id: 'pink', label: 'Pink' },
  { id: 'dark', label: 'Dark' },
]);

export function getSavedTheme() {
  try { const stored = window.localStorage.getItem(THEME_STORAGE_KEY); return APPLICATION_THEMES.some(theme => theme.id === stored) ? stored : DEFAULT_THEME; }
  catch { return DEFAULT_THEME; }
}

export function applyApplicationTheme(theme, persist = true) {
  const next = APPLICATION_THEMES.some(value => value.id === theme) ? theme : DEFAULT_THEME;
  if (typeof document === 'undefined') return next;
  document.documentElement.dataset.theme = next;
  document.documentElement.style.colorScheme = next === 'dark' ? 'dark' : 'light';
  if (persist) { try { window.localStorage.setItem(THEME_STORAGE_KEY, next); } catch { /* A preference can still apply for this session when storage is unavailable. */ } }
  window.dispatchEvent(new CustomEvent('plateora-theme-change', { detail: { theme: next } }));
  return next;
}

// Importing this module initializes the selected palette before React renders.
if (typeof window !== 'undefined' && typeof document !== 'undefined') applyApplicationTheme(getSavedTheme(), false);

export default function ThemeSwitcher({ className = '' }) {
  const [theme, setTheme] = useState(() => typeof window === 'undefined' ? DEFAULT_THEME : document.documentElement.dataset.theme || getSavedTheme());
  useEffect(() => {
    const changed = event => setTheme(event.detail?.theme || document.documentElement.dataset.theme || DEFAULT_THEME);
    const stored = event => { if (event.key === THEME_STORAGE_KEY || event.key === null) applyApplicationTheme(getSavedTheme(), false); };
    window.addEventListener('plateora-theme-change', changed);
    window.addEventListener('storage', stored);
    return () => { window.removeEventListener('plateora-theme-change', changed); window.removeEventListener('storage', stored); };
  }, []);
  const Icon = theme === 'dark' ? Moon : theme === 'current' ? Palette : Sun;
  return <div className={`theme-control ${className}`} title="Application theme"><StyledSelect prefix={<span className="theme-control-prefix" aria-hidden="true"><Icon size={15} /><span className="theme-control-label">Theme</span></span>} label="Application theme" value={theme} menuWidth={210} onChange={value=>setTheme(applyApplicationTheme(value))} options={APPLICATION_THEMES.map(value=>({value:value.id,label:value.label,swatch:({'plateora':'#ff7a00','white':'#ffffff','current':'#c89462','blue-white':'#2563eb','black-white':'#171717','pink':'#a12563','dark':'#172438'})[value.id]}))}/></div>;
}
