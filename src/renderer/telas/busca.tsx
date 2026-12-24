import { useEffect, useMemo, useRef, useState } from 'react'
import type { GraphNode, SearchHit, SearchKind, SearchQuery } from '../../shared/types'
import { api, attempt, Button, Empty, Failure, Loading, nav, NOTE_TYPES, openEntity, Panel, previewStore, ProjectSelect, sceneStore, TagInput, useData, useEntryState, useProjects } from '../base'

const KINDS: Record<SearchKind, string> = { decisao: 'Decisões', nota: 'Notas', ideia: 'Ideias', diario: 'Diário', tarefa: 'Tarefas', projeto: 'Projetos', arquivo: 'Arquivos', anexo: 'Anexos', commit: 'Commits', issue: 'Issues', release: 'Versões' }
const SINGLE: Record<SearchKind, string> = { decisao: 'Decisão', nota: 'Nota', ideia: 'Ideia', diario: 'Diário', tarefa: 'Tarefa', projeto: 'Projeto', arquivo: 'Arquivo', anexo: 'Anexo', commit: 'Commit', issue: 'Issue', release: 'Versão' }

function Snippet({ text }: { text: string }) {
  return <>{text.split('\u0002').map((part, i) => {
    if (!i) return part
    const [mark, rest] = part.split('\u0003')
    return <span key={i}><mark>{mark}</mark>{rest}</span>
  })}</>
}

export function openHit(hit: SearchHit) {
  if (['nota', 'decisao', 'ideia', 'diario'].includes(hit.kind)) nav.go('nota', hit.ref)
  else if (hit.kind === 'projeto') nav.go('projeto', hit.ref)
  else if (hit.kind === 'tarefa') nav.go('tarefas', hit.projectId ?? undefined, { task: hit.ref })
  else if (hit.kind === 'arquivo') previewStore.set(hit.ref)
  else if (hit.kind === 'anexo') {
    const [type, id] = hit.extra?.split(':') ?? []
    if (type) openEntity(type, id)
  } else if (hit.extra) void attempt(() => api.openTab(hit.extra!, hit.projectId)).then(() => nav.go('navegador'))
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

export function Search() {
  const [text, setText] = useEntryState('text', '')
  const [kinds, setKinds] = useEntryState<SearchKind[]>('kinds', [])
  const [project, setProject] = useEntryState<string | null>('project', null)
  const [due, setDue] = useEntryState<SearchQuery['due']>('due', null)
  const [progress, setProgress] = useEntryState<SearchQuery['progress']>('progress', null)
  const [query, setQuery] = useState(text)
  const [took, setTook] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const timer = setTimeout(() => setQuery(text), 90)
    return () => clearTimeout(timer)
  }, [text])
  const { data, error, reload } = useData(async () => {
    const start = performance.now()
    const hits = await api.search({ text: query, kinds, projectId: project, due, progress })
    setTook(performance.now() - start)
    return hits
  }, [query, kinds, project, due, progress])
  const shown = useRef<SearchHit[]>([])
  if (data) shown.current = data
  const hits = data ?? shown.current
  useEffect(() => {
    if (data) sceneStore.get()?.searched(data.length, query)
  }, [data])
  useEffect(() => {
    if (!nav.current().focus) input.current?.focus()
  }, [])
  const active = query || kinds.length || project || due || progress
  const arrows = (event: React.KeyboardEvent) => {
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return
    const items = [...document.querySelectorAll<HTMLElement>('.resultado')]
    const index = items.indexOf(document.activeElement as HTMLElement)
    event.preventDefault()
    if (event.key === 'ArrowUp' && index <= 0) input.current?.focus()
    else items[index + (event.key === 'ArrowDown' ? 1 : -1)]?.focus()
  }
  return (
    <Panel title="Busca" sub={active && data ? `${hits.length} ${hits.length === 1 ? 'resultado' : 'resultados'} em ${Math.max(1, Math.round(took))} ms` : 'Notas, decisões, arquivos, tarefas e histórico'}>
      <div onKeyDown={arrows}>
        <input ref={input} type="search" className="campo-busca" aria-label="Buscar" placeholder="Procurar uma palavra, um arquivo, uma decisão" value={text} onChange={(event) => setText(event.target.value)} />
        <div className="filtros">
          <div className="pastilhas" role="group" aria-label="Tipos">
            {(Object.keys(KINDS) as SearchKind[]).map((kind) => <button key={kind} aria-pressed={kinds.includes(kind)} onClick={() => setKinds(kinds.includes(kind) ? kinds.filter((item) => item !== kind) : [...kinds, kind])}>{KINDS[kind]}</button>)}
          </div>
          <ProjectSelect value={project} onChange={setProject} empty="Todos os projetos" />
          <select aria-label="Prazo" value={due ?? ''} onChange={(event) => setDue((event.target.value || null) as SearchQuery['due'])}><option value="">Qualquer prazo</option><option value="vencidas">Vencidas</option><option value="hoje">Hoje</option><option value="semana">Próximos 7 dias</option></select>
          <select aria-label="Andamento" value={progress ?? ''} onChange={(event) => setProgress((event.target.value || null) as SearchQuery['progress'])}><option value="">Qualquer andamento</option><option value="inicio">A fazer</option><option value="meio">Em andamento</option><option value="fim">Concluídas</option></select>
        </div>
        {error && <Failure text={error} retry={reload} />}
        {active && data && !hits.length && <Empty title="Nada encontrado">Confira a grafia ou remova um filtro. Pastas recém-incluídas aparecem quando a indexação termina.</Empty>}
        {active && (
          <ul className="lista resultados">
            {hits.map((hit) => (
              <li key={`${hit.kind}:${hit.ref}`}>
                <button className="item resultado" data-foco={`${hit.kind}:${hit.ref}`} onClick={() => openHit(hit)}>
                  <span className={`selo ${hit.kind}`}>{SINGLE[hit.kind]}</span>
                  <span>
                    <strong>{hit.title}</strong>
                    <span className="trecho"><Snippet text={hit.snippet} /></span>
                    <small>{hit.projectName ?? 'Sem projeto'}{hit.path && hit.kind === 'arquivo' ? ` · ${hit.path}` : ''}{hit.state === 'desatualizado' ? ' · índice desatualizado' : hit.state === 'indisponivel' ? ' · arquivo indisponível' : ''}</small>
                  </span>
                </button>
                {hit.kind === 'arquivo' && hit.state !== 'indisponivel' && <Button icon="abrir" label={`Abrir ${hit.title} no programa padrão`} onClick={() => void attempt(() => api.openFile(hit.ref))} />}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  )
}

export function MapPage({ id }: { id?: string }) {
  const projects = useProjects()
  const root = id ?? (projects[0] ? `projeto:${projects[0].id}` : null)
  const [expanded, setExpanded] = useEntryState<string[]>('expanded', [])
  const [selected, setSelected] = useEntryState<string | null>('selected', id ?? null)
  const all = useMemo(() => (root ? [...new Set([root, ...expanded])] : []), [root, expanded.join()])
  const { data, error, reload } = useData(() => (all.length ? api.graph(all) : Promise.resolve({ nodes: [], edges: [] })), [all])
  const last = useRef<{ nodes: GraphNode[]; edges: any[] }>({ nodes: [], edges: [] })
  if (data) last.current = data
  const graph = data ?? last.current
  const scene = sceneStore.use()
  const labels = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (data) scene?.setGraph(data.nodes, data.edges)
  }, [data, scene])
  const current = selected ?? root
  useEffect(() => scene?.selectNode(current), [current, scene, data])
  const select = (node: string) => {
    setSelected(node)
    if (!all.includes(node)) setExpanded([...expanded, node])
  }
  const handler = useRef(select)
  handler.current = select
  useEffect(() => {
    const pick = (event: Event) => handler.current((event as CustomEvent).detail)
    const place = (event: Event) => {
      for (const { id: node, x, y } of (event as CustomEvent).detail) {
        const element = labels.current?.querySelector<HTMLElement>(`[data-no="${CSS.escape(node)}"]`)
        if (element) element.style.transform = `translate(${x}px, ${y}px) translate(-50%, -135%)`
      }
    }
    window.addEventListener('mapa-no', pick)
    window.addEventListener('mapa-rotulos', place)
    return () => (window.removeEventListener('mapa-no', pick), window.removeEventListener('mapa-rotulos', place))
  }, [])
  const node = graph.nodes.find((item) => item.id === current)
  const links = graph.edges.filter((edge) => edge.from === current || edge.to === current)
  return (
    <>
      <div className="rotulos" ref={labels} aria-hidden="true">
        {graph.nodes.map((item) => <span key={item.id} data-no={item.id} className={`${item.type} ${item.id === current ? 'ativo' : ''}`}>{item.title}</span>)}
      </div>
      <Panel size="normal" className="mapa" title="Mapa" sub={`${plural(graph.nodes.length, 'pino', 'pinos')}, ${plural(graph.edges.filter((edge) => !edge.structural).length, 'relação escolhida', 'relações escolhidas')}`} actions={<ProjectSelect label="Centro do mapa" value={root?.startsWith('projeto:') ? root.slice(8) : null} empty="Escolher projeto" onChange={(next) => next && nav.go('mapa', `projeto:${next}`)} />}>
        {error && <Failure text={error} retry={reload} />}
        {!data && !graph.nodes.length ? <Loading /> : !graph.nodes.length ? <Empty title="O mapa ainda está vazio">Vincule uma decisão a um arquivo no editor para criar o primeiro fio.</Empty> : null}
        {node && <NodeDetail node={node} />}
        {links.length > 0 && (
          <section className="bloco">
            <header><h3>Fios deste pino</h3></header>
            <ul className="lista">
              {links.map((edge) => {
                const other = graph.nodes.find((item) => item.id === (edge.from === current ? edge.to : edge.from))
                return other ? (
                  <li key={edge.id}><button className="item" data-foco={`fio-${edge.id}`} onClick={() => select(other.id)}><i className={`pino ${other.type}`} /><span><strong>{other.title}</strong><small>{edge.from === current ? edge.relation : `${edge.relation} (de lá para cá)`}</small></span></button></li>
                ) : null
              })}
            </ul>
          </section>
        )}
        <p className="ajuda">Arraste para percorrer e use a roda para aproximar. Fios dourados são relações escolhidas; os finos indicam o projeto da nota.</p>
      </Panel>
    </>
  )
}

function NodeDetail({ node }: { node: GraphNode }) {
  const { data: note } = useData(() => (node.type === 'nota' ? api.note(node.ref) : Promise.resolve(null)), [node.id])
  return (
    <section className="bloco no-mapa">
      <header><span className={`selo ${node.type}`}>{node.type === 'nota' ? NOTE_TYPES[node.sub as keyof typeof NOTE_TYPES] : { projeto: 'Projeto', tarefa: 'Tarefa', arquivo: 'Arquivo' }[node.type]}</span></header>
      <h2>{node.title}</h2>
      {note && <p className="corpo">{note.text}</p>}
      {node.type === 'arquivo' && <p className="caminho">{node.sub}</p>}
      <div className="linha">
        {node.type === 'arquivo' ? (
          <>
            <Button kind="forte" icon="abrir" onClick={() => void attempt(() => api.openFile(`r:${node.ref}`))}>Abrir original</Button>
            <Button onClick={() => previewStore.set(`r:${node.ref}`)}>Prévia</Button>
          </>
        ) : <Button kind="forte" icon="abrir" onClick={() => openEntity(node.type, node.ref)}>Abrir</Button>}
      </div>
    </section>
  )
}

export function Preview() {
  const handle = previewStore.use()
  if (!handle) return null
  return <PreviewDialog key={handle} handle={handle} />
}

function PreviewDialog({ handle }: { handle: string }) {
  const { data, error, reload } = useData(() => api.preview(handle), [handle])
  const { data: tags = [] } = useData(() => api.fileTags(handle), [handle])
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    ref.current?.showModal()
    return () => before?.focus?.()
  }, [])
  const close = () => previewStore.set(null)
  return (
    <dialog ref={ref} className="modal largo" aria-label="Prévia do arquivo" onCancel={(event) => (event.preventDefault(), close())} onMouseDown={(event) => event.target === ref.current && close()}>
      <div className="modal-corpo">
        <header><h2>{data?.name ?? 'Arquivo'}</h2><Button icon="fechar" kind="leve" label="Fechar" onClick={close} /></header>
        {error && <Failure text={error} retry={reload} />}
        {!data && !error && <Loading />}
        {data && (
          <>
            <p className="caminho">{data.path}</p>
            <div className="linha">
              <Button kind="forte" icon="abrir" disabled={!data.available} onClick={() => void attempt(() => api.openFile(handle))}>Abrir no programa padrão</Button>
              <Button icon="pasta" disabled={!data.available} onClick={() => void attempt(() => api.revealFile(handle))}>Mostrar no Explorer</Button>
              {data.kind === 'html' && data.projectId && <Button icon="navegador" onClick={() => void attempt(() => api.openTab(data.path, data.projectId)).then((tab) => tab && (close(), nav.go('navegador')))}>Abrir no navegador</Button>}
            </div>
            {handle.startsWith('f:') && <label className="formulario">Etiquetas<TagInput label="Etiquetas do arquivo" value={tags} onChange={(next) => void attempt(() => api.tagFile(handle, next))} /></label>}
            {!data.available ? <Empty title="Arquivo indisponível neste caminho">Reconecte a pasta do projeto para recuperar o acesso.</Empty>
              : data.kind === 'imagem' ? <img className="previa-imagem" src={data.url!} alt={data.name} />
              : data.kind === 'pdf' ? <PdfView url={data.url!} />
              : data.text !== null ? <pre className="previa-texto">{data.text.slice(0, 200000)}</pre>
              : <p className="nada">Este formato abre no programa padrão.</p>}
          </>
        )}
      </div>
    </dialog>
  )
}

function PdfView({ url }: { url: string }) {
  const holder = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<'abrindo' | 'pronto' | 'erro'>('abrindo')
  useEffect(() => {
    let alive = true
    let task: any
    void (async () => {
      try {
        const lib = await import('pdfjs-dist')
        lib.GlobalWorkerOptions.workerSrc = '/pdf.worker.js'
        task = lib.getDocument({ url })
        const doc = await task.promise
        for (let n = 1; n <= Math.min(doc.numPages, 40) && alive; n++) {
          const page = await doc.getPage(n)
          const viewport = page.getViewport({ scale: 1.4 })
          const canvas = document.createElement('canvas')
          canvas.width = viewport.width
          canvas.height = viewport.height
          canvas.setAttribute('role', 'img')
          canvas.setAttribute('aria-label', `Página ${n}`)
          await page.render({ canvas, canvasContext: canvas.getContext('2d')!, viewport }).promise
          if (alive) (holder.current?.append(canvas), setState('pronto'))
        }
      } catch {
        if (alive) setState('erro')
      }
    })()
    return () => {
      alive = false
      void task?.destroy()
    }
  }, [url])
  return <div className="previa-pdf" ref={holder}>{state === 'abrindo' && <Loading />}{state === 'erro' && <p className="nada">A prévia deste PDF falhou. Abra no programa padrão.</p>}</div>
}

