import { Component, useEffect, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import type { IndexStatus } from '../shared/types'
import '@fontsource/chakra-petch/500.css'
import '@fontsource/chakra-petch/600.css'
import '@fontsource/chakra-petch/700.css'
import '@fontsource/barlow/400.css'
import '@fontsource/barlow/500.css'
import '@fontsource/barlow/600.css'
import './estilo.css'
import { api, Button, ContextMenu, Icon, listen, nav, sceneStore, settingsStore, Toasts, useProjects, type Route } from './base'
import { Scene } from './cena/cena'
import { SettingsPage } from './telas/ajustes'
import { MapPage, Preview, Search } from './telas/busca'
import { BrowserPage } from './telas/navegador'
import { DayPage, NotePage, Notes, QuickCapture } from './telas/notas'
import { Dashboard } from './telas/painel'
import { ProjectPage, Projects } from './telas/projetos'
import { Tasks } from './telas/tarefas'

const DESTINATIONS: [Route, string][] = [['painel', 'Painel'], ['projetos', 'Projetos'], ['notas', 'Notas'], ['tarefas', 'Tarefas'], ['mapa', 'Mapa'], ['busca', 'Busca'], ['navegador', 'Navegador']]
const PARENT: Partial<Record<Route, Route>> = { projeto: 'projetos', dia: 'projetos', nota: 'notas' }

class Guard extends Component<{ children: ReactNode; name: string }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  render() {
    if (!this.state.error) return this.props.children
    return (
      <section className="painel lamina" data-painel>
        <div className="painel-corpo falha">
          <span>Esta tela encontrou um erro: {this.state.error.message}</span>
          <Button onClick={() => this.setState({ error: null })}>Tentar novamente</Button>
        </div>
      </section>
    )
  }
}

function useReducedMotion() {
  const { motion } = settingsStore.use()
  const [system, setSystem] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches)
  useEffect(() => {
    const query = matchMedia('(prefers-reduced-motion: reduce)')
    const change = () => setSystem(query.matches)
    query.addEventListener('change', change)
    return () => query.removeEventListener('change', change)
  }, [])
  return motion === 'reduzido' || (motion === 'sistema' && system)
}

function Scenery({ reduced }: { reduced: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const tip = useRef<HTMLDivElement>(null)
  const entry = nav.use()
  const settings = settingsStore.use()
  const projects = useProjects()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let scene: Scene
    try {
      scene = new Scene(canvas.current!, {
        navigate: (target) => nav.go(target.to as Route, target.id),
        hover: (label, x, y) => {
          const element = tip.current!
          element.textContent = label ?? ''
          element.hidden = !label
          element.style.transform = `translate(${x + 14}px, ${y + 16}px)`
        },
        labels: (items) => window.dispatchEvent(new CustomEvent('mapa-rotulos', { detail: items })),
        node: (id) => window.dispatchEvent(new CustomEvent('mapa-no', { detail: id }))
      })
    } catch {
      setFailed(true)
      return
    }
    scene.applySettings(settingsStore.get(), reduced)
    sceneStore.set(scene)
    window.atelie = { scene, nav }
    void document.fonts.load('600 30px "Chakra Petch"').then(() => scene.load()).catch(() => setFailed(true))
    const off = window.ck.on('visivel', (visible) => scene.setVisible(visible))
    return () => {
      off()
      sceneStore.set(null)
      scene.dispose()
    }
  }, [])
  const scene = sceneStore.use()
  useEffect(() => scene?.applySettings(settings, reduced), [scene, settings, reduced])
  useEffect(() => scene?.setProjects(projects), [scene, projects])
  useEffect(() => {
    if (!scene) return
    const measure = () => {
      const stage = canvas.current!.parentElement!.getBoundingClientRect()
      const rail = 88 / stage.width
      const top = 44 / stage.height
      const panel = document.querySelector('[data-painel]')?.getBoundingClientRect()
      const left = panel ? panel.left / stage.width : nav.current().to === 'painel' ? 0.52 : 1
      const width = left - rail
      scene.setFree(width > 0.14 ? { x: rail, y: top, w: width, h: 1 - top } : { x: rail, y: top, w: 1 - rail, h: 1 - top })
    }
    tip.current!.hidden = true
    scene.go({ to: entry.to, id: entry.id })
    measure()
    const timer = setTimeout(measure, 60)
    window.addEventListener('resize', measure)
    return () => (clearTimeout(timer), window.removeEventListener('resize', measure))
  }, [scene, entry.to, entry.id, settings.textScale])
  return (
    <div className="cena">
      <canvas ref={canvas} aria-hidden="true" />
      <div className="dica" ref={tip} hidden />
      {failed && <p className="cena-falha">O cenário 3D não está disponível nesta placa de vídeo. Todas as funções continuam na barra e nos painéis.</p>}
    </div>
  )
}

function Shell() {
  const entry = nav.use()
  const settings = settingsStore.use()
  const reduced = useReducedMotion()
  const [index, setIndex] = useState<IndexStatus | null>(null)
  const active = PARENT[entry.to] ?? entry.to
  useEffect(() => {
    const root = document.documentElement
    root.style.setProperty('--ouro', settings.gold)
    root.style.setProperty('--ciano', settings.cyan)
    root.style.fontSize = `${16 * settings.textScale}px`
    root.dataset.fundo = settings.background
    root.dataset.densidade = settings.density
    root.dataset.efeitos = settings.effects
    root.dataset.movimento = reduced ? 'reduzido' : 'completo'
  }, [settings, reduced])
  useEffect(() => {
    void api.indexStatus().then(setIndex)
    const offs = [window.ck.on('indice', setIndex), window.ck.on('rota', ({ to, id }) => (to === 'tarefas' && id ? nav.go('tarefas', undefined, { task: id }) : nav.go(to, id)))]
    const key = (event: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return
      if (event.altKey && event.key === 'ArrowLeft' && !(event.target as HTMLElement).closest('.cartao-tarefa')) (event.preventDefault(), nav.back())
      if (event.altKey && event.key === 'ArrowRight' && !(event.target as HTMLElement).closest('.cartao-tarefa')) (event.preventDefault(), nav.move(1))
      if (event.ctrlKey && !event.altKey && event.key.toLowerCase() === 'k') (event.preventDefault(), nav.go('busca'), setTimeout(() => document.querySelector<HTMLInputElement>('.campo-busca')?.focus(), 30))
      if (event.ctrlKey && !event.altKey && !event.shiftKey && /^[1-7]$/.test(event.key)) (event.preventDefault(), nav.go(DESTINATIONS[Number(event.key) - 1][0]))
    }
    const mouse = (event: MouseEvent) => event.button === 3 && nav.back()
    window.addEventListener('keydown', key)
    window.addEventListener('mouseup', mouse)
    return () => (offs.forEach((off) => off()), window.removeEventListener('keydown', key), window.removeEventListener('mouseup', mouse))
  }, [])
  const pages: Record<Route, () => ReactNode> = {
    painel: () => <Dashboard />, projetos: () => <Projects />, projeto: () => <ProjectPage key={entry.id} id={entry.id!} />, notas: () => <Notes />, nota: () => <NotePage key={entry.id} id={entry.id!} />,
    tarefas: () => <Tasks key={entry.id} id={entry.id} />, mapa: () => <MapPage key={entry.id} id={entry.id} />, busca: () => <Search />, navegador: () => <BrowserPage />, dia: () => <DayPage key={entry.id} id={entry.id!} />, ajustes: () => <SettingsPage />
  }
  return (
    <>
      <Scenery reduced={reduced} />
      <div className="barra-janela">
        <Button icon="voltar" kind="leve" label="Voltar (Alt e seta para a esquerda)" disabled={!nav.canBack()} onClick={() => nav.back()} />
        <img src="/marca/icone.png" alt="" width={22} height={22} />
        <strong>Ateliê CK</strong>
        {index?.running && <span className="indexando" role="status"><i className="engrenagem" />Indexando{index.done ? ` ${index.done}` : ''}</span>}
        <span className="espaco" />
        <Button icon="raio" kind="leve" onClick={() => void api.quickCapture()}>Capturar ideia</Button>
      </div>
      <nav className="trilho" aria-label="Destinos">
        {DESTINATIONS.map(([to, label], i) => (
          <button key={to} aria-current={active === to ? 'page' : undefined} title={`${label} (Ctrl ${i + 1})`} onClick={() => nav.go(to)}>
            <Icon name={to} size={21} />
            <span>{label}</span>
          </button>
        ))}
        <span className="espaco" />
        <button aria-current={active === 'ajustes' ? 'page' : undefined} onClick={() => nav.go('ajustes')}>
          <Icon name="ajustes" size={21} />
          <span>Ajustes</span>
        </button>
      </nav>
      <main className="palco">
        <Guard key={`${entry.to}:${entry.id}`} name={entry.to}>{pages[entry.to]()}</Guard>
      </main>
      <Preview />
      <ContextMenu />
      <Toasts />
    </>
  )
}

listen()
void api.settings().then((settings) => {
  settingsStore.set(settings)
  document.documentElement.style.setProperty('--ouro', settings.gold)
  document.documentElement.style.setProperty('--ciano', settings.cyan)
  createRoot(document.getElementById('raiz')!).render(location.hash === '#captura' ? <><QuickCapture /><Toasts /></> : <Shell />)
})
