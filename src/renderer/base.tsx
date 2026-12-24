import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ButtonHTMLAttributes, type ReactNode } from 'react'
import type { Api } from '../main/index'
import { DEFAULT_SETTINGS, type Project, type Settings, type Space, type Task } from '../shared/types'
import type { Scene } from './cena/cena'

type Remote = { [K in keyof Api]: (...args: Parameters<Api[K]>) => Promise<Awaited<ReturnType<Api[K]>>> }

declare global {
  interface Window {
    ck: {
      call: (method: string, args: unknown[]) => Promise<{ ok: true; value: unknown } | { ok: false; error: string }>
      on: (channel: string, listener: (payload: any) => void) => () => void
      pathOf: (file: File) => string
    }
    atelie: { scene: Scene | null; nav: typeof nav }
  }
}

export const api = new Proxy({} as Remote, {
  get: (_target, method: string) => async (...args: unknown[]) => {
    const result = await window.ck.call(method, args)
    if (!result.ok) throw new Error(result.error)
    return result.value
  }
})

function store<T>(initial: T) {
  let value = initial
  const listeners = new Set<() => void>()
  return {
    get: () => value,
    set: (next: T) => {
      value = next
      listeners.forEach((listener) => listener())
    },
    use: () => useSyncExternalStore((listener) => (listeners.add(listener), () => listeners.delete(listener)), () => value)
  }
}

export const settingsStore = store<Settings>(DEFAULT_SETTINGS)
export const sceneStore = store<Scene | null>(null)
export const overlays = store(0)
const version = store(0)
const toasts = store<{ id: number; text: string; kind: 'erro' | 'ok'; action?: { label: string; run: () => void } }[]>([])

export function listen() {
  window.ck.on('dados', () => version.set(version.get() + 1))
  window.ck.on('ajustes', (settings) => settingsStore.set(settings))
  window.ck.on('aviso', (text) => toast(text, 'erro'))
}

let toastId = 0
export function toast(text: string, kind: 'erro' | 'ok' = 'ok', action?: { label: string; run: () => void }) {
  const id = ++toastId
  toasts.set([...toasts.get().slice(-2), { id, text, kind, action }])
  setTimeout(() => toasts.set(toasts.get().filter((item) => item.id !== id)), kind === 'erro' ? 9000 : 4500)
}

export function message(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

export async function attempt<T>(work: () => Promise<T>, done?: string, again?: () => void): Promise<T | undefined> {
  try {
    const value = await work()
    if (done) toast(done)
    return value
  } catch (error) {
    toast(message(error), 'erro', { label: 'Tentar novamente', run: again ?? (() => void attempt(work, done)) })
    return undefined
  }
}

export function useData<T>(load: () => Promise<T>, deps: unknown[]): { data: T | undefined; error: string | null; reload: () => void } {
  const current = version.use()
  const [state, setState] = useState<{ data: T | undefined; error: string | null }>({ data: undefined, error: null })
  const [nonce, setNonce] = useState(0)
  const key = JSON.stringify(deps)
  const last = useRef(key)
  useEffect(() => {
    let alive = true
    if (last.current !== key) {
      last.current = key
      setState({ data: undefined, error: null })
    }
    load().then(
      (data) => alive && setState({ data, error: null }),
      (error) => alive && setState((old) => ({ data: old.data, error: message(error) }))
    )
    return () => {
      alive = false
    }
  }, [current, nonce, key])
  return { ...state, reload: useCallback(() => setNonce((n) => n + 1), []) }
}

export type Route = 'painel' | 'projetos' | 'projeto' | 'notas' | 'nota' | 'tarefas' | 'mapa' | 'busca' | 'navegador' | 'dia' | 'ajustes'

export interface Entry {
  key: number
  to: Route
  id?: string
  state: Record<string, unknown>
  scroll: number
  focus: string | null
}

const route = store<{ stack: Entry[]; index: number }>({ stack: [{ key: 1, to: 'painel', state: {}, scroll: 0, focus: null }], index: 0 })
const leaving = new Set<() => Promise<void> | void>()

function remember() {
  const { stack, index } = route.get()
  const entry = stack[index]
  entry.scroll = document.querySelector('[data-rolagem]')?.scrollTop ?? 0
  entry.focus = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('[data-foco]')?.dataset.foco ?? null
}

export const nav = {
  use: () => {
    const { stack, index } = route.use()
    return stack[index]
  },
  current: () => route.get().stack[route.get().index],
  canBack: () => route.get().index > 0,
  go(to: Route, id?: string, state: Record<string, unknown> = {}) {
    const { stack, index } = route.get()
    const now = stack[index]
    if (now.to === to && now.id === id) {
      if (Object.keys(state).length) route.set({ stack: stack.map((entry, i) => (i === index ? { ...entry, state: { ...entry.state, ...state } } : entry)), index })
      return
    }
    remember()
    leaving.forEach((fn) => void fn())
    const next = [...stack.slice(0, index + 1), { key: now.key + stack.length + 1, to, id, state, scroll: 0, focus: null }].slice(-60)
    route.set({ stack: next, index: next.length - 1 })
  },
  move(step: 1 | -1) {
    const { stack, index } = route.get()
    if (!stack[index + step]) return
    remember()
    leaving.forEach((fn) => void fn())
    route.set({ stack, index: index + step })
  },
  back: () => nav.move(-1),
  state<T>(name: string, fallback: T): [T, (value: T) => void] {
    const entry = nav.current()
    return [(entry.state[name] as T) ?? fallback, (value) => (entry.state[name] = value)]
  },
  onLeave(fn: () => Promise<void> | void) {
    leaving.add(fn)
    return () => void leaving.delete(fn)
  }
}

export function useEntryState<T>(name: string, fallback: T): [T, (value: T) => void] {
  const entry = nav.use()
  const [value, setValue] = useState<T>(() => (entry.state[name] as T) ?? fallback)
  useEffect(() => {
    if (entry.state[name] !== undefined) setValue(entry.state[name] as T)
  }, [entry])
  return [value, (next) => ((entry.state[name] = next), setValue(next))]
}

const paths: Record<string, string> = {
  painel: 'M4 4h7v9H4zM13 4h7v5h-7zM13 11h7v9h-7zM4 15h7v5H4z',
  projetos: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM12 3v4.5M12 16.5V21M3 12h4.5M16.5 12H21',
  notas: 'M6 3h9l4 4v14H6zM14 3v5h5M9 12h7M9 16h5',
  tarefas: 'M4 5h16M4 12h16M4 19h16M8 3v4M14 10v4M18 17v4',
  mapa: 'M6 8a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM18 13a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM8 21a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM8.2 6.6l7.4 3M7 8l1 8M10.2 17.2l6-5',
  busca: 'M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.5 15.5L21 21',
  navegador: 'M3 5h18v14H3zM3 9h18M6 7h.01M8.5 7h.01',
  ajustes: 'M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM12 2v3.5M12 18.5V22M2 12h3.5M18.5 12H22M5 5l2.4 2.4M16.6 16.6L19 19M5 19l2.4-2.4M16.6 7.4L19 5',
  mais: 'M12 5v14M5 12h14', fechar: 'M6 6l12 12M18 6L6 18', voltar: 'M14 5l-7 7 7 7M7 12h13', avancar: 'M10 5l7 7-7 7M17 12H4',
  recarregar: 'M19 8a8 8 0 1 0 1 6M20 3v5h-5', captura: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  arquivo: 'M6 3h8l4 4v14H6zM14 3v4h4', pasta: 'M3 6h6l2 2h10v11H3z', abrir: 'M10 5H5v14h14v-5M14 4h6v6M20 4l-9 9', vinculo: 'M9 15l6-6M8 11l-2 2a3.5 3.5 0 0 0 5 5l2-2M16 13l2-2a3.5 3.5 0 0 0-5-5l-2 2',
  lixeira: 'M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6', relogio: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4.5l3 2', diario: 'M5 4h14v16H5zM9 4v16M12 9h4M12 13h4',
  codigo: 'M9 7l-5 5 5 5M15 7l5 5-5 5', imagem: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01', marca: 'M5 12l5 5L20 6', arquivar: 'M4 5h16v4H4zM6 9v11h12V9M10 13h4', raio: 'M13 2L5 14h6l-1 8 8-12h-6z',
  calendario: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4', subir: 'M12 19V6M6 11l6-6 6 6', mover: 'M12 3v18M3 12h18M12 3l-2 2M12 3l2 2M12 21l-2-2M12 21l2-2M3 12l2-2M3 12l2 2M21 12l-2-2M21 12l-2 2'
}

export function Icon({ name, size = 18 }: { name: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  )
}

export function Button({ icon, kind = 'normal', children, label, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { icon?: string; kind?: 'normal' | 'forte' | 'leve' | 'perigo'; label?: string }) {
  return (
    <button type="button" aria-label={label} title={label} {...rest} className={`botao ${kind} ${children ? '' : 'so-icone'} ${className}`}>
      {icon && <Icon name={icon} size={16} />}
      {children}
    </button>
  )
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    ref.current?.showModal()
    overlays.set(overlays.get() + 1)
    return () => {
      overlays.set(overlays.get() - 1)
      before?.focus?.()
    }
  }, [])
  return (
    <dialog ref={ref} className={`modal ${wide ? 'largo' : ''}`} aria-label={title} onCancel={(event) => (event.preventDefault(), onClose())} onMouseDown={(event) => event.target === ref.current && onClose()}>
      <div className="modal-corpo">
        <header>
          <h2>{title}</h2>
          <Button icon="fechar" kind="leve" label="Fechar" onClick={onClose} />
        </header>
        {children}
      </div>
    </dialog>
  )
}

export interface MenuItem {
  label: string
  icon: string
  run: () => void
  danger?: boolean
}

const menuStore = store<{ x: number; y: number; items: MenuItem[] } | null>(null)

export function openMenu(event: { clientX: number; clientY: number; preventDefault: () => void; currentTarget: EventTarget }, items: MenuItem[]) {
  event.preventDefault()
  const box = (event.currentTarget as HTMLElement).getBoundingClientRect()
  menuStore.set({ x: event.clientX || box.left + 12, y: event.clientY || box.bottom, items })
}

export function ContextMenu() {
  const menu = menuStore.use()
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!menu) return
    const before = document.activeElement as HTMLElement | null
    ref.current?.querySelector('button')?.focus()
    const close = () => menuStore.set(null)
    const outside = (event: Event) => !ref.current?.contains(event.target as Node) && close()
    window.addEventListener('pointerdown', outside)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('pointerdown', outside)
      window.removeEventListener('blur', close)
      before?.focus?.()
    }
  }, [menu])
  if (!menu) return null
  const key = (event: React.KeyboardEvent) => {
    const buttons = [...ref.current!.querySelectorAll('button')]
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
    if (event.key === 'Escape' || event.key === 'Tab') menuStore.set(null)
    if (event.key === 'ArrowDown') buttons[(index + 1) % buttons.length].focus()
    if (event.key === 'ArrowUp') buttons[(index + buttons.length - 1) % buttons.length].focus()
    if (['Escape', 'ArrowDown', 'ArrowUp', 'Tab'].includes(event.key)) (event.preventDefault(), event.stopPropagation())
  }
  return (
    <div ref={ref} className="menu cantoneiras" role="menu" onKeyDown={key} style={{ left: Math.min(menu.x, innerWidth - 250), top: Math.min(menu.y, innerHeight - menu.items.length * 38 - 24) }}>
      {menu.items.map((item) => (
        <button key={item.label} role="menuitem" className={item.danger ? 'perigo' : ''} onClick={() => (menuStore.set(null), item.run())}>
          <Icon name={item.icon} size={16} />
          {item.label}
        </button>
      ))}
    </div>
  )
}

export function Toasts() {
  const list = toasts.use()
  return (
    <div className="avisos" role="status" aria-live="polite">
      {list.map((item) => (
        <div key={item.id} className={`aviso ${item.kind}`} role={item.kind === 'erro' ? 'alert' : undefined}>
          <Icon name={item.kind === 'erro' ? 'fechar' : 'marca'} size={16} />
          <span>{item.text}</span>
          {item.action && (
            <button onClick={() => (toasts.set(toasts.get().filter((t) => t.id !== item.id)), item.action!.run())}>{item.action.label}</button>
          )}
        </div>
      ))}
    </div>
  )
}

export function Panel({ title, sub, actions, children, className = '', size = 'normal' }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; size?: 'normal' | 'largo' | 'cheio' }) {
  const entry = nav.use()
  const body = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!entry.scroll && !entry.focus) return
    let tries = 0
    const timer = setInterval(() => {
      const element = body.current
      const focus = entry.focus && document.querySelector<HTMLElement>(`[data-foco="${CSS.escape(entry.focus)}"]`)
      if (element && element.scrollHeight >= entry.scroll + element.clientHeight) element.scrollTop = entry.scroll
      if (focus) {
        ;(focus.matches('button, input, a, textarea, select, [tabindex]') ? focus : focus.querySelector<HTMLElement>('button, a, input'))?.focus({ preventScroll: true })
      }
      if (++tries > 12 || ((!entry.focus || focus) && element && Math.abs(element.scrollTop - entry.scroll) < 2)) clearInterval(timer)
    }, 40)
    return () => clearInterval(timer)
  }, [entry.key])
  return (
    <section className={`painel lamina ${size} ${className}`} data-painel>
      <header className="painel-topo">
        <div>
          <h1>{title}</h1>
          {sub && <p>{sub}</p>}
        </div>
        {actions && <div className="acoes">{actions}</div>}
      </header>
      <div className="painel-corpo" ref={body} data-rolagem>
        {children}
      </div>
    </section>
  )
}

export function Loading() {
  return (
    <div className="carregando" role="status">
      <span className="engrenagem" />
      Carregando
    </div>
  )
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="vazio">
      <strong>{title}</strong>
      {children && <p>{children}</p>}
      {action}
    </div>
  )
}

export function Failure({ text, retry }: { text: string; retry: () => void }) {
  return (
    <div className="falha" role="alert">
      <span>{text}</span>
      <Button onClick={retry}>Tentar novamente</Button>
    </div>
  )
}

export function TagInput({ value, onChange, label }: { value: string[]; onChange: (tags: string[]) => void; label: string }) {
  const [text, setText] = useState(value.join(', '))
  const key = value.join(', ')
  useEffect(() => setText(key), [key])
  const commit = () => {
    const tags = [...new Set(text.split(',').map((tag) => tag.trim()).filter(Boolean))]
    if (tags.join(', ') !== key) onChange(tags)
  }
  return <input aria-label={label} value={text} placeholder="etiquetas separadas por vírgula" onChange={(event) => setText(event.target.value)} onBlur={commit} onKeyDown={(event) => event.key === 'Enter' && commit()} />
}

export const SPACES: Record<Space, string> = { escola: 'Escola/TCC', trabalho: 'Estágio/Trabalho', pessoal: 'Pessoal' }
export const NOTE_TYPES = { ideia: 'Ideia', nota: 'Nota', decisao: 'Decisão', diario: 'Registro do dia' } as const
export const PRIORITIES = ['Sem importância definida', 'Baixa', 'Média', 'Alta']

export function today(offset = 0) {
  const date = new Date()
  date.setDate(date.getDate() + offset)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export function dayLabel(day: string) {
  if (day === today()) return 'hoje'
  if (day === today(1)) return 'amanhã'
  if (day === today(-1)) return 'ontem'
  const [y, m, d] = day.split('-')
  return y === today().slice(0, 4) ? `${d}/${m}` : `${d}/${m}/${y}`
}

export function when(time: number) {
  const minutes = Math.round((Date.now() - time) / 60000)
  if (minutes < 1) return 'agora'
  if (minutes < 60) return `há ${minutes} min`
  if (minutes < 60 * 12) return `há ${Math.round(minutes / 60)} h`
  const date = new Date(time)
  return dayLabel(`${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`)
}

export function Due({ task }: { task: Pick<Task, 'due' | 'cat'> }) {
  if (!task.due) return null
  const late = task.cat !== 'fim' && task.due < today()
  return (
    <span className={`prazo ${late ? 'atrasado' : task.due <= today(1) && task.cat !== 'fim' ? 'perto' : ''}`}>
      <Icon name="calendario" size={13} />
      {late ? 'venceu ' : ''}
      {dayLabel(task.due)}
    </span>
  )
}

export function projectMenu(project: Project): MenuItem[] {
  return [
    { label: 'Abrir projeto', icon: 'abrir', run: () => nav.go('projeto', project.id) },
    { label: 'Registrar o dia', icon: 'diario', run: () => nav.go('dia', project.id) },
    { label: 'Ver no mapa', icon: 'mapa', run: () => nav.go('mapa', `projeto:${project.id}`) },
    ...(project.folder
      ? [
          { label: 'Abrir na IDE', icon: 'codigo', run: () => void attempt(() => api.openIde(project.id)) },
          { label: 'Abrir pasta', icon: 'pasta', run: () => void attempt(() => api.openFolder(project.id)) }
        ]
      : []),
    { label: project.archived ? 'Reativar' : 'Arquivar', icon: 'arquivar', run: () => void attempt(() => api.updateProject(project.id, { archived: !project.archived }), project.archived ? 'Projeto reativado' : 'Projeto arquivado') }
  ]
}

export function useProjects() {
  return useData(() => api.projects(), []).data ?? []
}

export function ProjectSelect({ value, onChange, empty = 'Caixa de entrada', label = 'Projeto' }: { value: string | null; onChange: (id: string | null) => void; empty?: string; label?: string }) {
  const projects = useProjects()
  return (
    <select aria-label={label} value={value ?? ''} onChange={(event) => onChange(event.target.value || null)}>
      <option value="">{empty}</option>
      {(Object.keys(SPACES) as Space[]).map((space) => {
        const list = projects.filter((project) => project.space === space)
        return list.length ? (
          <optgroup key={space} label={SPACES[space]}>
            {list.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </optgroup>
        ) : null
      })}
    </select>
  )
}

export function openEntity(type: string, ref: string) {
  if (type === 'nota') nav.go('nota', ref)
  else if (type === 'projeto') nav.go('projeto', ref)
  else if (type === 'tarefa') nav.go('tarefas', undefined, { task: ref })
  else previewStore.set(ref.includes(':') ? ref : `r:${ref}`)
}

export const previewStore = store<string | null>(null)
