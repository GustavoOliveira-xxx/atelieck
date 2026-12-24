import { useEffect, useMemo, useRef, useState } from 'react'
import type { Cover, ImportCandidate, ImportChoice, IndexMode, Project, Space, Stage } from '../../shared/types'
import { api, attempt, Button, Due, Empty, Failure, Icon, Loading, Modal, nav, NOTE_TYPES, openMenu, Panel, previewStore, PRIORITIES, projectMenu, ProjectSelect, sceneStore, SPACES, TagInput, toast, useData, useEntryState, useProjects, when } from '../base'
import { drawCover } from '../cena/capas'

export function CoverImage({ project, width = 96 }: { project: Pick<Project, 'id' | 'name' | 'cover'>; width?: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const key = JSON.stringify(project.cover)
  useEffect(() => {
    const canvas = ref.current!
    drawCover(canvas, project, null, false)
    if (!project.cover.image) return
    const image = new Image()
    image.onload = () => drawCover(canvas, project, image, false)
    image.src = `/_anexo/${project.cover.image}`
  }, [key, project.name])
  return <canvas ref={ref} className="capa" width={192} height={240} style={{ width, height: width * 1.25 }} aria-hidden="true" />
}

export function Projects() {
  const [space, setSpace] = useEntryState<Space | 'todos' | 'arquivados'>('space', 'todos')
  const [tag, setTag] = useEntryState<string | null>('tag', null)
  const { data, error, reload } = useData(() => api.projects(space === 'arquivados'), [space === 'arquivados'])
  const [dialog, setDialog] = useState<'criar' | 'importar' | 'github' | null>(null)
  const scene = sceneStore.use()
  const list = (data ?? []).filter((project) => (space === 'todos' || space === 'arquivados' || project.space === space) && (!tag || project.tags.includes(tag)))
  const tags = [...new Set((data ?? []).flatMap((project) => project.tags))].sort()
  const names = new Map((data ?? []).map((project) => [project.id, project.name]))
  return (
    <Panel
      title="Projetos"
      sub={data ? `${list.length} no aro` : undefined}
      actions={
        <>
          <Button icon="pasta" onClick={() => setDialog('importar')}>Importar pastas</Button>
          <Button onClick={() => setDialog('github')}>GitHub</Button>
          <Button kind="forte" icon="mais" onClick={() => setDialog('criar')}>Novo</Button>
        </>
      }
    >
      <div className="filtros">
        <div className="segmentos" role="tablist" aria-label="Espaço">
          {([['todos', 'Todos'], ...Object.entries(SPACES), ['arquivados', 'Arquivados']] as [typeof space, string][]).map(([id, label]) => (
            <button key={id} role="tab" aria-selected={space === id} onClick={() => setSpace(id)}>{label}</button>
          ))}
        </div>
        {tags.length > 0 && (
          <select aria-label="Etiqueta" value={tag ?? ''} onChange={(event) => setTag(event.target.value || null)}>
            <option value="">Todas as etiquetas</option>
            {tags.map((name) => <option key={name}>{name}</option>)}
          </select>
        )}
      </div>
      {error && <Failure text={error} retry={reload} />}
      {!data ? <Loading /> : !list.length ? <Empty title="Nenhum projeto neste espaço">Importe uma pasta ou crie uma ideia sem pasta.</Empty> : (
        <ul className="fichas">
          {list.map((project) => (
            <li key={project.id}>
              <button className="ficha" data-foco={`projeto-${project.id}`} onClick={() => nav.go('projeto', project.id)} onContextMenu={(event) => openMenu(event, projectMenu(project))} onPointerEnter={() => scene?.highlight(project.id)} onPointerLeave={() => scene?.highlight(null)} onFocus={() => scene?.highlight(project.id)} onBlur={() => scene?.highlight(null)}>
                <CoverImage project={project} width={68} />
                <span>
                  <strong>{project.name}</strong>
                  <small>{SPACES[project.space]}{project.parentId && names.get(project.parentId) ? ` · parte de ${names.get(project.parentId)}` : ''}{!project.folderOk ? ' · pasta não encontrada' : ''}</small>
                  <small className="trecho">{project.lastDecision?.title ?? (project.description || 'Sem decisão registrada')}</small>
                  <span className="marcas">
                    {project.openTasks > 0 && <em>{project.openTasks} {project.openTasks === 1 ? 'tarefa' : 'tarefas'}</em>}
                    {project.tags.slice(0, 3).map((name) => <em key={name}>{name}</em>)}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {dialog === 'criar' && <CreateProject onClose={() => setDialog(null)} />}
      {dialog === 'importar' && <ImportFolders onClose={() => setDialog(null)} />}
      {dialog === 'github' && <ImportGithub onClose={() => setDialog(null)} />}
    </Panel>
  )
}

export function CreateProject({ onClose }: { onClose: () => void }) {
  const [form, setForm] = useState({ name: '', space: 'pessoal' as Space, description: '', parentId: null as string | null })
  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    const project = await attempt(() => api.createProject(form))
    if (project) (onClose(), nav.go('projeto', project.id))
  }
  return (
    <Modal title="Novo projeto" onClose={onClose}>
      <form className="formulario" onSubmit={(event) => void save(event)}>
        <label>Nome<input autoFocus required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
        <label>Espaço<select value={form.space} onChange={(event) => setForm({ ...form, space: event.target.value as Space })}>{Object.entries(SPACES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
        <label>Faz parte de<ProjectSelect value={form.parentId} onChange={(parentId) => setForm({ ...form, parentId })} empty="Projeto independente" label="Faz parte de" /></label>
        <label>Descrição<textarea rows={3} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></label>
        <footer className="linha fim"><button className="botao forte">Criar projeto</button></footer>
      </form>
    </Modal>
  )
}

const STATUS: Record<ImportCandidate['status'], string> = { novo: 'Novo', cadastrado: 'Já cadastrado', reconectar: 'Reconectar', ambiguo: 'Escolha o projeto' }

export function ImportFolders({ onClose }: { onClose: () => void }) {
  const [root, setRoot] = useState('')
  const [rows, setRows] = useState<(ImportCandidate & ImportChoice & { chosen: boolean })[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [space, setSpace] = useState<Space>('pessoal')
  const pick = async () => {
    const path = await api.pickFolder('Escolher pasta raiz')
    if (path) await scan(path)
  }
  const scan = async (path: string) => {
    setRoot(path)
    setBusy(true)
    const found = await attempt(() => api.scanRoot(path))
    setBusy(false)
    if (found) setRows(found.map((item) => ({ ...item, chosen: item.status === 'reconectar' || (item.status === 'novo' && item.markers.length > 0), space, mode: 'completo', projectId: item.status === 'reconectar' ? item.matches[0].id : null })))
  }
  const update = (path: string, patch: Partial<ImportChoice & { chosen: boolean }>) => setRows((old) => old!.map((row) => (row.path === path ? { ...row, ...patch } : row)))
  const chosen = rows?.filter((row) => row.chosen && row.status !== 'cadastrado') ?? []
  const confirmImport = async () => {
    setBusy(true)
    const ids = await attempt(() => api.importFolders(chosen.map(({ path, name, space, mode, projectId }) => ({ path, name, space, mode, projectId }))))
    setBusy(false)
    if (ids) (toast(`${ids.length} ${ids.length === 1 ? 'projeto confirmado' : 'projetos confirmados'}`), onClose())
  }
  return (
    <Modal title="Importar pastas" onClose={onClose} wide>
      <div className="linha">
        <Button icon="pasta" onClick={() => void pick()} disabled={busy}>{root ? 'Trocar pasta raiz' : 'Escolher pasta raiz'}</Button>
        <span className="caminho">{root || 'Por exemplo, C:\\Projetos'}</span>
        <select aria-label="Espaço para todos" value={space} onChange={(event) => (setSpace(event.target.value as Space), setRows((old) => old?.map((row) => ({ ...row, space: event.target.value as Space })) ?? null))}>
          {Object.entries(SPACES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </div>
      {busy && <Loading />}
      {rows && !rows.length && <Empty title="Nenhuma subpasta encontrada" />}
      {rows && rows.length > 0 && (
        <div className="tabela">
          <table>
            <thead><tr><th>Incluir</th><th>Projeto</th><th>Situação</th><th>Espaço</th><th>Indexação</th></tr></thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.path} className={row.status}>
                  <td><input type="checkbox" aria-label={`Incluir ${row.name}`} checked={row.chosen} disabled={row.status === 'cadastrado'} onChange={(event) => update(row.path, { chosen: event.target.checked })} /></td>
                  <td>
                    <input aria-label={`Nome de ${row.path}`} value={row.name} disabled={row.status !== 'novo'} onChange={(event) => update(row.path, { name: event.target.value })} />
                    <small className="caminho" title={row.path}>{row.markers.join(', ') || row.path}</small>
                  </td>
                  <td>
                    {STATUS[row.status]}
                    {row.status === 'ambiguo' && (
                      <select aria-label={`Projeto de ${row.name}`} value={row.projectId ?? ''} onChange={(event) => update(row.path, { projectId: event.target.value || null, chosen: true })}>
                        <option value="">Criar como novo</option>
                        {row.matches.map((match) => <option key={match.id} value={match.id}>{match.name}</option>)}
                      </select>
                    )}
                    {['cadastrado', 'reconectar'].includes(row.status) && <small>{row.matches[0].name}</small>}
                  </td>
                  <td><select aria-label={`Espaço de ${row.name}`} disabled={row.status !== 'novo'} value={row.space} onChange={(event) => update(row.path, { space: event.target.value as Space })}>{Object.entries(SPACES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></td>
                  <td><ModeSelect value={row.mode} disabled={row.status !== 'novo'} onChange={(mode) => update(row.path, { mode })} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <footer className="linha fim"><Button kind="forte" disabled={!chosen.length || busy} onClick={() => void confirmImport()}>Confirmar {chosen.length || ''}</Button></footer>
    </Modal>
  )
}

function ModeSelect({ value, onChange, disabled }: { value: IndexMode; onChange: (mode: IndexMode) => void; disabled?: boolean }) {
  return (
    <select aria-label="Indexação" value={value} disabled={disabled} onChange={(event) => onChange(event.target.value as IndexMode)}>
      <option value="completo">Nomes e conteúdo</option>
      <option value="nomes">Somente nomes</option>
      <option value="referencias">Somente referências</option>
    </select>
  )
}

export function ImportGithub({ onClose }: { onClose: () => void }) {
  const [user, setUser] = useState('')
  const [token, setToken] = useState('')
  const { data: connected, reload } = useData(() => api.githubConnected(), [])
  const [repos, setRepos] = useState<{ name: string; description: string; private: boolean; known: boolean }[] | null>(null)
  const [chosen, setChosen] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const list = async () => {
    setBusy(true)
    const found = await attempt(() => api.githubRepos(user))
    if (found) setRepos(found)
    setBusy(false)
  }
  return (
    <Modal title="Importar do GitHub" onClose={onClose} wide>
      <p className="ajuda">A consulta é somente leitura. Repositórios públicos dispensam token. Para os privados, use um token de leitura, guardado no cofre do Windows.</p>
      <div className="linha">
        <input aria-label="Usuário do GitHub" placeholder={connected ? 'Usuário (vazio para a sua conta)' : 'Usuário do GitHub'} value={user} onChange={(event) => setUser(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && void list()} />
        <Button kind="forte" disabled={busy || (!user && !connected)} onClick={() => void list()}>Listar repositórios</Button>
      </div>
      <div className="linha">
        {connected ? <Button onClick={() => void attempt(() => api.githubDisconnect(), 'Token removido').then(reload)}>Remover token</Button> : (
          <>
            <input type="password" autoComplete="off" aria-label="Token de leitura" placeholder="Token de leitura (opcional)" value={token} onChange={(event) => setToken(event.target.value)} />
            <Button disabled={!token} onClick={() => void attempt(() => api.githubConnect(token)).then((login) => login && (setToken(''), reload(), toast(`Conectado como ${login}`)))}>Conectar</Button>
          </>
        )}
      </div>
      {busy && <Loading />}
      {repos && (
        <ul className="lista curta">
          {repos.map((repo) => (
            <li key={repo.name}>
              <label className="item">
                <input type="checkbox" disabled={repo.known} checked={chosen.has(repo.name)} onChange={(event) => setChosen((old) => { const next = new Set(old); if (event.target.checked) next.add(repo.name); else next.delete(repo.name); return next })} />
                <span><strong>{repo.name}</strong><small>{repo.known ? 'Já cadastrado' : repo.description || (repo.private ? 'Privado' : 'Público')}</small></span>
              </label>
            </li>
          ))}
        </ul>
      )}
      <footer className="linha fim">
        <Button kind="forte" disabled={!chosen.size} onClick={() => void attempt(() => api.githubImport(repos!.filter((repo) => chosen.has(repo.name))), 'Repositórios importados').then((ids) => ids && onClose())}>Importar {chosen.size || ''}</Button>
      </footer>
    </Modal>
  )
}

export function ProjectPage({ id }: { id: string }) {
  const { data: project, error, reload } = useData(() => api.project(id), [id])
  const [tab, setTab] = useEntryState<'visao' | 'arquivos' | 'historico' | 'ajustes'>('tab', 'visao')
  useEffect(() => {
    if (project) sceneStore.get()?.setStages(project.stages.length)
  }, [project?.stages.length])
  if (error) return <Panel title="Projeto"><Failure text={error} retry={reload} /></Panel>
  if (project === undefined) return <Panel title="Projeto"><Loading /></Panel>
  if (project === null) return <Panel title="Projeto"><Empty title="Este projeto não existe mais" action={<Button onClick={() => nav.go('projetos')}>Ver projetos</Button>} /></Panel>
  return (
    <Panel
      className="fichario"
      title={project.name}
      sub={<>{SPACES[project.space]}{project.tags.length > 0 && ` · ${project.tags.join(', ')}`}{project.archived && ' · arquivado'}</>}
      actions={
        <>
          {project.folder && project.folderOk && <Button icon="codigo" onClick={() => void attempt(() => api.openIde(id))}>IDE</Button>}
          <Button icon="diario" onClick={() => nav.go('dia', id)}>Registrar o dia</Button>
          <Button icon="mais" kind="forte" onClick={() => nav.go('nota', crypto.randomUUID(), { fresh: true, project: id, type: 'decisao' })}>Decisão</Button>
        </>
      }
    >
      <div className="segmentos" role="tablist" aria-label="Partes do projeto">
        {([['visao', 'Retomar'], ['arquivos', 'Arquivos'], ['historico', 'Histórico'], ['ajustes', 'Identidade']] as const).map(([key, label]) => (
          <button key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>{label}</button>
        ))}
      </div>
      {!project.folderOk && <Reconnect project={project} />}
      {tab === 'visao' && <Overview project={project} />}
      {tab === 'arquivos' && <Files project={project} />}
      {tab === 'historico' && <History project={project} />}
      {tab === 'ajustes' && <Identity key={project.id} project={project} />}
    </Panel>
  )
}

function Reconnect({ project }: { project: Project }) {
  return (
    <div className="falha">
      <span>A pasta não está em {project.folder}. Notas e tarefas continuam aqui.</span>
      <Button icon="pasta" onClick={() => void attempt(async () => {
        const path = await api.pickFolder('Reconectar pasta')
        if (path) (await api.connectFolder(project.id, path), toast('Pasta reconectada'))
      })}>Reconectar</Button>
    </div>
  )
}

function Overview({ project }: { project: Project }) {
  const decision = project.lastDecision
  const { data: detail } = useData(() => (decision ? api.note(decision.id) : Promise.resolve(null)), [decision?.id])
  const { data: tasks } = useData(() => api.tasks(project.id), [project.id])
  const { data: notes = [] } = useData(() => api.notes({ projectId: project.id, limit: 12 }), [project.id])
  const files = detail?.links.filter((link) => link.type === 'arquivo') ?? []
  const page = project.lastUrl ?? project.url
  const open = tasks?.filter((task) => task.cat !== 'fim') ?? []
  return (
    <>
      <section className="bloco decisao">
        <header><h3>Última decisão</h3>{decision && <small>{when(decision.updatedAt)}</small>}</header>
        {decision ? (
          <>
            <button className="citacao" data-foco="decisao" onClick={() => nav.go('nota', decision.id)}>
              <strong>{decision.title}</strong>
              <span>{detail?.text}</span>
            </button>
            {files.map((file) => (
              <div className="linha arquivo-ligado" key={file.id}>
                <Icon name="arquivo" />
                <button className="ligacao" onClick={() => previewStore.set(`r:${file.ref}`)}>{file.title}</button>
                <Button icon="abrir" disabled={!file.available} data-foco={`abrir-${file.ref}`} onClick={() => void attempt(() => api.openFile(`r:${file.ref}`))}>{file.available ? 'Abrir original' : 'Indisponível'}</Button>
              </div>
            ))}
          </>
        ) : <p className="nada">Nenhuma decisão ainda. Registre a primeira para encontrá-la ao voltar.</p>}
      </section>
      <section className="bloco">
        <header><h3>Quadro</h3><Button icon="tarefas" data-foco="quadro" onClick={() => nav.go('tarefas', project.id)}>Abrir quadro</Button></header>
        <div className="resumo-quadro">
          {project.stages.map((stage) => <span key={stage.id}><b>{tasks?.filter((task) => task.stage === stage.id).length ?? 0}</b>{stage.name}</span>)}
        </div>
        <ul className="lista">
          {open.slice(0, 4).map((task) => (
            <li key={task.id}>
              <button className="item" data-foco={`tarefa-${task.id}`} onClick={() => nav.go('tarefas', project.id, { task: task.id })}>
                <span><strong>{task.title}</strong>{task.subtasks.length > 0 && <small>{task.subtasks.filter((sub) => sub.cat === 'fim').length} de {task.subtasks.length} subtarefas</small>}</span>
                <Due task={task} />
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section className="bloco">
        <header><h3>Página recente</h3>{page && <Button icon="navegador" data-foco="pagina" onClick={() => void attempt(() => api.openTab(page, project.id)).then((tab) => tab && nav.go('navegador'))}>Continuar</Button>}</header>
        {page ? <p className="caminho">{project.lastTitle || page}<br /><small>{page}</small></p> : (
          <div className="linha">
            <Button icon="navegador" onClick={() => nav.go('navegador', undefined, { project: project.id, fresh: true })}>Abrir endereço</Button>
            {project.folder && <Button icon="arquivo" onClick={() => void attempt(() => api.pickHtml(project.id)).then((tab) => tab && nav.go('navegador'))}>Abrir HTML</Button>}
          </div>
        )}
      </section>
      <section className="bloco">
        <header><h3>Notas do projeto</h3></header>
        {notes.length ? (
          <ul className="lista">
            {notes.map((note) => (
              <li key={note.id}><button className="item" data-foco={`nota-${note.id}`} onClick={() => nav.go('nota', note.id)}><span className={`selo ${note.type}`}>{NOTE_TYPES[note.type]}</span><span><strong>{note.title}</strong></span><small>{when(note.updatedAt)}</small></button></li>
            ))}
          </ul>
        ) : <p className="nada">As notas atribuídas a este projeto aparecem aqui.</p>}
      </section>
    </>
  )
}

function Files({ project }: { project: Project }) {
  const [text, setText] = useEntryState('files', '')
  const { data = [] } = useData(() => api.projectFiles(project.id, text), [project.id, text])
  if (!project.folder) return <Empty title="Projeto sem pasta" action={<Button icon="pasta" onClick={() => void attempt(async () => { const path = await api.pickFolder('Vincular pasta'); if (path) await api.connectFolder(project.id, path) })}>Vincular pasta</Button>}>Vincule uma pasta quando ela existir.</Empty>
  return (
    <section className="bloco">
      <div className="linha">
        <input aria-label="Filtrar arquivos" placeholder="Filtrar por nome ou caminho" value={text} onChange={(event) => setText(event.target.value)} />
        <Button icon="pasta" disabled={!project.folderOk} onClick={() => void attempt(() => api.openFolder(project.id))}>Abrir pasta</Button>
        <Button icon="recarregar" label="Atualizar índice" onClick={() => void attempt(() => api.rescan(project.id), 'Atualização do índice iniciada')} />
      </div>
      {project.mode === 'referencias' && <p className="ajuda">Este projeto guarda apenas referências. O conteúdo da pasta não é lido.</p>}
      <ul className="lista">
        {data.map((file) => (
          <li key={file.handle}><button className="item" data-foco={file.handle} onClick={() => previewStore.set(file.handle)}><Icon name="arquivo" /><span><strong>{file.rel.split('/').pop()}</strong><small>{file.rel}</small></span><small>{when(file.mtime)}</small></button></li>
        ))}
      </ul>
      {!data.length && project.mode !== 'referencias' && <p className="nada">Nenhum arquivo indexado com esse filtro.</p>}
    </section>
  )
}

function History({ project }: { project: Project }) {
  const { data: local } = useData(() => api.gitLog(project.id), [project.id])
  const { data: remote = [] } = useData(() => api.githubItems(project.id), [project.id])
  const [repo, setRepo] = useState(project.repo ?? '')
  const [busy, setBusy] = useState(false)
  const sync = async () => {
    setBusy(true)
    await attempt(() => api.githubSync(project.id), 'GitHub sincronizado')
    setBusy(false)
  }
  return (
    <>
      <section className="bloco">
        <header><h3>GitHub</h3><small>{project.syncedAt ? `Sincronizado ${when(project.syncedAt)}` : 'Nunca sincronizado'}</small></header>
        <div className="linha">
          <input aria-label="Repositório" placeholder="dono/repositório" value={repo} onChange={(event) => setRepo(event.target.value)} onBlur={() => repo !== (project.repo ?? '') && void attempt(() => api.setRepo(project.id, repo || null))} />
          <Button icon="recarregar" disabled={!project.repo || busy} onClick={() => void sync()}>{busy ? 'Sincronizando' : 'Sincronizar'}</Button>
        </div>
        <ul className="lista curta">
          {remote.map((item) => <li key={item.id}><button className="item" onClick={() => void attempt(() => api.openTab(item.url, project.id)).then(() => nav.go('navegador'))}><span className="selo">{{ commit: 'Commit', issue: 'Issue', release: 'Versão' }[item.kind]}</span><span><strong>{item.title}</strong><small>{item.number} · {item.author} {item.state && `· ${item.state}`}</small></span><small>{item.date && new Date(item.date).toLocaleDateString('pt-BR')}</small></button></li>)}
        </ul>
      </section>
      <section className="bloco">
        <header><h3>Git local</h3>{local && <small>{local.branch ?? 'sem ramo'}{local.pending ? ` · ${local.pending} alterações` : ''}</small>}</header>
        {local === undefined ? <Loading /> : !local ? <p className="nada">Sem histórico Git nesta pasta.</p> : (
          <ul className="lista curta">{local.commits.map((commit) => <li key={commit.hash} className="commit"><code>{commit.hash.slice(0, 7)}</code><span>{commit.subject}</span><small>{commit.author} · {new Date(commit.date).toLocaleDateString('pt-BR')}</small></li>)}</ul>
        )}
      </section>
    </>
  )
}

const PATTERNS: Cover['pattern'][] = ['circuito', 'orbita', 'laminas', 'malha', 'pulso', 'escala']

function Identity({ project }: { project: Project }) {
  const save = (patch: Partial<Project>) => void attempt(() => api.updateProject(project.id, patch))
  const [name, setName] = useState(project.name)
  const [description, setDescription] = useState(project.description)
  const [url, setUrl] = useState(project.url ?? '')
  const [excluded, setExcluded] = useState(project.excluded.join('\n'))
  const cover = (patch: Partial<Cover>) => save({ cover: { ...project.cover, ...patch } })
  return (
    <>
      <section className="bloco formulario">
        <div className="capa-editor">
          <CoverImage project={project} width={132} />
          <div>
            <label>Ícone<input maxLength={3} defaultValue={project.cover.icon} onBlur={(event) => event.target.value !== project.cover.icon && cover({ icon: event.target.value })} /></label>
            <label>Gravação<select value={project.cover.pattern} onChange={(event) => cover({ pattern: event.target.value as Cover['pattern'] })}>{PATTERNS.map((pattern) => <option key={pattern} value={pattern}>{{ circuito: 'Circuito', orbita: 'Órbita', laminas: 'Lâminas', malha: 'Malha', pulso: 'Pulso', escala: 'Escala' }[pattern]}</option>)}</select></label>
            <div className="linha">
              <label>Fundo<input type="color" defaultValue={project.cover.color} onBlur={(event) => event.target.value !== project.cover.color && cover({ color: event.target.value })} /></label>
              <label>Traço<input type="color" defaultValue={project.cover.accent} onBlur={(event) => event.target.value !== project.cover.accent && cover({ accent: event.target.value })} /></label>
            </div>
            <div className="linha">
              <Button icon="imagem" onClick={() => void attempt(() => api.setProjectImage(project.id))}>Imagem</Button>
              {project.cover.image && <Button kind="leve" onClick={() => cover({ image: null })}>Remover</Button>}
            </div>
          </div>
        </div>
        <label>Nome<input value={name} onChange={(event) => setName(event.target.value)} onBlur={() => name.trim() && name !== project.name && save({ name: name.trim() })} /></label>
        <label>Descrição<textarea rows={2} value={description} onChange={(event) => setDescription(event.target.value)} onBlur={() => description !== project.description && save({ description })} /></label>
        <label>Etiquetas<TagInput label="Etiquetas" value={project.tags} onChange={(tags) => save({ tags })} /></label>
        <div className="linha">
          <label>Espaço<select value={project.space} onChange={(event) => save({ space: event.target.value as Space })}>{Object.entries(SPACES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
          <label>Importância<select value={project.importance} onChange={(event) => save({ importance: Number(event.target.value) })}>{PRIORITIES.map((label, i) => <option key={label} value={i}>{label}</option>)}</select></label>
          <label>Faz parte de<ProjectSelect value={project.parentId} onChange={(parentId) => save({ parentId })} empty="Independente" label="Faz parte de" /></label>
        </div>
        <label>Endereço do projeto<input value={url} placeholder="https:// ou localhost:3000" onChange={(event) => setUrl(event.target.value)} onBlur={() => url !== (project.url ?? '') && save({ url: url || null })} /></label>
      </section>
      <Stages project={project} onSave={(stages) => save({ stages })} />
      <section className="bloco formulario">
        <header><h3>Pasta e privacidade</h3></header>
        <p className="caminho">{project.folder ?? 'Sem pasta vinculada'}</p>
        <div className="linha">
          <Button icon="pasta" onClick={() => void attempt(async () => { const path = await api.pickFolder('Vincular pasta'); if (path) await api.connectFolder(project.id, path) })}>{project.folder ? 'Trocar pasta' : 'Vincular pasta'}</Button>
          <ModeSelect value={project.mode} onChange={(mode) => save({ mode })} />
        </div>
        <label>Locais excluídos da busca<textarea rows={3} placeholder={'Um por linha, por exemplo:\ncontratos\n*.log'} value={excluded} onChange={(event) => setExcluded(event.target.value)} onBlur={() => excluded !== project.excluded.join('\n') && save({ excluded: excluded.split('\n') })} /></label>
        <p className="ajuda">Ao excluir um local, o texto já extraído sai do índice na hora. Arquivos de credenciais nunca são indexados.</p>
      </section>
      <section className="bloco linha">
        <Button icon="arquivar" onClick={() => save({ archived: !project.archived })}>{project.archived ? 'Reativar projeto' : 'Arquivar projeto'}</Button>
        <Button icon="lixeira" kind="perigo" onClick={() => confirm(`Excluir ${project.name}, suas notas e tarefas do hub? A pasta no disco não é alterada.`) && void attempt(() => api.deleteProject(project.id), 'Projeto excluído').then(() => nav.go('projetos'))}>Excluir do hub</Button>
      </section>
    </>
  )
}

function Stages({ project, onSave }: { project: Project; onSave: (stages: Stage[]) => void }) {
  const [stages, setStages] = useState(project.stages)
  const key = useMemo(() => JSON.stringify(project.stages), [project.stages])
  useEffect(() => setStages(JSON.parse(key)), [key])
  const update = (index: number, patch: Partial<Stage>) => setStages(stages.map((stage, i) => (i === index ? { ...stage, ...patch } : stage)))
  return (
    <section className="bloco">
      <header><h3>Etapas do quadro</h3><Button icon="mais" disabled={stages.length >= 6} onClick={() => setStages([...stages.slice(0, -1), { id: crypto.randomUUID(), name: 'Nova etapa', cat: 'meio' }, stages[stages.length - 1]])}>Etapa</Button></header>
      {stages.map((stage, i) => (
        <div className="linha" key={stage.id}>
          <input aria-label={`Nome da etapa ${i + 1}`} value={stage.name} onChange={(event) => update(i, { name: event.target.value })} />
          <select aria-label={`Papel da etapa ${i + 1}`} value={stage.cat} onChange={(event) => update(i, { cat: event.target.value as Stage['cat'] })}><option value="inicio">Início</option><option value="meio">Em curso</option><option value="fim">Conclusão</option></select>
          <Button icon="subir" kind="leve" label="Mover para antes" disabled={!i} onClick={() => { const next = [...stages]; next.splice(i - 1, 0, next.splice(i, 1)[0]); setStages(next) }} />
          <Button icon="lixeira" kind="leve" label={`Remover ${stage.name}`} disabled={stages.length <= 2} onClick={() => setStages(stages.filter((_, k) => k !== i))} />
        </div>
      ))}
      {JSON.stringify(stages) !== key && <div className="linha fim"><Button kind="forte" onClick={() => onSave(stages.map((stage) => ({ ...stage, name: stage.name.trim() || 'Etapa' })))}>Salvar etapas</Button></div>}
    </section>
  )
}

