import { useEffect, useState } from 'react'
import type { Settings } from '../../shared/types'
import { api, attempt, Button, Panel, sceneStore, settingsStore, toast, useData } from '../base'

export function SettingsPage() {
  const settings = settingsStore.use()
  const save = (patch: Partial<Settings>) => {
    settingsStore.set({ ...settingsStore.get(), ...patch })
    void attempt(() => api.saveSettings(patch))
  }
  const { data: shortcutError } = useData(() => api.shortcutError(), [settings.shortcut])
  const choice = <K extends keyof Settings>(key: K, label: string, options: [Settings[K], string][]) => (
    <label>
      {label}
      <select value={String(settings[key])} onChange={(event) => save({ [key]: options.find(([value]) => String(value) === event.target.value)![0] } as Partial<Settings>)}>
        {options.map(([value, text]) => <option key={String(value)} value={String(value)}>{text}</option>)}
      </select>
    </label>
  )
  const toggle = (key: 'autoStart' | 'closeToTray' | 'characterVisible', label: string) => <label className="marcador"><input type="checkbox" checked={settings[key]} onChange={(event) => save({ [key]: event.target.checked })} />{label}</label>
  const color = (key: 'gold' | 'cyan', label: string) => <label>{label}<input type="color" value={settings[key]} onChange={(event) => save({ [key]: event.target.value })} /></label>
  return (
    <Panel title="Ajustes" className="ajustes">
      <section className="bloco formulario">
        <header><h3>Aparência</h3></header>
        <div className="linha">
          {color('gold', 'Estrutura e seleção')}
          {color('cyan', 'Energia e foco')}
          <Button kind="leve" onClick={() => save({ gold: '#f2b632', cyan: '#2fd0f5' })}>Cores originais</Button>
        </div>
        <div className="linha">
          {choice('background', 'Fundo', [['grafite', 'Grafite'], ['abismo', 'Abismo'], ['forja', 'Forja'], ['ametista', 'Ametista']])}
          {choice('density', 'Densidade', [['compacta', 'Compacta'], ['normal', 'Normal'], ['ampla', 'Ampla']])}
          <label>Texto {Math.round(settings.textScale * 100)}%<input type="range" min={0.85} max={1.5} step={0.05} value={settings.textScale} onChange={(event) => save({ textScale: Number(event.target.value) })} /></label>
        </div>
        <div className="linha">
          <Button icon="imagem" onClick={() => void attempt(() => api.setBackgroundImage())}>Imagem de fundo</Button>
          {settings.backgroundImage && <Button kind="leve" onClick={() => save({ backgroundImage: null })}>Remover imagem</Button>}
        </div>
      </section>
      <section className="bloco formulario">
        <header><h3>Movimento e desempenho</h3></header>
        <div className="linha">
          {choice('motion', 'Movimento', [['sistema', 'Seguir o Windows'], ['completo', 'Completo'], ['reduzido', 'Reduzido']])}
          <label>Intensidade {Math.round(settings.motionIntensity * 100)}%<input type="range" min={0} max={1.5} step={0.1} value={settings.motionIntensity} onChange={(event) => save({ motionIntensity: Number(event.target.value) })} /></label>
        </div>
        <div className="linha">
          {choice('effects', 'Efeitos', [['altos', 'Altos'], ['moderados', 'Moderados'], ['minimos', 'Mínimos']])}
          {choice('quality', 'Qualidade do cenário', [['auto', 'Automática'], ['alta', 'Alta'], ['media', 'Média'], ['baixa', 'Baixa'], ['fixa', 'Enquadramento fixo']])}
        </div>
      </section>
      <section className="bloco formulario">
        <header><h3>WarloCK's</h3></header>
        {toggle('characterVisible', 'Mostrar no cenário')}
        <div className="linha">
          {choice('characterFinish', 'Acabamento', [['original', 'Grafite original'], ['aco', 'Aço claro'], ['obsidiana', 'Obsidiana']])}
          {choice('characterMotion', 'Animações', [['completa', 'Completas'], ['discreta', 'Discretas'], ['parada', 'Paradas']])}
        </div>
      </section>
      <section className="bloco formulario">
        <header><h3>Windows</h3></header>
        <ShortcutInput value={settings.shortcut} error={shortcutError ?? null} onChange={(shortcut) => save({ shortcut })} />
        {toggle('autoStart', 'Iniciar com o Windows, na bandeja')}
        {toggle('closeToTray', 'Continuar na bandeja ao fechar a janela')}
        <div className="linha">
          {choice('ide', 'IDE', [['vscode', 'Visual Studio Code'], ['cursor', 'Cursor'], ['personalizada', 'Outro programa']])}
          {settings.ide === 'personalizada' && <Button icon="codigo" onClick={() => void attempt(() => api.pickIde())}>Escolher programa</Button>}
        </div>
        {settings.ide === 'personalizada' && <p className="caminho">{settings.idePath || 'Nenhum programa escolhido'}</p>}
      </section>
      <Exclusions value={settings.globalExcluded} onSave={(globalExcluded) => save({ globalExcluded })} />
      <Data />
      <Diagnostics />
    </Panel>
  )
}

function ShortcutInput({ value, error, onChange }: { value: string; error: string | null; onChange: (value: string) => void }) {
  const [listening, setListening] = useState(false)
  const key = (event: React.KeyboardEvent) => {
    if (event.key === 'Tab') return
    event.preventDefault()
    if (event.key === 'Escape') return setListening(false)
    if (['Control', 'Alt', 'Shift', 'Meta'].includes(event.key)) return
    const parts = [event.ctrlKey && 'Control', event.altKey && 'Alt', event.shiftKey && 'Shift'].filter(Boolean) as string[]
    if (!parts.length || (parts.length === 1 && parts[0] === 'Shift')) return toast('Combine com Ctrl ou Alt.', 'erro')
    const name = event.code === 'Space' ? 'Space' : event.code.replace(/^(Key|Digit)/, '')
    onChange([...parts, name].join('+'))
    setListening(false)
  }
  return (
    <label>
      Atalho da captura rápida
      <input readOnly value={listening ? 'Pressione a combinação' : value.replaceAll('+', ' + ').replace('Control', 'Ctrl').replace('Space', 'Espaço')} onFocus={() => setListening(true)} onBlur={() => setListening(false)} onKeyDown={key} />
      {error && <small className="erro-linha" role="alert">{error}</small>}
    </label>
  )
}

function Exclusions({ value, onSave }: { value: string[]; onSave: (value: string[]) => void }) {
  const [text, setText] = useState(value.join('\n'))
  return (
    <section className="bloco formulario">
      <header><h3>Privacidade da busca</h3></header>
      <label>Locais excluídos em todos os projetos<textarea rows={3} placeholder="Um por linha" value={text} onChange={(event) => setText(event.target.value)} onBlur={() => text !== value.join('\n') && onSave(text.split('\n').map((line) => line.trim()).filter(Boolean))} /></label>
      <div className="linha"><Button icon="recarregar" onClick={() => void attempt(() => api.rescan(), 'Atualização do índice iniciada')}>Atualizar índice</Button></div>
    </section>
  )
}

function Data() {
  const { data: projects = [] } = useData(() => api.projects(), [])
  return (
    <section className="bloco">
      <header><h3>Dados</h3></header>
      <p className="ajuda">O backup leva notas, tarefas, vínculos, etiquetas, personalização e anexos do hub. As pastas dos projetos ficam como referência e podem ser reconectadas em outro PC.</p>
      <div className="linha">
        <Button icon="arquivo" onClick={() => void attempt(async () => { const path = await api.exportBackup(); if (path) toast(`Backup salvo em ${path}`) })}>Exportar backup</Button>
        <Button onClick={() => confirm('Restaurar substitui os dados atuais. Uma cópia de segurança é criada antes. Continuar?') && void attempt(async () => { const out = await api.importBackup(); if (out) toast(`Restaurados ${out.projects} projetos, ${out.notes} notas e ${out.tasks} tarefas`) })}>Restaurar backup</Button>
      </div>
      <div className="linha">
        {projects.some((project) => project.demo) ? <Button icon="lixeira" onClick={() => confirm('Remover os projetos fictícios e tudo que foi criado neles?') && void attempt(() => api.removeDemo(), 'Exemplos removidos')}>Remover exemplos</Button> : <Button onClick={() => void attempt(() => api.loadDemo(), 'Exemplos fictícios carregados')}>Carregar exemplos fictícios</Button>}
      </div>
    </section>
  )
}

function Diagnostics() {
  const { data, reload } = useData(() => api.diagnostics(), [])
  const scene = sceneStore.use()
  useEffect(() => {
    const timer = setInterval(reload, 3000)
    return () => clearInterval(timer)
  }, [])
  if (!data) return null
  return (
    <section className="bloco">
      <header><h3>Medições neste computador</h3></header>
      <dl className="medidas">
        <div><dt>Abertura</dt><dd>{data.openMs} ms</dd></div>
        <div><dt>Memória</dt><dd>{data.memoryMb} MB</dd></div>
        <div><dt>Processador</dt><dd>{data.cpu}%</dd></div>
        <div><dt>Fluidez em transições</dt><dd>{scene?.fps ? `${Math.round(scene.fps)} q/s` : 'sem medição'}</dd></div>
        <div><dt>Itens na busca</dt><dd>{data.documents}</dd></div>
        <div><dt>Versão</dt><dd>{data.version}</dd></div>
      </dl>
      <p className="caminho">{data.data}</p>
    </section>
  )
}
