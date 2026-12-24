import { useEffect, useRef, useState } from 'react'
import type { BrowserTab } from '../../shared/types'
import { api, attempt, Button, Empty, Icon, Modal, nav, overlays, previewStore, ProjectSelect, toast, useData, useProjects } from '../base'

export function BrowserPage() {
  const [state, setState] = useState<{ tabs: BrowserTab[]; active: string | null }>({ tabs: [], active: null })
  const [address, setAddress] = useState('')
  const [editing, setEditing] = useState(false)
  const [dialog, setDialog] = useState<'tarefa' | 'captura' | null>(null)
  const entry = nav.use()
  const [target, setTarget] = useState<string | null>((entry.state.project as string) ?? null)
  const [fresh, setFresh] = useState(!!entry.state.fresh)
  const host = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const layers = overlays.use()
  const preview = previewStore.use()
  const covered = layers > 0 || preview !== null
  const projects = useProjects()
  const tab = fresh ? null : state.tabs.find((item) => item.id === state.active)
  useEffect(() => {
    void api.tabs().then((next) => {
      setState(next)
      if (!next.active && next.tabs[0] && !entry.state.fresh) void api.activateTab(next.tabs[0].id)
    })
    return window.ck.on('abas', setState)
  }, [])
  useEffect(() => {
    if (!editing) setAddress(tab?.url ?? '')
  }, [tab?.url, tab?.id])
  useEffect(() => {
    if (fresh) input.current?.focus()
  }, [fresh])
  const visible = !!tab && !tab.error && !covered
  useEffect(() => {
    const place = () => {
      const box = host.current?.getBoundingClientRect()
      if (box) void api.placeBrowser({ x: box.x, y: box.y, width: box.width, height: box.height }, visible)
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(host.current!)
    window.addEventListener('resize', place)
    return () => (observer.disconnect(), window.removeEventListener('resize', place))
  }, [visible, tab?.id])
  useEffect(() => () => void api.placeBrowser({ x: 0, y: 0, width: 0, height: 0 }, false), [])
  const go = async (event: React.FormEvent) => {
    event.preventDefault()
    input.current?.blur()
    if (tab) await attempt(() => api.navigateTab(tab.id, address))
    else if (await attempt(() => api.openTab(address, target))) setFresh(false)
  }
  const local = async () => {
    if (await attempt(() => api.pickHtml(tab?.projectId ?? target))) setFresh(false)
  }
  return (
    <section className="painel lamina cheio navegador" data-painel>
      <span className="veneziana esquerda" /><span className="veneziana direita" />
      <div className="abas" role="tablist" aria-label="Abas">
        {state.tabs.map((item) => {
          const project = projects.find((p) => p.id === item.projectId)
          return (
            <div key={item.id} className={`aba ${item.id === tab?.id ? 'ativa' : ''}`} style={{ '--cor': project?.cover.accent ?? 'var(--linha)' } as React.CSSProperties}>
              <button role="tab" aria-selected={item.id === tab?.id} onClick={() => (setFresh(false), void api.activateTab(item.id))} title={item.url}><small>{project?.name ?? 'Avulsa'}</small><span>{item.title || item.url}</span></button>
              <Button icon="fechar" kind="leve" label={`Fechar ${item.title || item.url}`} onClick={() => void api.closeTab(item.id)} />
            </div>
          )
        })}
        <Button icon="mais" kind="leve" label="Nova aba" onClick={() => (setFresh(true), setAddress(''))} />
      </div>
      <form className="endereco" onSubmit={(event) => void go(event)}>
        <Button icon="voltar" kind="leve" label="Página anterior" disabled={!tab?.canBack} onClick={() => void api.tabCommand(tab!.id, 'voltar')} />
        <Button icon="avancar" kind="leve" label="Página seguinte" disabled={!tab?.canForward} onClick={() => void api.tabCommand(tab!.id, 'avancar')} />
        <Button icon={tab?.loading ? 'fechar' : 'recarregar'} kind="leve" label={tab?.loading ? 'Parar' : 'Recarregar'} disabled={!tab} onClick={() => void api.tabCommand(tab!.id, tab!.loading ? 'parar' : 'recarregar')} />
        <input ref={input} aria-label="Endereço" placeholder="Endereço ou localhost:3000" value={address} onFocus={(event) => (setEditing(true), event.target.select())} onBlur={() => setEditing(false)} onChange={(event) => setAddress(event.target.value)} />
        <ProjectSelect empty="Sem projeto" value={tab ? tab.projectId : target} onChange={(id) => (tab ? void api.assignTab(tab.id, id) : setTarget(id))} />
        <Button icon="tarefas" disabled={!tab} onClick={() => setDialog('tarefa')}>Criar tarefa</Button>
        <Button icon="captura" disabled={!tab || !!tab.error} onClick={() => setDialog('captura')}>Capturar</Button>
      </form>
      <div className="pagina" ref={host}>
        {!tab && <Empty title="Abra uma página do projeto" action={<div className="linha"><Button icon="arquivo" onClick={() => void local()}>Abrir HTML da pasta</Button></div>}>Aceita endereços publicados, um servidor local já iniciado ou um HTML da pasta.</Empty>}
        {tab?.error && <Empty title={tab.error} action={<Button kind="forte" icon="recarregar" onClick={() => void api.tabCommand(tab.id, 'recarregar')}>Recarregar</Button>}><span className="caminho">{tab.url}</span></Empty>}
        {tab && covered && !tab.error && <p className="nada centro"><Icon name="navegador" /> {tab.title || tab.url}</p>}
      </div>
      {dialog === 'tarefa' && tab && <TaskFromPage tab={tab} onClose={() => setDialog(null)} />}
      {dialog === 'captura' && tab && <CaptureDialog tab={tab} onClose={() => setDialog(null)} />}
    </section>
  )
}

function TaskFromPage({ tab, onClose }: { tab: BrowserTab; onClose: () => void }) {
  const [title, setTitle] = useState('')
  const [detail, setDetail] = useState('')
  const [projectId, setProject] = useState(tab.projectId)
  const [shot, setShot] = useState(!tab.error)
  const [busy, setBusy] = useState(false)
  const created = useRef<string | null>(null)
  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    setBusy(true)
    const done = await attempt(async () => {
      const task = await api.saveTask({ id: created.current ?? undefined, title, detail, projectId, url: tab.url })
      created.current = task.id
      if (shot) await api.capture(tab.id, { type: 'tarefa', id: task.id })
      return task
    })
    setBusy(false)
    if (done) {
      toast('Tarefa criada', 'ok', { label: 'Abrir', run: () => nav.go('tarefas', projectId ?? undefined, { task: done.id }) })
      onClose()
    }
  }
  return (
    <Modal title="Criar tarefa desta página" onClose={onClose}>
      <form className="formulario" onSubmit={(event) => void save(event)}>
        <p className="caminho">{tab.url}</p>
        <label>O que precisa ser feito<input autoFocus required value={title} onChange={(event) => setTitle(event.target.value)} /></label>
        <label>Detalhes<textarea rows={2} value={detail} onChange={(event) => setDetail(event.target.value)} /></label>
        <label>Projeto<ProjectSelect value={projectId} onChange={setProject} /></label>
        <label className="marcador"><input type="checkbox" checked={shot} disabled={!!tab.error} onChange={(event) => setShot(event.target.checked)} />Anexar captura da área visível</label>
        <footer className="linha fim"><button className="botao forte" disabled={busy}>Criar tarefa</button></footer>
      </form>
    </Modal>
  )
}

function CaptureDialog({ tab, onClose }: { tab: BrowserTab; onClose: () => void }) {
  const { data: tasks = [] } = useData(() => api.tasks(tab.projectId), [tab.projectId])
  const open = tasks.filter((task) => task.cat !== 'fim')
  const idea = async () => {
    const done = await attempt(async () => {
      const text = `Página: ${tab.url}`
      const note = await api.saveNote({ type: 'ideia', title: `Captura de ${tab.title || tab.url}`.slice(0, 90), text, doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] }, projectId: tab.projectId })
      await api.capture(tab.id, { type: 'nota', id: note.id })
      return note
    })
    if (done) (onClose(), toast('Captura anexada a uma ideia', 'ok', { label: 'Abrir', run: () => nav.go('nota', done.id) }))
  }
  return (
    <Modal title="Anexar captura" onClose={onClose}>
      <p className="ajuda">A captura guarda somente o conteúdo da página.</p>
      <Button kind="forte" icon="raio" autoFocus onClick={() => void idea()}>Nova ideia com esta captura</Button>
      <ul className="lista curta">
        {open.map((task) => <li key={task.id}><button className="item" onClick={() => void attempt(() => api.capture(tab.id, { type: 'tarefa', id: task.id }), 'Captura anexada à tarefa').then((out) => out && onClose())}><Icon name="tarefas" /><span><strong>{task.title}</strong></span></button></li>)}
      </ul>
    </Modal>
  )
}
