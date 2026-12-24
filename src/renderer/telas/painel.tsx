import { useEffect, useRef, useState } from 'react'
import type { Card, Project } from '../../shared/types'
import { api, attempt, Button, Due, Empty, Icon, Modal, nav, NOTE_TYPES, openMenu, projectMenu, sceneStore, settingsStore, SPACES, toast, useData, useProjects, when } from '../base'
import { CoverImage, CreateProject, ImportFolders } from './projetos'

const COLUMNS = 12
const TITLES: Record<Card['type'], string> = { projeto: 'Projeto', retomada: 'Retomada', captura: 'Captura rápida', entrada: 'Caixa de entrada', prazos: 'Prazos', decisoes: 'Decisões recentes', busca: 'Busca' }
const MINIMUM: Record<Card['type'], [number, number]> = { projeto: [3, 2], retomada: [3, 3], captura: [3, 1], entrada: [3, 2], prazos: [3, 2], decisoes: [3, 2], busca: [3, 1] }

const overlap = (a: Card, b: Card) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

export function settle(cards: Card[], first: string) {
  const placed: Card[] = []
  const order = [...cards].sort((a, b) => (a.id === first ? -1 : b.id === first ? 1 : a.y - b.y || a.x - b.x))
  for (const card of order) {
    const next = { ...card }
    while (placed.some((other) => overlap(next, other))) next.y++
    placed.push(next)
  }
  return cards.map((card) => placed.find((item) => item.id === card.id)!)
}

function initial(projects: Project[]): Card[] {
  const cards: Card[] = [
    { id: 'retomada', type: 'retomada', x: 6, y: 0, w: 6, h: 4 },
    { id: 'busca', type: 'busca', x: 6, y: 4, w: 6, h: 1 },
    { id: 'prazos', type: 'prazos', x: 6, y: 5, w: 3, h: 3 },
    { id: 'entrada', type: 'entrada', x: 9, y: 5, w: 3, h: 3 }
  ]
  projects.slice(0, 4).forEach((project, i) => cards.push({ id: `p-${project.id}`, type: 'projeto', ref: project.id, x: 6 + (i % 2) * 3, y: 8 + Math.floor(i / 2) * 2, w: 3, h: 2 }))
  return cards
}

export function Dashboard() {
  const settings = settingsStore.use()
  const { data: projects } = useData(() => api.projects(), [])
  const [cards, setCards] = useState<Card[] | null>(null)
  const [dialog, setDialog] = useState<'criar' | 'importar' | 'cartao' | null>(null)
  const grid = useRef<HTMLDivElement>(null)
  const row = { compacta: 58, normal: 68, ampla: 80 }[settings.density] * settings.textScale
  useEffect(() => {
    if (!projects || cards) return
    setCards(settings.cards ?? initial(projects))
  }, [projects])
  useEffect(() => {
    if (!projects || settings.cards || !cards) return
    setCards(initial(projects))
  }, [projects?.length])
  if (!projects || !cards) return null
  if (!projects.length)
    return (
      <div className="painel lamina acolhida" data-painel>
        <div className="painel-corpo">
          <img src="/marca/emblema.webp" alt="Emblema do Ateliê CK" width={220} height={220} />
          <h1>Traga seus projetos para o aro</h1>
          <p>Escolha a pasta onde eles ficam, revise a lista e confirme. Nada é alterado no disco.</p>
          <div className="linha">
            <Button kind="forte" icon="pasta" onClick={() => setDialog('importar')}>Importar pastas</Button>
            <Button icon="mais" onClick={() => setDialog('criar')}>Criar projeto</Button>
          </div>
          <Button kind="leve" onClick={() => void attempt(() => api.loadDemo(), 'Exemplos fictícios carregados')}>Explorar com exemplos fictícios</Button>
          {dialog === 'importar' && <ImportFolders onClose={() => setDialog(null)} />}
          {dialog === 'criar' && <CreateProject onClose={() => setDialog(null)} />}
        </div>
      </div>
    )
  const shown = cards.filter((card) => card.type !== 'projeto' || projects.some((project) => project.id === card.ref))
  const persist = (next: Card[]) => {
    setCards(next)
    void attempt(() => api.saveSettings({ cards: next }))
  }
  const change = (id: string, patch: Partial<Card>, save = true) => {
    const next = settle(shown.map((card) => {
      if (card.id !== id) return card
      const [mw, mh] = MINIMUM[card.type]
      const merged = { ...card, ...patch }
      merged.w = Math.min(COLUMNS, Math.max(mw, merged.w))
      merged.h = Math.min(12, Math.max(mh, merged.h))
      merged.x = Math.min(COLUMNS - merged.w, Math.max(0, merged.x))
      merged.y = Math.max(0, merged.y)
      return merged
    }), id)
    if (save) persist(next)
    else setCards(next)
  }
  const drag = (event: React.PointerEvent, card: Card, mode: 'mover' | 'tamanho') => {
    if (event.button) return
    event.preventDefault()
    const base = shown
    const cell = grid.current!.clientWidth / COLUMNS
    const [startX, startY] = [event.clientX, event.clientY + grid.current!.parentElement!.scrollTop]
    let latest = base
    const move = (e: PointerEvent) => {
      const dx = Math.round((e.clientX - startX) / cell)
      const dy = Math.round((e.clientY + grid.current!.parentElement!.scrollTop - startY) / row)
      const [mw, mh] = MINIMUM[card.type]
      latest = settle(base.map((item) => item.id !== card.id ? item : mode === 'mover'
        ? { ...item, x: Math.min(COLUMNS - item.w, Math.max(0, card.x + dx)), y: Math.max(0, card.y + dy) }
        : { ...item, w: Math.min(COLUMNS - item.x, Math.max(mw, card.w + dx)), h: Math.min(12, Math.max(mh, card.h + dy)) }), card.id)
      setCards(latest)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      persist(latest)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  const keys = (event: React.KeyboardEvent, card: Card) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key]
    if (!step) return
    event.preventDefault()
    change(card.id, event.shiftKey ? { w: card.w + step[0], h: card.h + step[1] } : { x: card.x + step[0], y: card.y + step[1] })
  }
  const add = (type: Card['type'], ref?: string) => {
    const [w, h] = MINIMUM[type]
    const card: Card = { id: crypto.randomUUID(), type, ref, x: 6, y: 0, w: Math.max(w, 3), h }
    persist(settle([...shown, card], card.id))
    setDialog(null)
  }
  return (
    <div className="mesa" data-rolagem>
      <div className="mesa-acoes">
        <Button icon="mais" onClick={() => setDialog('cartao')}>Cartão</Button>
        <Button icon="pasta" onClick={() => setDialog('importar')}>Importar pastas</Button>
      </div>
      <div className="grade" ref={grid} data-grade style={{ height: Math.max(...shown.map((card) => card.y + card.h), 1) * row }}>
        {shown.map((card) => {
          const project = projects.find((item) => item.id === card.ref)
          return (
            <article key={card.id} className={`cartao lamina ${card.type}`} aria-label={project?.name ?? TITLES[card.type]} style={{ left: `${(card.x / COLUMNS) * 100}%`, top: card.y * row, width: `calc(${(card.w / COLUMNS) * 100}% - var(--vao))`, height: `calc(${card.h * row}px - var(--vao))` }}>
              <button className="alca" aria-label={`Mover ${project?.name ?? TITLES[card.type]}. Setas movem, Shift e setas mudam o tamanho.`} title="Arraste para mover. Setas movem, Shift e setas redimensionam." onPointerDown={(event) => drag(event, card, 'mover')} onKeyDown={(event) => keys(event, card)} onContextMenu={(event) => openMenu(event, [{ label: 'Remover do painel', icon: 'fechar', run: () => persist(shown.filter((item) => item.id !== card.id)) }])}><Icon name="mover" size={14} /></button>
              <CardBody card={card} project={project} />
              <span className="canto" onPointerDown={(event) => drag(event, card, 'tamanho')} />
            </article>
          )
        })}
      </div>
      {dialog === 'importar' && <ImportFolders onClose={() => setDialog(null)} />}
      {dialog === 'criar' && <CreateProject onClose={() => setDialog(null)} />}
      {dialog === 'cartao' && (
        <Modal title="Adicionar cartão" onClose={() => setDialog(null)}>
          <ul className="lista curta">
            {(['retomada', 'busca', 'captura', 'prazos', 'entrada', 'decisoes'] as const).filter((type) => !shown.some((card) => card.type === type)).map((type) => <li key={type}><button className="item" onClick={() => add(type)}><Icon name="painel" /><span><strong>{TITLES[type]}</strong></span></button></li>)}
            {projects.filter((project) => !shown.some((card) => card.ref === project.id)).map((project) => <li key={project.id}><button className="item" onClick={() => add('projeto', project.id)}><Icon name="projetos" /><span><strong>{project.name}</strong><small>{SPACES[project.space]}</small></span></button></li>)}
          </ul>
          <footer className="linha fim"><Button onClick={() => (setCards(initial(projects)), setDialog(null), void attempt(() => api.saveSettings({ cards: null })))}>Restaurar disposição inicial</Button></footer>
        </Modal>
      )}
    </div>
  )
}

function CardBody({ card, project }: { card: Card; project?: Project }) {
  if (card.type === 'projeto' && project) return <ProjectCard project={project} />
  if (card.type === 'retomada') return <Resume />
  if (card.type === 'entrada') return <Inbox />
  if (card.type === 'prazos') return <Deadlines />
  if (card.type === 'decisoes') return <Decisions />
  if (card.type === 'busca') return <SearchCard />
  return <CaptureCard />
}

function ProjectCard({ project }: { project: Project }) {
  const scene = sceneStore.use()
  return (
    <button className="cartao-projeto" data-foco={`projeto-${project.id}`} onClick={() => nav.go('projeto', project.id)} onContextMenu={(event) => openMenu(event, projectMenu(project))} onPointerEnter={() => scene?.highlight(project.id)} onPointerLeave={() => scene?.highlight(null)}>
      <CoverImage project={project} width={62} />
      <span>
        <strong>{project.name}</strong>
        <small className="trecho">{project.lastDecision?.title ?? SPACES[project.space]}</small>
        <small>{project.openTasks ? `${project.openTasks} em aberto · ` : ''}{when(project.updatedAt)}</small>
      </span>
    </button>
  )
}

let greeted = false

function Resume() {
  const [minutes, setMinutes] = useState(0)
  const [skip, setSkip] = useState(0)
  const { data = [] } = useData(() => api.suggestions(minutes || null), [minutes])
  const scene = sceneStore.use()
  const item = data.length ? data[skip % data.length] : null
  useEffect(() => {
    if (!scene || !item || greeted) return
    greeted = true
    const timer = setTimeout(() => {
      if (nav.current().to !== 'painel') return
      scene.highlight(item.projectId)
      scene.gesture('sugerir')
      setTimeout(() => scene.highlight(null), 2600)
    }, 1800)
    return () => clearTimeout(timer)
  }, [scene, item?.projectId])
  return (
    <div className="retomada">
      <header>
        <h2>Retomar</h2>
        <select aria-label="Tempo disponível" value={minutes} onChange={(event) => (setMinutes(Number(event.target.value)), setSkip(0))}><option value={0}>Sem limite de tempo</option><option value={15}>Tenho 15 min</option><option value={30}>Tenho 30 min</option><option value={60}>Tenho 1 h</option><option value={120}>Tenho 2 h</option></select>
      </header>
      {item ? (
        <>
          <p className="motivo"><Icon name="raio" size={15} />{item.reason}</p>
          <strong className="alvo-retomada">{item.projectName}</strong>
          {item.taskTitle && <p>{item.taskTitle}</p>}
          <div className="linha">
            <Button kind="forte" icon="abrir" data-foco="retomar" onClick={() => nav.go('projeto', item.projectId)}>Retomar {item.projectName}</Button>
            {data.length > 1 && <Button kind="leve" onClick={() => { const next = data[(skip + 1) % data.length]; setSkip(skip + 1); scene?.highlight(next.projectId); scene?.gesture('sugerir'); setTimeout(() => scene?.highlight(null), 2200) }}>Outra sugestão</Button>}
          </div>
        </>
      ) : <p className="nada">Nada pendente com esse tempo. Crie uma tarefa ou escolha uma capa no aro.</p>}
    </div>
  )
}

function Inbox() {
  const { data } = useData(() => api.notes({ inbox: true, limit: 6 }), [])
  return (
    <>
      <h2>Caixa de entrada</h2>
      {data?.length ? <ul className="lista mini">{data.map((note) => <li key={note.id}><button className="item" data-foco={`nota-${note.id}`} onClick={() => nav.go('nota', note.id)}><span><strong>{note.title}</strong><small>{NOTE_TYPES[note.type]} · {when(note.updatedAt)}</small></span></button></li>)}</ul>
        : <p className="nada">Vazia. {settingsStore.get().shortcut.replaceAll('+', ' ').replace('Control', 'Ctrl').replace('Space', 'Espaço')} captura uma ideia de qualquer programa.</p>}
    </>
  )
}

function Deadlines() {
  const { data } = useData(() => api.tasks(null), [])
  const list = data?.filter((task) => task.due && task.cat !== 'fim').sort((a, b) => a.due!.localeCompare(b.due!)).slice(0, 7)
  return (
    <>
      <h2>Prazos</h2>
      {list?.length ? <ul className="lista mini">{list.map((task) => <li key={task.id}><button className="item" data-foco={`tarefa-${task.id}`} onClick={() => nav.go('tarefas', task.projectId ?? undefined, { task: task.id })}><span><strong>{task.title}</strong></span><Due task={task} /></button></li>)}</ul> : <p className="nada">Nenhuma entrega com prazo.</p>}
    </>
  )
}

function Decisions() {
  const { data } = useData(() => api.notes({ types: ['decisao'], limit: 8 }), [])
  const projects = useProjects()
  return (
    <>
      <h2>Decisões recentes</h2>
      {data?.length ? <ul className="lista mini">{data.map((note) => <li key={note.id}><button className="item" data-foco={`nota-${note.id}`} onClick={() => nav.go('nota', note.id)}><span><strong>{note.title}</strong><small>{projects.find((project) => project.id === note.projectId)?.name ?? 'Sem projeto'}</small></span></button></li>)}</ul> : <Empty title="Nenhuma decisão" />}
    </>
  )
}

function SearchCard() {
  const [text, setText] = useState('')
  return (
    <form className="busca-rapida" onSubmit={(event) => (event.preventDefault(), nav.go('busca', undefined, { text }))}>
      <Icon name="busca" />
      <input aria-label="Buscar no ateliê" placeholder="Buscar decisão, arquivo ou tarefa" value={text} onChange={(event) => setText(event.target.value)} />
    </form>
  )
}

function CaptureCard() {
  const [text, setText] = useState('')
  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!text.trim()) return
    const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] }
    if (await attempt(() => api.saveNote({ type: 'ideia', title: '', doc, text, projectId: null }))) (setText(''), toast('Ideia na caixa de entrada'))
  }
  return (
    <form className="busca-rapida" onSubmit={(event) => void save(event)}>
      <Icon name="raio" />
      <input aria-label="Capturar ideia" placeholder="Capturar uma ideia" value={text} onChange={(event) => setText(event.target.value)} />
    </form>
  )
}
