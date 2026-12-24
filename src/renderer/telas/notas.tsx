import { useCallback, useEffect, useRef, useState } from 'react'
import type { NoteDetail, NoteType } from '../../shared/types'
import { api, attempt, Button, Empty, Failure, Icon, Loading, message, nav, NOTE_TYPES, openEntity, Panel, ProjectSelect, sceneStore, TagInput, toast, useData, useEntryState, useProjects, when } from '../base'
import { Editor, EntityPicker, type EditorHandle } from '../editor'

type Status = 'salvo' | 'editando' | 'salvando' | 'erro'

export interface Draft {
  id: string
  type: NoteType
  title: string
  projectId: string | null
  day: string | null
}

export function useNoteSaver(draft: Draft, editor: React.RefObject<EditorHandle | null>, delay = 700) {
  const [status, setStatus] = useState<Status>('salvo')
  const [error, setError] = useState('')
  const current = useRef(draft)
  current.current = draft
  const timer = useRef(0)
  const queue = useRef<Promise<boolean>>(Promise.resolve(true))
  const dirty = useRef(false)
  const alive = useRef(true)
  const flush = useCallback((): Promise<boolean> => {
    clearTimeout(timer.current)
    if (!dirty.current || !editor.current) return queue.current
    dirty.current = false
    const input = { ...current.current, ...editor.current.content() }
    const key = `rascunho:${input.id}`
    try {
      localStorage.setItem(key, JSON.stringify(input))
    } catch {
      localStorage.removeItem(key)
    }
    queue.current = queue.current.then(async () => {
      setStatus('salvando')
      try {
        await api.saveNote(input)
        localStorage.removeItem(key)
        setStatus(dirty.current ? 'editando' : 'salvo')
        return true
      } catch (cause) {
        dirty.current = true
        if (!alive.current) void attempt(() => api.saveNote(input).then(() => localStorage.removeItem(key)))
        setError(message(cause))
        setStatus('erro')
        return false
      }
    })
    return queue.current
  }, [])
  const touch = useCallback(() => {
    dirty.current = true
    setStatus('editando')
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => void flush(), delay)
  }, [])
  useEffect(() => {
    alive.current = true
    const off = nav.onLeave(() => void flush())
    const key = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.key.toLowerCase() === 's') {
        event.preventDefault()
        void flush()
      }
    }
    const hide = () => void flush()
    window.addEventListener('keydown', key)
    window.addEventListener('beforeunload', hide)
    return () => {
      alive.current = false
      off()
      clearTimeout(timer.current)
      window.removeEventListener('keydown', key)
      window.removeEventListener('beforeunload', hide)
    }
  }, [])
  return { status, error, touch, flush }
}

export function SaveStatus({ status, error, retry }: { status: Status; error: string; retry: () => void }) {
  if (status === 'erro')
    return (
      <span className="gravacao erro" role="alert">
        Não salvou: {error}
        <button onClick={retry}>Tentar novamente</button>
      </span>
    )
  return (
    <span className={`gravacao ${status}`} role="status">
      <i />
      {{ salvo: 'Salvo', editando: 'Editando', salvando: 'Salvando' }[status]}
    </span>
  )
}

export function Notes() {
  const [type, setType] = useEntryState<NoteType | 'todas' | 'entrada'>('type', 'todas')
  const [project, setProject] = useEntryState<string | null>('project', null)
  const { data, error, reload } = useData(() => api.notes({ inbox: type === 'entrada', projectId: project, types: type === 'todas' || type === 'entrada' ? undefined : [type] }), [type, project])
  const projects = useProjects()
  const tabs: [typeof type, string][] = [['todas', 'Todas'], ['entrada', 'Caixa de entrada'], ['decisao', 'Decisões'], ['ideia', 'Ideias'], ['nota', 'Notas'], ['diario', 'Diário']]
  return (
    <Panel title="Notas" sub="Ideias, decisões e registros" actions={<Button kind="forte" icon="mais" onClick={() => nav.go('nota', crypto.randomUUID(), { fresh: true, project })}>Nova nota</Button>}>
      <div className="filtros">
        <div className="segmentos" role="tablist" aria-label="Tipo">
          {tabs.map(([id, label]) => (
            <button key={id} role="tab" aria-selected={type === id} onClick={() => setType(id)}>
              {label}
            </button>
          ))}
        </div>
        {type !== 'entrada' && <ProjectSelect value={project} onChange={setProject} empty="Todos os projetos" />}
      </div>
      {error && <Failure text={error} retry={reload} />}
      {!data ? <Loading /> : !data.length ? (
        <Empty title="Nenhuma nota aqui">Comece por uma ideia. O projeto pode ser escolhido depois.</Empty>
      ) : (
        <ul className="lista laminas">
          {data.map((note) => (
            <li key={note.id}>
              <button className="item" data-foco={`nota-${note.id}`} onClick={() => nav.go('nota', note.id)}>
                <span className={`selo ${note.type}`}>{NOTE_TYPES[note.type]}</span>
                <span>
                  <strong>{note.title}</strong>
                  <small className="trecho">{note.text}</small>
                </span>
                <small>
                  {projects.find((item) => item.id === note.projectId)?.name ?? 'Sem projeto'} · {when(note.updatedAt)}
                </small>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

export function NotePage({ id }: { id: string }) {
  const [note, setNote] = useState<NoteDetail | null | undefined>(undefined)
  const [error, setError] = useState('')
  const entry = nav.use()
  const load = useCallback(() => {
    setError('')
    api.note(id).then((found) => {
      const draft = localStorage.getItem(`rascunho:${id}`)
      if (draft) {
        const saved = JSON.parse(draft)
        setNote({ ...(found ?? { links: [], attachments: [], createdAt: Date.now(), updatedAt: Date.now() }), ...saved, recovered: true })
      } else setNote(found)
    }, (cause) => setError(message(cause)))
  }, [id])
  useEffect(() => load(), [load])
  if (error) return <Panel title="Nota"><Failure text={error} retry={load} /></Panel>
  if (note === undefined) return <Panel title="Nota"><Loading /></Panel>
  if (note === null && !entry.state.fresh) return <Panel title="Nota"><Empty title="Esta nota não existe mais" action={<Button onClick={() => nav.back()}>Voltar</Button>} /></Panel>
  return <NoteForm key={id} id={id} note={note} project={(entry.state.project as string) ?? null} type={(entry.state.type as NoteType) ?? 'ideia'} />
}

function NoteForm({ id, note, project, type }: { id: string; note: NoteDetail | null; project: string | null; type: NoteType }) {
  const [draft, setDraft] = useState<Draft>({ id, type: note?.type ?? type, title: note?.title ?? '', projectId: note ? note.projectId : project, day: note?.day ?? null })
  const editor = useRef<EditorHandle>(null)
  const saver = useNoteSaver(draft, editor)
  const [linking, setLinking] = useState(false)
  const { data: detail } = useData(() => api.note(id), [id])
  const update = (patch: Partial<Draft>) => {
    setDraft((old) => ({ ...old, ...patch }))
    saver.touch()
  }
  useEffect(() => {
    if (note && 'recovered' in note) {
      toast('Rascunho recuperado')
      saver.touch()
    }
  }, [])
  const link = async (item: { type: any; ref: string }, relation: string) => {
    setLinking(false)
    if (!detail) saver.touch()
    if (!(await saver.flush())) return
    await attempt(() => api.addLink('nota', id, item.type, item.ref, relation), 'Vínculo criado')
  }
  const remove = async () => {
    if (!confirm('Excluir esta nota e seus anexos?')) return
    if (detail) await attempt(() => api.deleteNote(id), 'Nota excluída')
    localStorage.removeItem(`rascunho:${id}`)
    nav.back()
  }
  return (
    <Panel
      className="nota"
      title={draft.type === 'decisao' ? 'Decisão' : NOTE_TYPES[draft.type]}
      sub={<SaveStatus status={saver.status} error={saver.error} retry={() => void saver.flush()} />}
      actions={
        <>
          <Button icon="mapa" onClick={() => nav.go('mapa', `nota:${id}`)} disabled={!detail}>Mapa</Button>
          <Button icon="lixeira" kind="leve" label="Excluir nota" onClick={() => void remove()} />
        </>
      }
    >
      <input className="titulo" aria-label="Título da nota" placeholder="Título" value={draft.title} onChange={(event) => update({ title: event.target.value })} onKeyDown={(event) => event.key === 'Enter' && (event.preventDefault(), editor.current?.focus())} />
      {draft.type !== 'diario' && (
        <div className="linha">
          <select aria-label="Tipo" value={draft.type} onChange={(event) => update({ type: event.target.value as NoteType })}>
            <option value="ideia">Ideia</option>
            <option value="nota">Nota</option>
            <option value="decisao">Decisão</option>
          </select>
          <ProjectSelect value={draft.projectId} onChange={(projectId) => update({ projectId })} />
        </div>
      )}
      <Editor ref={editor} doc={note?.doc} projectId={draft.projectId} onChange={saver.touch} autoFocus placeholder="Escreva aqui. Cole imagens ou Markdown." />
      <section className="bloco">
        <header>
          <h3>Vínculos</h3>
          <Button icon="vinculo" onClick={() => setLinking(true)}>Vincular</Button>
        </header>
        {detail?.links.length ? (
          <ul className="lista">
            {detail.links.map((item) => (
              <li key={item.id} className="vinculo">
                <button className="item" data-foco={`vinculo-${item.id}`} onClick={() => openEntity(item.type, item.ref)}>
                  <Icon name={{ arquivo: 'arquivo', nota: 'notas', tarefa: 'tarefas', projeto: 'projetos' }[item.type]} />
                  <span>
                    <strong>{item.title}</strong>
                    <small>{item.direction === 'entrada' ? `citada em (${item.relation})` : item.relation}{!item.available && ' · indisponível'}</small>
                  </span>
                </button>
                {item.type === 'arquivo' && item.available && <Button icon="abrir" label={`Abrir ${item.title}`} onClick={() => void attempt(() => api.openFile(`r:${item.ref}`))} />}
                {item.origin === 'painel' && <Button icon="fechar" kind="leve" label={`Remover vínculo com ${item.title}`} onClick={() => void attempt(() => api.removeLink(item.id))} />}
              </li>
            ))}
          </ul>
        ) : (
          <p className="nada">Aponte para um arquivo, uma tarefa, um projeto ou outra nota.</p>
        )}
      </section>
      <Attachments items={detail?.attachments ?? []} />
      {linking && <EntityPicker withRelation title="Vincular" projectId={draft.projectId} onPick={(item, relation) => void link(item, relation)} onClose={() => setLinking(false)} />}
    </Panel>
  )
}

export function Attachments({ items }: { items: NoteDetail['attachments'] }) {
  if (!items.length) return null
  return (
    <section className="bloco">
      <header><h3>Anexos</h3></header>
      <div className="anexos">
        {items.map((item) => (
          <figure key={item.id}>
            <img src={`/_anexo/${item.id}`} alt={item.name} loading="lazy" />
            <figcaption>
              <strong title={item.name}>{item.name}</strong>
              <TagInput label={`Etiquetas de ${item.name}`} value={item.tags} onChange={(tags) => void attempt(() => api.tagAttachment(item.id, tags))} />
              <Button icon="lixeira" kind="leve" label={`Excluir ${item.name}`} onClick={() => confirm('Excluir este anexo?') && void attempt(() => api.removeAttachment(item.id))} />
            </figcaption>
          </figure>
        ))}
      </div>
    </section>
  )
}

export function DayPage({ id }: { id: string }) {
  const { data: project } = useData(() => api.project(id), [id])
  const day = useRef(new Date()).current
  const key = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`
  const [note, setNote] = useState<NoteDetail | null | undefined>(undefined)
  const { data: tasks = [] } = useData(() => api.tasks(id), [id])
  const { data: past = [] } = useData(() => api.notes({ projectId: id, types: ['diario'], limit: 8 }), [id])
  useEffect(() => void attempt(() => api.journal(id, key)).then((found) => setNote(found ?? null)), [id])
  if (!project || note === undefined) return <Panel title="Registro do dia"><Loading /></Panel>
  const done = tasks.filter((task) => task.doneAt && new Date(task.doneAt).toDateString() === day.toDateString())
  return (
    <Panel title="Registro do dia" sub={project.name} className="dia">
      {done.length > 0 && <p className="feito-hoje"><Icon name="marca" size={15} /> Concluído hoje: {done.map((task) => task.title).join(', ')}</p>}
      <DayForm key={id} note={note} projectId={id} day={key} name={project.name} />
      {past.filter((item) => item.day !== key).length > 0 && (
        <section className="bloco">
          <header><h3>Dias anteriores</h3></header>
          <ul className="lista">
            {past.filter((item) => item.day !== key).map((item) => (
              <li key={item.id}>
                <button className="item" onClick={() => nav.go('nota', item.id)}>
                  <span><strong>{item.title}</strong><small className="trecho">{item.text}</small></span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Panel>
  )
}

function DayForm({ note, projectId, day, name }: { note: NoteDetail | null; projectId: string; day: string; name: string }) {
  const id = useRef(note?.id ?? crypto.randomUUID()).current
  const editor = useRef<EditorHandle>(null)
  const [phase, setPhase] = useState<'aberto' | 'salvo'>('aberto')
  const label = `${name}, ${day.split('-').reverse().join('/')}`
  const saver = useNoteSaver({ id, type: 'diario', title: label, projectId, day }, editor, 1200)
  const finish = async () => {
    if (!editor.current?.content().text.trim()) return toast('Escreva ao menos uma linha sobre o dia.', 'erro')
    saver.touch()
    if (!(await saver.flush())) return
    setPhase('salvo')
    const scene = sceneStore.get()
    scene?.gesture('registrar')
    setTimeout(() => scene?.closePlate(projectId), 780)
    setTimeout(() => nav.current().to === 'dia' && nav.current().id === projectId && nav.go('painel'), 2100)
  }
  return (
    <>
      <Editor ref={editor} doc={note?.doc} projectId={projectId} onChange={saver.touch} autoFocus compact placeholder="O que avançou? O que vem a seguir?" label="Registro do dia" />
      <div className="linha fim">
        <SaveStatus status={saver.status} error={saver.error} retry={() => void saver.flush()} />
        {phase === 'salvo' ? <span className="confirmado" role="status"><Icon name="marca" /> Dia registrado</span> : <Button kind="forte" icon="diario" onClick={() => void finish()}>Encerrar o dia</Button>}
      </div>
    </>
  )
}

export function QuickCapture() {
  const [draft, setDraft] = useState<Draft>({ id: crypto.randomUUID(), type: 'ideia', title: '', projectId: null, day: null })
  const editor = useRef<EditorHandle>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => window.ck.on('captura', () => setTimeout(() => editor.current?.focus(), 30)), [])
  const save = async () => {
    const content = editor.current!.content()
    if (!content.text.trim() && !JSON.stringify(content.doc).includes('/_anexo/')) return setError('Escreva algo antes de salvar.')
    setBusy(true)
    try {
      await api.saveNote({ ...draft, ...content })
      editor.current!.clear()
      setDraft({ id: crypto.randomUUID(), type: 'ideia', title: '', projectId: null, day: null })
      setError('')
      await api.hideQuick()
    } catch (cause) {
      setError(message(cause))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="captura" onKeyDown={(event) => {
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) void api.hideQuick()
      if (event.key === 'Enter' && event.ctrlKey) (event.preventDefault(), void save())
    }}>
      <header>
        <img src="/marca/icone.png" alt="" width={22} height={22} />
        <strong>Captura rápida</strong>
        <Button icon="fechar" kind="leve" label="Fechar captura" onClick={() => void api.hideQuick()} />
      </header>
      <Editor ref={editor} doc="" projectId={draft.projectId} onChange={() => setError('')} autoFocus compact placeholder="Guarde a ideia e siga em frente" label="Captura rápida" />
      {error && <p className="erro-linha" role="alert">{error} <button onClick={() => void save()}>Tentar novamente</button></p>}
      <footer className="linha">
        <select aria-label="Tipo" value={draft.type} onChange={(event) => setDraft({ ...draft, type: event.target.value as NoteType })}>
          <option value="ideia">Ideia</option>
          <option value="nota">Nota</option>
          <option value="decisao">Decisão</option>
        </select>
        <ProjectSelect value={draft.projectId} onChange={(projectId) => setDraft({ ...draft, projectId })} />
        <Button kind="forte" disabled={busy} onClick={() => void save()}>Salvar <kbd>Ctrl Enter</kbd></Button>
      </footer>
    </div>
  )
}
