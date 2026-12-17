import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Telemetry } from '../telemetry/types';
import type { UnitSystem } from '../lib/units';

export type ViewMode = 'hud' | 'split' | 'map' | 'chase' | 'clean';
export type WidgetId = 'speed' | 'altitude' | 'gmeter' | 'heading' | 'minimap' | 'clock' | 'coords' | 'horizon' | 'distance' | 'profile';
export type MapStyleId = 'dark' | 'light' | 'voyager' | 'satellite' | 'topo' | 'osm';
export type TrackColor = 'solid' | 'speed' | 'elevation' | 'grade';
export type GraphChannel = 'speed' | 'elevation' | 'gforce';

export interface LoadedFile {
  id: string;
  file: File;
  url: string;
  status: 'reading' | 'ready' | 'error';
  phase: string;
  progress: number;
  telemetry: Telemetry | null;
  error?: string;
}

export const ACCENTS = ['#D4FF3A', '#3EE6FF', '#FF3D71', '#FFC21A', '#F2F2EE'] as const;

export const HUD_PRESETS: Record<string, { label: string; widgets: WidgetId[] }> = {
  drive: { label: 'Drive', widgets: ['speed', 'gmeter', 'heading', 'minimap', 'clock', 'distance'] },
  ride: { label: 'Ride', widgets: ['speed', 'altitude', 'profile', 'minimap', 'distance', 'horizon'] },
  minimal: { label: 'Minimal', widgets: ['speed', 'minimap'] },
  everything: {
    label: 'Everything',
    widgets: ['speed', 'altitude', 'gmeter', 'heading', 'minimap', 'clock', 'coords', 'horizon', 'distance', 'profile'],
  },
};

interface Settings {
  view: ViewMode;
  units: UnitSystem;
  widgets: Record<WidgetId, boolean>;
  mapStyle: MapStyleId;
  trackColor: TrackColor;
  accent: string;
  hudScale: number;
  headingUp: boolean;
  follow: boolean;
  terrain: number;
  utc: boolean;
  graph: GraphChannel;
  inspector: boolean;
}

interface AppState extends Settings {
  files: LoadedFile[];
  activeId: string | null;
  set: (patch: Partial<Settings>) => void;
  toggleWidget: (w: WidgetId) => void;
  applyPreset: (key: string) => void;
  addFiles: (files: LoadedFile[]) => void;
  updateFile: (id: string, patch: Partial<LoadedFile>) => void;
  removeFile: (id: string) => void;
  setActive: (id: string) => void;
}

const allWidgets = (on: WidgetId[]): Record<WidgetId, boolean> => {
  const ids: WidgetId[] = ['speed', 'altitude', 'gmeter', 'heading', 'minimap', 'clock', 'coords', 'horizon', 'distance', 'profile'];
  return Object.fromEntries(ids.map((id) => [id, on.includes(id)])) as Record<WidgetId, boolean>;
};

export const useApp = create<AppState>()(
  persist(
    (set) => ({
      view: 'hud',
      units: typeof navigator !== 'undefined' && /^en-(US|LR|MM)/.test(navigator.language) ? 'imperial' : 'metric',
      widgets: allWidgets(['speed', 'altitude', 'gmeter', 'heading', 'minimap', 'clock', 'distance', 'profile', 'horizon']),
      mapStyle: 'dark',
      trackColor: 'speed',
      accent: ACCENTS[0],
      hudScale: 1,
      headingUp: false,
      follow: true,
      terrain: 1.3,
      utc: false,
      graph: 'speed',
      inspector: true,
      files: [],
      activeId: null,
      set: (patch) => set(patch),
      toggleWidget: (w) => set((s) => ({ widgets: { ...s.widgets, [w]: !s.widgets[w] } })),
      applyPreset: (key) => set({ widgets: allWidgets(HUD_PRESETS[key]?.widgets ?? []) }),
      addFiles: (files) => set((s) => ({ files: [...s.files, ...files], activeId: s.activeId ?? files[0]?.id ?? null })),
      updateFile: (id, patch) => set((s) => ({ files: s.files.map((f) => (f.id === id ? { ...f, ...patch } : f)) })),
      removeFile: (id) =>
        set((s) => {
          const f = s.files.find((x) => x.id === id);
          if (f) URL.revokeObjectURL(f.url);
          const files = s.files.filter((x) => x.id !== id);
          return { files, activeId: s.activeId === id ? (files[0]?.id ?? null) : s.activeId };
        }),
      setActive: (id) => set({ activeId: id }),
    }),
    {
      name: 'trace-settings-v1',
      partialize: (s) => ({
        view: s.view,
        units: s.units,
        widgets: s.widgets,
        mapStyle: s.mapStyle,
        trackColor: s.trackColor,
        accent: s.accent,
        hudScale: s.hudScale,
        headingUp: s.headingUp,
        follow: s.follow,
        terrain: s.terrain,
        utc: s.utc,
        graph: s.graph,
        inspector: s.inspector,
      }),
    },
  ),
);

export const useActiveFile = () => useApp((s) => s.files.find((f) => f.id === s.activeId) ?? null);
export const useTelemetry = () => useApp((s) => s.files.find((f) => f.id === s.activeId)?.telemetry ?? null);
