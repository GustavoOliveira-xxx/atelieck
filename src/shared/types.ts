export type Space = 'escola' | 'trabalho' | 'pessoal'
export type NoteType = 'ideia' | 'nota' | 'decisao' | 'diario'
export type IndexMode = 'completo' | 'nomes' | 'referencias'
export type EntityType = 'nota' | 'tarefa' | 'projeto' | 'arquivo'
export type StageCategory = 'inicio' | 'meio' | 'fim'

export interface Stage {
  id: string
  name: string
  cat: StageCategory
}

export interface Cover {
  pattern: 'circuito' | 'orbita' | 'laminas' | 'malha' | 'pulso' | 'escala'
  color: string
  accent: string
  icon: string
  image?: string | null
}

export interface Project {
  id: string
  name: string
  space: Space
  description: string
  parentId: string | null
  tags: string[]
  cover: Cover
  archived: boolean
  folder: string | null
  folderOk: boolean
  repo: string | null
  url: string | null
  lastUrl: string | null
  lastTitle: string | null
  mode: IndexMode
  excluded: string[]
  stages: Stage[]
  importance: number
  demo: boolean
  syncedAt: number | null
  createdAt: number
  updatedAt: number
  openTasks: number
  lastDecision: { id: string; title: string; updatedAt: number } | null
}

export interface LinkView {
  id: string
  type: EntityType
  ref: string
  title: string
  relation: string
  direction: 'saida' | 'entrada'
  origin: 'painel' | 'texto'
  available: boolean
}

export interface Attachment {
  id: string
  ownerType: 'nota' | 'tarefa' | 'projeto' | null
  ownerId: string | null
  name: string
  mime: string
  tags: string[]
  sourceUrl: string | null
  createdAt: number
}

export interface Note {
  id: string
  type: NoteType
  title: string
  doc: unknown
  text: string
  projectId: string | null
  day: string | null
  createdAt: number
  updatedAt: number
}

export interface NoteDetail extends Note {
  links: LinkView[]
  attachments: Attachment[]
}

export interface NoteInput {
  id?: string
  type: NoteType
  title: string
  doc: unknown
  text: string
  projectId: string | null
  day?: string | null
  inline?: { type: EntityType; ref: string }[]
}

export interface Task {
  id: string
  projectId: string | null
  parentId: string | null
  title: string
  detail: string
  stage: string
  cat: StageCategory
  priority: number
  minutes: number | null
  due: string | null
  remindAt: number | null
  url: string | null
  position: number
  doneAt: number | null
  createdAt: number
  updatedAt: number
  subtasks: Task[]
  attachments: Attachment[]
}

export type TaskInput = Partial<
  Pick<Task, 'id' | 'projectId' | 'parentId' | 'title' | 'detail' | 'stage' | 'priority' | 'minutes' | 'due' | 'remindAt' | 'url'>
>

export interface FileRef {
  id: string
  projectId: string | null
  path: string
  name: string
  available: boolean
}

export type SearchKind = 'nota' | 'decisao' | 'diario' | 'ideia' | 'tarefa' | 'projeto' | 'arquivo' | 'anexo' | 'commit' | 'issue' | 'release'

export interface SearchQuery {
  text: string
  kinds?: SearchKind[]
  projectId?: string | null
  due?: 'vencidas' | 'hoje' | 'semana' | null
  progress?: StageCategory | null
  limit?: number
}

export interface SearchHit {
  kind: SearchKind
  ref: string
  title: string
  path: string
  snippet: string
  projectId: string | null
  projectName: string | null
  state: 'ok' | 'desatualizado' | 'indisponivel'
  extra: string | null
}

export interface GraphNode {
  id: string
  type: EntityType
  ref: string
  title: string
  sub: string
  projectId: string | null
}

export interface GraphEdge {
  id: string
  from: string
  to: string
  relation: string
  structural: boolean
}

export interface Suggestion {
  projectId: string
  projectName: string
  taskId: string | null
  taskTitle: string | null
  reason: string
}

export interface ImportCandidate {
  path: string
  name: string
  markers: string[]
  remote: string | null
  status: 'novo' | 'cadastrado' | 'reconectar' | 'ambiguo'
  matches: { id: string; name: string }[]
}

export interface ImportChoice {
  path: string
  name: string
  space: Space
  mode: IndexMode
  projectId: string | null
}

export interface Card {
  id: string
  type: 'projeto' | 'retomada' | 'captura' | 'entrada' | 'prazos' | 'decisoes' | 'busca'
  ref?: string
  x: number
  y: number
  w: number
  h: number
}

export interface Settings {
  gold: string
  cyan: string
  background: 'grafite' | 'abismo' | 'forja' | 'ametista'
  backgroundImage: string | null
  density: 'compacta' | 'normal' | 'ampla'
  textScale: number
  motion: 'sistema' | 'completo' | 'reduzido'
  motionIntensity: number
  effects: 'altos' | 'moderados' | 'minimos'
  quality: 'auto' | 'alta' | 'media' | 'baixa' | 'fixa'
  characterVisible: boolean
  characterMotion: 'completa' | 'discreta' | 'parada'
  characterFinish: 'original' | 'aco' | 'obsidiana'
  shortcut: string
  autoStart: boolean
  closeToTray: boolean
  ide: 'vscode' | 'cursor' | 'personalizada'
  idePath: string
  roots: string[]
  globalExcluded: string[]
  cards: Card[] | null
}

export interface BrowserTab {
  id: string
  projectId: string | null
  url: string
  title: string
  loading: boolean
  canBack: boolean
  canForward: boolean
  error: string | null
}

export interface GitCommit {
  hash: string
  author: string
  date: string
  subject: string
}

export interface GithubItem {
  id: string
  kind: 'commit' | 'issue' | 'release'
  number: string
  title: string
  state: string
  author: string
  date: string
  url: string
}

export interface IndexStatus {
  running: boolean
  project: string | null
  done: number
  queued: number
  error: string | null
}

export interface FilePreview {
  id: string
  source: 'referencia' | 'indice'
  name: string
  path: string
  kind: 'imagem' | 'pdf' | 'texto' | 'html' | 'outro'
  url: string | null
  text: string | null
  available: boolean
  projectId: string | null
}

export const DEFAULT_STAGES: Stage[] = [
  { id: 'a-fazer', name: 'A fazer', cat: 'inicio' },
  { id: 'andamento', name: 'Em andamento', cat: 'meio' },
  { id: 'concluido', name: 'Concluído', cat: 'fim' }
]

export const DEFAULT_SETTINGS: Settings = {
  gold: '#f2b632',
  cyan: '#2fd0f5',
  background: 'grafite',
  backgroundImage: null,
  density: 'normal',
  textScale: 1,
  motion: 'sistema',
  motionIntensity: 1,
  effects: 'moderados',
  quality: 'auto',
  characterVisible: true,
  characterMotion: 'completa',
  characterFinish: 'original',
  shortcut: 'Control+Alt+Space',
  autoStart: false,
  closeToTray: true,
  ide: 'vscode',
  idePath: '',
  roots: [],
  globalExcluded: [],
  cards: null
}
