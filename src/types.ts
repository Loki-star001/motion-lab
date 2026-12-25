export interface SchemaOption {
  value: string;
  label: string;
}

export interface SchemaField {
  key: string;
  label: string;
  group: string;
  type: "text" | "number" | "range" | "color" | "select" | "upload" | "segment";
  min?: number;
  max?: number;
  step?: number;
  half?: boolean;
  options?: SchemaOption[];
  when?: { key: string; equals: string };
}

export interface BackgroundDef {
  id: string;
  label: string;
  kind: "background";
  file: string;
  line: number;
  params: Record<string, string | number>;
  schema?: SchemaField[];
}

export interface SceneDef {
  id: string;
  label: string;
  start: number;
  duration: number;
  transitionOut?: string;
}

export interface ComponentDef {
  id: string;
  sceneId: string;
  label: string;
  kind: string;
  file: string;
  line: number;
  start: number;
  duration: number;
  locked?: boolean;
  timingLocked?: boolean;
  params: Record<string, string | number>;
  schema?: SchemaField[];
}

export interface AudioDef {
  id: string;
  sceneId?: string;
  track?: string;
  label: string;
  kind: "audio";
  start: number;
  baseDuration: number;
  duration: number;
  locked?: boolean;
  timingLocked?: boolean;
  params: {
    speed: number;
    volume: number;
    muted?: boolean;
    [key: string]: string | number | boolean | undefined;
  };
  schema?: SchemaField[];
}

export interface ProjectParams {
  version: number;
  project: {
    name: string;
    compositionId: string;
    width: number;
    height: number;
    fps: number;
    duration: number;
    mediaPlayback?: boolean;
  };
  background: BackgroundDef | null;
  scenes: SceneDef[];
  components: ComponentDef[];
  audio: AudioDef[];
}

export interface IndexComponent {
  id: string;
  sceneId?: string;
  label: string;
  kind: string;
  file?: string;
  line?: number;
  start?: number;
  duration?: number;
  paramKeys: string[];
}

export interface ProjectIndex {
  generatedAt: string;
  background?: IndexComponent | null;
  components: IndexComponent[];
  audio?: IndexComponent[];
}

export type SelectedItemKind = "background" | "component" | "audio";
export type ThemeMode = "light" | "dark";

export interface SelectionRect {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RecentProject {
  path: string;
  name: string;
  kind: "html" | "video";
  openedAt: string;
  width?: number;
  height?: number;
  duration?: number;
}

export interface ProjectSummary {
  id: string;
  entryPath: string;
  directory: string;
  name: string;
  kind: "html" | "video";
  isDefault: boolean;
  isCurrent: boolean;
  missing: boolean;
  width: number;
  height: number;
  duration: number;
  fps: number;
  sceneCount: number;
  componentCount: number;
  updatedAt: string;
  openedAt: string;
  preview?: {
    bgColor?: string;
    accentColor?: string;
    headline?: string;
    subline?: string;
  };
}

export interface RenderState {
  status: "idle" | "rendering" | "done" | "error";
  percent: number | null;
  filename?: string;
  filePath?: string;
  url?: string;
  sizeMb?: number;
  error?: string;
}
