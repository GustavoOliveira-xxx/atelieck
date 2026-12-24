import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { DEFAULT_STAGES, type Stage, type Task } from '../../shared/types'
import { api, attempt, Button, Due, Empty, Failure, Icon, Loading, Modal, nav, Panel, PRIORITIES, ProjectSelect, sceneStore, toast, useData, useEntryState, useProjects } from '../base'
import { Attachments } from './notas'

const GENERAL: Stage[] = [{ id: 'inicio', name: 'A fazer', cat: 'inicio' }, { id: 'meio', name: 'Em andamento', cat: 'meio' }, { id: 'fim', name: 'Concluído', cat: 'fim' }]

export function Tasks({ id }: { id?: string }) {
  const projects = useProjects()
  const { data, error, reload } = useData(() => api.tasks(id ?? null), [id])
  const project = projects.find((item) => item.id === id)
  const stages = id ? (project?.stages ?? DEFAULT_STAGES) : GENERAL
  const [priority, setPriority] = useEntryState('priority', 0)
  const [minutes, setMinutes] = useEntryState('minutes', 0)
  const [due, setDue] = useEntryState('due', '')
  const entry = nav.use()
  const [opened, setOpened] = useState<string | null>((entry.state.task as string) ?? null)
  const [dragging, setDragging] = useState<string | null>(null)
  const [over, setOver] = useState<{ stage: string; before: string | null } | null>(null)
  const [confirmed, setConfirmed] = useState<string | null>(null)
  const [adding, setAdding] = useState('')
  useEffect(() => {
    if (entry.state.task) (setOpened(entry.state.task as string), delete entry.state.task)
  }, [entry])
  useEffect(() => sceneStore.get()?.setStages(stages.length), [stages.length])
  const refocus = useRef<string | null>(null)
  useLayoutEffect(() => {
    if (!refocus.current) return
    document.querySelector<HTMLElement>(`[data-foco="tarefa-${refocus.current}"]`)?.focus()
    refocus.current = null
  }, [data])
  const visible = (data ?? []).filter((task) => {
    if (priority && task.priority < priority) return false
    if (minutes && (!task.minutes || task.minutes > minutes)) return false
    if (due === 'com' && !task.due) return false
    if (due === 'vencidas' && !(task.due && task.cat !== 'fim' && task.due < new Date().toLocaleDateString('sv'))) return false
    return true
  })
  const inStage = (stage: Stage) => visible.filter((task) => (id ? task.stage === stage.id : task.cat === stage.id))
  const move = async (task: Task, stage: Stage, before: string | null) => {
    const saved = await attempt(() => api.moveTask(task.id, stage.id, before), undefined, () => void move(task, stage, before))
    if (!saved) return
    const scene = sceneStore.get()
    if (task.cat !== 'fim' && saved.cat === 'fim') scene?.completeTask()
    else if (task.stage !== saved.stage) scene?.moveCar(stages.indexOf(stage), stages.length)
    setConfirmed(task.id)
    setTimeout(() => setConfirmed((now) => (now === task.id ? null : now)), 900)
  }
  const key = (event: React.KeyboardEvent, task: Task, stage: Stage) => {
    if (!event.altKey || !event.key.startsWith('Arrow')) return
    event.preventDefault()
    event.stopPropagation()
    const column = inStage(stage)
    const index = column.findIndex((item) => item.id === task.id)
    const position = stages.indexOf(stage)
    refocus.current = task.id
    if (event.key === 'ArrowRight' && stages[position + 1]) void move(task, stages[position + 1], null)
    if (event.key === 'ArrowLeft' && stages[position - 1]) void move(task, stages[position - 1], null)
    if (event.key === 'ArrowUp' && index > 0) void move(task, stage, column[index - 1].id)
    if (event.key === 'ArrowDown' && index < column.length - 1) void move(task, stage, column[index + 2]?.id ?? null)
  }
  const add = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!adding.trim()) return
    const task = await attempt(() => api.saveTask({ title: adding, projectId: id ?? null }))
    if (task) setAdding('')
  }
  return (
    <Panel size="largo" title="Tarefas" sub={project?.name ?? 'Todos os projetos'} actions={
      <>
        <ProjectSelect value={id ?? null} empty="Todos os projetos" onChange={(next) => nav.go('tarefas', next ?? undefined)} />
        <Button icon="calendario" onClick={() => void attempt(async () => { const out = await api.exportCalendar(id ?? null); if (out) toast(`${out.count} entregas exportadas`) })}>Exportar .ics</Button>
      </>
    }>
      <div className="filtros">
        <form className="linha" onSubmit={(event) => void add(event)}>
          <input aria-label="Nova tarefa" placeholder="Nova tarefa" value={adding} onChange={(event) => setAdding(event.target.value)} data-foco="nova-tarefa" />
          <button className="botao forte" disabled={!adding.trim()}><Icon name="mais" size={16} />Criar</button>
        </form>
        <select aria-label="Importância mínima" value={priority} onChange={(event) => setPriority(Number(event.target.value))}><option value={0}>Qualquer importância</option><option value={1}>Baixa ou mais</option><option value={2}>Média ou mais</option><option value={3}>Alta</option></select>
        <select aria-label="Tempo disponível" value={minutes} onChange={(event) => setMinutes(Number(event.target.value))}><option value={0}>Qualquer duração</option><option value={15}>Até 15 min</option><option value={30}>Até 30 min</option><option value={60}>Até 1 h</option><option value={120}>Até 2 h</option></select>
        <select aria-label="Prazo" value={due} onChange={(event) => setDue(event.target.value)}><option value="">Qualquer prazo</option><option value="com">Com prazo</option><option value="vencidas">Vencidas</option></select>
      </div>
      {error && <Failure text={error} retry={reload} />}
      {!data ? <Loading /> : (
        <div className="quadro" style={{ '--colunas': stages.length } as React.CSSProperties}>
          {stages.map((stage) => {
            const list = inStage(stage)
            return (
              <section key={stage.id} className={`coluna ${stage.cat} ${over?.stage === stage.id ? 'alvo' : ''}`} aria-label={stage.name}
                onDragOver={(event) => { event.preventDefault(); if (over?.stage !== stage.id || over.before) setOver({ stage: stage.id, before: null }) }}
                onDragLeave={(event) => !event.currentTarget.contains(event.relatedTarget as Node) && setOver(null)}
                onDrop={(event) => {
                  event.preventDefault()
                  const task = data.find((item) => item.id === dragging)
                  if (task && over?.before !== task.id) void move(task, stage, over?.before ?? null)
                  setOver(null)
                  setDragging(null)
                }}>
                <header><h3>{stage.name}</h3><span>{list.length}</span></header>
                <ul>
                  {list.map((task) => (
                    <li key={task.id} className={over?.before === task.id ? 'antes' : ''} onDragOver={(event) => { event.preventDefault(); event.stopPropagation(); if (over?.before !== task.id) setOver({ stage: stage.id, before: task.id }) }}>
                      <div className={`cartao-tarefa p${task.priority} ${dragging === task.id ? 'levando' : ''} ${confirmed === task.id ? 'encaixou' : ''}`} draggable onDragStart={(event) => { setDragging(task.id); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', task.title) }} onDragEnd={() => (setDragging(null), setOver(null))}>
                        <button className="conteudo" data-foco={`tarefa-${task.id}`} onClick={() => setOpened(task.id)} onKeyDown={(event) => key(event, task, stage)} aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown">
                          <strong>{task.title}</strong>
                          <span className="detalhes">
                            {!id && <em>{projects.find((item) => item.id === task.projectId)?.name ?? 'Sem projeto'}</em>}
                            <Due task={task} />
                            {task.minutes && <em>{task.minutes} min</em>}
                            {task.subtasks.length > 0 && <em>{task.subtasks.filter((sub) => sub.cat === 'fim').length}/{task.subtasks.length}</em>}
                            {task.url && <Icon name="navegador" size={13} />}
                            {task.attachments.length > 0 && <Icon name="imagem" size={13} />}
                          </span>
                        </button>
                        {task.cat !== 'fim' && <Button icon="marca" kind="leve" label={`Concluir ${task.title}`} onClick={() => void move(task, stages.find((item) => item.cat === 'fim')!, null)} />}
                      </div>
                    </li>
                  ))}
                </ul>
                {!list.length && <p className="nada">Solte uma tarefa aqui</p>}
              </section>
            )
          })}
        </div>
      )}
      {data && data.length > 0 && <p className="ajuda">No teclado, Alt e setas movem a tarefa selecionada.</p>}
      {data && !data.length && <Empty title="Nenhuma tarefa ainda">Crie uma acima ou gere uma a partir de uma página no navegador.</Empty>}
      {opened && <TaskDialog id={opened} onClose={() => setOpened(null)} />}
    </Panel>
  )
}

function localTime(time: number | null) {
  if (!time) return ''
  const date = new Date(time - new Date(time).getTimezoneOffset() * 60000)
  return date.toISOString().slice(0, 16)
}

export function TaskDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const { data: task, error, reload } = useData(() => api.task(id), [id])
  const projects = useProjects()
  const [title, setTitle] = useState('')
  const [detail, setDetail] = useState('')
  const [sub, setSub] = useState('')
  const loaded = useRef('')
  useEffect(() => {
    if (task && loaded.current !== task.id) (setTitle(task.title), setDetail(task.detail), (loaded.current = task.id))
  }, [task])
  if (error) return <Modal title="Tarefa" onClose={onClose}><Failure text={error} retry={reload} /></Modal>
  if (!task) return <Modal title="Tarefa" onClose={onClose}>{task === null ? <Empty title="Esta tarefa não existe mais" /> : <Loading />}</Modal>
  const stages = projects.find((project) => project.id === task.projectId)?.stages ?? DEFAULT_STAGES
  const save = (patch: object) => attempt(() => api.saveTask({ id, ...patch }))
  const finish = async (stage: string) => {
    const saved = await attempt(() => api.saveTask({ id, stage }), undefined, () => void finish(stage))
    if (saved && saved.cat === 'fim' && task.cat !== 'fim') sceneStore.get()?.completeTask()
  }
  const paste = (event: React.ClipboardEvent) => {
    const image = [...event.clipboardData.files].find((file) => file.type.startsWith('image/'))
    if (!image) return
    event.preventDefault()
    void attempt(async () => api.addImage(new Uint8Array(await image.arrayBuffer()), image.type, image.name || 'Imagem colada', { type: 'tarefa', id }), 'Imagem anexada')
  }
  return (
    <Modal title="Tarefa" onClose={() => { if (title.trim() && title !== task.title) void save({ title }); if (detail !== task.detail) void save({ detail }); onClose() }}>
      <div className="formulario" onPaste={paste}>
        <label>Título<input autoFocus value={title} onChange={(event) => setTitle(event.target.value)} onBlur={() => title.trim() && title !== task.title && void save({ title })} /></label>
        <label>Detalhes<textarea rows={3} value={detail} onChange={(event) => setDetail(event.target.value)} onBlur={() => detail !== task.detail && void save({ detail })} /></label>
        <div className="linha">
          <label>Projeto<ProjectSelect value={task.projectId} onChange={(projectId) => void save({ projectId })} /></label>
          <label>Etapa<select value={task.stage} onChange={(event) => void finish(event.target.value)}>{stages.map((stage) => <option key={stage.id} value={stage.id}>{stage.name}</option>)}</select></label>
        </div>
        <div className="linha">
          <label>Prazo<input type="date" value={task.due ?? ''} onChange={(event) => void save({ due: event.target.value || null })} /></label>
          <label>Importância<select value={task.priority} onChange={(event) => void save({ priority: Number(event.target.value) })}>{PRIORITIES.map((label, i) => <option key={label} value={i}>{label}</option>)}</select></label>
          <label>Duração (min)<input type="number" min={5} step={5} defaultValue={task.minutes ?? ''} onBlur={(event) => void save({ minutes: Number(event.target.value) || null })} /></label>
        </div>
        <label>Lembrete do Windows<input type="datetime-local" defaultValue={localTime(task.remindAt)} onBlur={(event) => { const time = event.target.value ? new Date(event.target.value).getTime() : null; if (time !== task.remindAt) void save({ remindAt: time }) }} /></label>
        {task.url && <div className="linha"><Icon name="navegador" /><span className="caminho">{task.url}</span><Button icon="abrir" onClick={() => void attempt(() => api.openTab(task.url!, task.projectId)).then((tab) => tab && (onClose(), nav.go('navegador')))}>Retomar página</Button></div>}
        <section className="bloco">
          <header><h3>Subtarefas</h3></header>
          <ul className="lista subtarefas">
            {task.subtasks.map((item) => (
              <li key={item.id}>
                <label className="item"><input type="checkbox" checked={item.cat === 'fim'} onChange={(event) => void attempt(() => api.moveTask(item.id, event.target.checked ? 'fim' : 'inicio', null))} /><span className={item.cat === 'fim' ? 'feita' : ''}>{item.title}</span></label>
                <Button icon="fechar" kind="leve" label={`Remover ${item.title}`} onClick={() => void attempt(() => api.deleteTask(item.id))} />
              </li>
            ))}
          </ul>
          <form className="linha" onSubmit={(event) => { event.preventDefault(); if (sub.trim()) void attempt(() => api.saveTask({ parentId: id, title: sub })).then((saved) => saved && setSub('')) }}>
            <input aria-label="Nova subtarefa" placeholder="Nova subtarefa" value={sub} onChange={(event) => setSub(event.target.value)} />
            <button className="botao normal" disabled={!sub.trim()}>Adicionar</button>
          </form>
        </section>
        <Attachments items={task.attachments} />
        <footer className="linha fim">
          <Button icon="lixeira" kind="perigo" onClick={() => confirm('Excluir esta tarefa?') && void attempt(() => api.deleteTask(id), 'Tarefa excluída').then(onClose)}>Excluir</Button>
          <Button icon="mapa" onClick={() => (onClose(), nav.go('mapa', `tarefa:${id}`))}>Ver no mapa</Button>
          {task.cat !== 'fim' && <Button kind="forte" icon="marca" onClick={() => void finish(stages.find((stage) => stage.cat === 'fim')!.id).then(onClose)}>Concluir</Button>}
        </footer>
      </div>
    </Modal>
  )
}
